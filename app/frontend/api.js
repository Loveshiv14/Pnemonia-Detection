const GRADIO_ORIGIN = "http://127.0.0.1:7860";
const GRADIO_API_BASE = `${GRADIO_ORIGIN}/gradio_api`;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(["image/jpeg", "image/png"]);

export function validateImage(file) {
  if (!file) {
    throw new Error("Choose a chest X-ray image to continue.");
  }
  if (!ACCEPTED_TYPES.has(file.type)) {
    throw new Error("That file didn't work. Try a PNG or JPEG.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("This image is larger than 15 MB. Choose a smaller file.");
  }
  if (file.size === 0) {
    throw new Error("This file is empty. Choose another PNG or JPEG.");
  }
  return file;
}

function requestWithProgress(url, formData, signal, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.responseType = "json";
    request.timeout = 60000;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded, event.total);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        resolve(request.response);
        return;
      }
      reject(new Error(`Image upload failed (${request.status}). Try again.`));
    };
    request.onerror = () => reject(new Error("Could not reach the analysis service. Make sure the backend is running on port 7860."));
    request.ontimeout = () => reject(new Error("Image upload timed out. Make sure the backend is running on port 7860."));
    request.onabort = () => reject(new DOMException("Analysis cancelled.", "AbortError"));
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(formData);
  });
}

function extractUploadedPath(response) {
  const first = Array.isArray(response) ? response[0] : response;
  const path = typeof first === "string" ? first : first?.path;
  if (!path) {
    throw new Error("The analysis service returned an unexpected upload response.");
  }
  return path;
}

function unwrapPrediction(response) {
  let value = response;
  if (value && Array.isArray(value.data)) value = value.data[0];
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error("The analysis service returned an unsupported result.");
    }
  }
  if (value && typeof value === "object" && Array.isArray(value.data)) {
    value = value.data[0];
  }
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error("The analysis service returned an unsupported result.");
    }
  }
  if (!value || typeof value !== "object" || !Array.isArray(value.findings)) {
    throw new Error("The model response must include a findings array.");
  }
  const confidence = value.confidence;
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error("The model response did not include a valid confidence score.");
  }
  if (value.findings.some((item) => !item || typeof item !== "object")) {
    throw new Error("The model response contains an invalid finding.");
  }
  const findings = value.findings.map((item) => ({
    name: String(item.name ?? ""),
    probability: item.probability,
  }));
  if (findings.some((item) => !item.name || typeof item.probability !== "number" || !Number.isFinite(item.probability) || item.probability < 0 || item.probability > 1)) {
    throw new Error("The model response contains an invalid finding.");
  }
  if (findings.length !== 1 || findings[0].name.toLowerCase() !== "pneumonia") {
    throw new Error("The binary model response must include one Pneumonia probability.");
  }
  const label = String(value.label ?? "").trim();
  if (!label) {
    throw new Error("The model response did not include a result label.");
  }
  return {
    label,
    confidence,
    threshold: typeof value.threshold === "number" && Number.isFinite(value.threshold) && value.threshold > 0 && value.threshold < 1 ? value.threshold : 0.5,
    rawScore: typeof value.raw_score === "number" && Number.isFinite(value.raw_score) && value.raw_score >= 0 && value.raw_score <= 1 ? value.raw_score : null,
    findings,
    heatmapUrl: typeof value.heatmap_url === "string" ? value.heatmap_url : null,
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 45000) {
  const controller = new AbortController();
  const outerSignal = options.signal;
  const onAbort = () => controller.abort();
  outerSignal?.addEventListener("abort", onAbort, { once: true });
  const timer = globalThis.setTimeout(() => controller.abort(new DOMException("Analysis timed out.", "TimeoutError")), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (controller.signal.reason?.name === "TimeoutError") {
      throw new Error("The analysis service took too long to respond. Please try again.");
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
    outerSignal?.removeEventListener("abort", onAbort);
  }
}

async function postJson(url, body, signal) {
  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    throw new Error(`The analysis service returned an error (${response.status}).`);
  }
  return response.json();
}

function parseSseResult(streamText) {
  const blocks = streamText.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    let eventName = "";
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    const payload = dataLines.join("\n").trim();
    if (eventName === "error") {
      let detail = "The analysis service reported an error during prediction.";
      if (payload && payload !== "null") {
        try {
          const parsed = JSON.parse(payload);
          if (typeof parsed === "string" && parsed) detail = parsed;
          else if (parsed && typeof parsed.message === "string" && parsed.message) detail = parsed.message;
        } catch {
          detail = payload;
        }
      }
      throw new Error(detail);
    }
    if (eventName === "complete") {
      if (!payload) {
        throw new Error("The analysis service returned an empty prediction result.");
      }
      let parsed;
      try {
        parsed = JSON.parse(payload);
      } catch {
        throw new Error("The analysis service returned an unsupported result.");
      }
      return Array.isArray(parsed) ? { data: parsed } : parsed;
    }
  }
  throw new Error("The analysis service did not return a prediction result.");
}

async function fetchEventStreamResult(url, signal) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = globalThis.setTimeout(
    () => controller.abort(new DOMException("Analysis timed out.", "TimeoutError")),
    5 * 60 * 1000,
  );
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`The analysis service returned an error (${response.status}).`);
    }
    return parseSseResult(await response.text());
  } catch (error) {
    if (controller.signal.reason?.name === "TimeoutError") {
      throw new Error("The analysis service did not finish within 5 minutes. Please try again.");
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function analyzeImage(file, { signal, onUploadProgress, onStage } = {}) {
  validateImage(file);
  const formData = new FormData();
  formData.append("files", file, file.name);
  onStage?.("uploading");
  const uploaded = await requestWithProgress(
    `${GRADIO_API_BASE}/upload`,
    formData,
    signal,
    (loaded, total) => onUploadProgress?.(loaded / total),
  );
  const imagePath = extractUploadedPath(uploaded);
  onStage?.("preprocessing");
  const queued = await postJson(
    `${GRADIO_API_BASE}/call/predict`,
    {
      data: [
        {
          path: imagePath,
          meta: { _type: "gradio.FileData" },
        },
      ],
    },
    signal,
  );
  const eventId = queued?.event_id;
  if (typeof eventId !== "string" || !eventId) {
    throw new Error("The analysis service did not return a prediction job ID.");
  }
  onStage?.("predicting");
  const result = await fetchEventStreamResult(
    `${GRADIO_API_BASE}/call/predict/${encodeURIComponent(eventId)}`,
    signal,
  );
  return unwrapPrediction(result);
}

export const MAX_IMAGE_BYTES = MAX_FILE_BYTES;
