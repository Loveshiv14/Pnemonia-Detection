import { analyzeImage, MAX_IMAGE_BYTES, validateImage } from "./api.js?v=calibrated-cutoff";

const HISTORY_KEY = "cxr8-history-v1";
const AUTH_KEY = "cxr8-demo-auth-v1";
const DEMO_CREDENTIALS = {
  email: "clinician@cxr8.demo",
  password: "CXR8demo!2026",
};
const app = document.querySelector("#app");
const toastRegion = document.querySelector("#toast-region");
let historyReadErrorShown = false;

const icons = {
  upload: '<svg viewBox="0 0 24 24" width="25" height="25" fill="none" aria-hidden="true"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4.5 15.5v3A1.5 1.5 0 006 20h12a1.5 1.5 0 001.5-1.5v-3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><path d="m4.5 10 3.5 3.5 7.5-7.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  search: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><circle cx="8.8" cy="8.8" r="5.8" stroke="currentColor" stroke-width="1.5"/><path d="m13.2 13.2 4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  filter: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><path d="M3 5h14M5.5 10h9M8 15h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  spark: '<svg viewBox="0 0 22 22" width="22" height="22" fill="none" aria-hidden="true"><path d="M11 2.5 13 9l6.5 2-6.5 2-2 6.5L9 13l-6.5-2L9 9l2-6.5Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>',
  alert: '<svg viewBox="0 0 18 18" width="15" height="15" fill="none" aria-hidden="true"><path d="M9 2.4 16 15H2L9 2.4Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M9 6.4v4.1m0 2.1v.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  lock: '<svg viewBox="0 0 20 20" width="19" height="19" fill="none" aria-hidden="true"><rect x="4" y="8.5" width="12" height="9" rx="2" stroke="currentColor" stroke-width="1.4"/><path d="M6.5 8.5V6a3.5 3.5 0 017 0v2.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  copy: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><rect x="7" y="7" width="9" height="9" rx="2" stroke="currentColor" stroke-width="1.5"/><path d="M13 7V5a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2" stroke="currentColor" stroke-width="1.5"/></svg>',
  download: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5M4 15v1.5A1.5 1.5 0 005.5 18h9a1.5 1.5 0 001.5-1.5V15" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  print: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><path d="M6 7V3.5h8V7M6 14H4.5A1.5 1.5 0 013 12.5v-4A1.5 1.5 0 014.5 7h11A1.5 1.5 0 0117 8.5v4a1.5 1.5 0 01-1.5 1.5H14M6 11h8v5.5H6V11Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  holidayTrees: '<svg viewBox="0 0 48 30" width="40" height="25" fill="none" aria-hidden="true"><path d="m12 2-8 9h5l-7 8h8v7h5v-7h8l-7-8h5l-8-9-1 3-1-3Z" fill="#0F5132"/><path d="M35 2 27 11h5l-7 8h8v7h5v-7h8l-7-8h5l-8-9-1 3-1-3Z" fill="#B4572F"/><circle cx="12" cy="13" r="1.5" fill="#B4572F"/><circle cx="17" cy="18" r="1.5" fill="#F2C66D"/><circle cx="35" cy="13" r="1.5" fill="#B7D9C1"/><circle cx="40" cy="18" r="1.5" fill="#F2C66D"/></svg>',
};

const state = {
  file: null,
  previewUrl: null,
  result: null,
  stage: "uploading",
  uploadProgress: null,
  controller: null,
  threshold: 50,
  resultTab: "Summary",
  historyPeriod: "All",
  historyQuery: "",
  historyFilter: "All",
  showAll: true,
  saveToHistory: false,
  consentChecked: false,
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function currentPage() {
  if (location.pathname.replace(/\/+$/, "").endsWith("/design-system")) return "design-system";
  const page = location.hash.replace(/^#\/?/, "") || "upload";
  if (!isAuthenticated() && page !== "login") return "login";
  return page;
}

function isAuthenticated() {
  try {
    return sessionStorage.getItem(AUTH_KEY) === "true";
  } catch {
    return false;
  }
}

function layout(content, page) {
  return `<div class="holiday-snow" aria-hidden="true"><span>✦</span><span>❄</span><span>✧</span><span>❄</span><span>✦</span><span>❄</span></div>
  <div class="site-shell">
    <header class="topbar">
      <a class="brand" href="#/upload" aria-label="CXR8 home">
        <span class="brand-mark" aria-hidden="true">C</span>
        <span class="brand-name">CXR8 <span>pneumonia detection</span></span>
      </a>
      <span class="holiday-label"><span class="holiday-tree-pair">${icons.holidayTrees}</span> Christmas edition</span>
      <nav class="top-nav" aria-label="Main navigation">
        <a class="nav-link" href="#/upload" ${page === "upload" ? 'aria-current="page"' : ""}>Upload</a>
        ${state.result ? `<a class="nav-link" href="#/result" ${page === "result" ? 'aria-current="page"' : ""}>Result</a>` : ""}
        <a class="nav-link" href="#/history" ${page === "history" ? 'aria-current="page"' : ""}>History</a>
        <a class="nav-link" href="#/about" ${page === "about" ? 'aria-current="page"' : ""}>About</a>
        ${isAuthenticated() ? '<button class="nav-link nav-button" id="logout-button" type="button">Sign out</button>' : ""}
      </nav>
    </header>
    <main class="main-content" id="main-content">${content}</main>
  </div>
  <footer class="site-footer">Decision support only. Not a diagnosis. A clinician makes the final decision.</footer>`;
}

function render() {
  const page = currentPage();
  let content = "";
  if (page === "login") content = loginPage();
  else if (page === "upload") content = uploadPage();
  else if (page === "analysing") content = analysisPage();
  else if (page === "result") content = resultPage();
  else if (page === "history") content = historyPage();
  else if (page === "about") content = aboutPage();
  else if (page === "design-system") content = designSystemPage();
  else content = `<section class="card empty-state"><h2>We couldn't find that page.</h2><a class="button button-primary" href="#/upload">Go to upload</a></section>`;
  app.innerHTML = layout(content, page);
  bindPageEvents(page);
}

function loginPage() {
  return `<section class="login-grid">
    <div class="login-intro">
      <p class="eyebrow">CXR8 &nbsp; / &nbsp; Sign in</p>
      <h1>A calm place for a careful second look.</h1>
      <p>Use the local demo account to explore the clinician-support experience. This mode does not connect to a real patient or identity service.</p>
    </div>
    <section class="card login-card" aria-labelledby="login-title">
      <p class="eyebrow">Demo access</p>
      <h2 id="login-title">Welcome back.</h2>
      <form id="login-form" novalidate>
        <label class="login-field" for="login-email">
          <span>Email</span>
          <input id="login-email" name="email" type="email" autocomplete="email" placeholder="clinician@cxr8.demo" required>
        </label>
        <label class="login-field" for="login-password">
          <span>Password</span>
          <input id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Enter the demo password" required>
        </label>
        <p class="login-error" id="login-error" role="alert"></p>
        <button class="button button-primary login-button" type="submit">Sign in <span aria-hidden="true">→</span></button>
      </form>
      <div class="demo-credentials" aria-label="Demo credentials">
        <span class="eyebrow">Demo credentials</span>
        <p><strong>Email</strong><code>${DEMO_CREDENTIALS.email}</code></p>
        <p><strong>Password</strong><code>${DEMO_CREDENTIALS.password}</code></p>
      </div>
    </section>
  </section>`;
}

function uploadPage() {
  const selectedFile = state.file ? `
    <div class="file-preview" aria-live="polite">
      <img src="${state.previewUrl}" alt="Preview of selected chest X-ray">
      <div class="file-preview-copy"><strong>${escapeHtml(state.file.name)}</strong><span>${formatBytes(state.file.size)} · ready to continue</span></div>
      <button class="icon-button" id="remove-file" type="button" aria-label="Remove selected image">${icons.close}</button>
    </div>` : "";
  return `<section class="hero card">
    <p class="eyebrow holiday-eyebrow">${icons.holidayTrees} Christmas edition &nbsp; / &nbsp; 01 Upload</p>
    <h1>A little more warmth. A thoughtful second look.</h1>
    <p class="hero-copy">A thoughtful second look at chest X-rays, designed to support clinicians — never replace them.</p>
  </section>
  <div class="home-grid">
    <section class="card upload-card" aria-labelledby="upload-title">
      <p class="eyebrow" id="upload-title">Choose an image</p>
      <input id="image-input" type="file" accept="image/png,image/jpeg" hidden aria-label="Choose chest X-ray image">
      <div class="dropzone" id="dropzone" role="button" tabindex="0" aria-label="Choose or drop a chest X-ray image">
        <span class="drop-icon">${icons.upload}</span>
        <strong>Drop your X-ray here</strong>
        <span>or browse your device<br>Paste an image from your clipboard</span>
      </div>
      ${selectedFile}
      <p class="file-note">PNG or JPEG · up to ${formatBytes(MAX_IMAGE_BYTES)}</p>
      <div class="upload-action">
        <span class="eyebrow">Ready when you are</span>
        <button class="button button-primary" id="continue-button" type="button" ${state.file ? "" : "disabled"}>Analyse X-ray <span aria-hidden="true">→</span></button>
      </div>
    </section>
    <aside class="card privacy-card" aria-labelledby="privacy-title">
      <p class="eyebrow">A note on privacy</p>
      <h2 id="privacy-title">Your image stays yours.</h2>
      <p>Images go to the configured analysis service for prediction. CXR8 does not save them in browser history; the service must be configured for temporary processing only.</p>
      <div class="privacy-options">
        <label class="switch-row">
          <input id="save-history-switch" type="checkbox" ${state.saveToHistory ? "checked" : ""}>
          <span class="switch-track" aria-hidden="true"></span>
          <span>Save results to history<br><small>Off by default. Metadata only.</small></span>
        </label>
        <label class="check-row">
          <input id="consent-check" type="checkbox" ${state.consentChecked ? "checked" : ""}>
          <span>I understand this is decision support, not a diagnosis.</span>
        </label>
      </div>
      <p class="small-note">${icons.lock} &nbsp; Images are never stored in local history.</p>
    </aside>
  </div>`;
}

function analysisPage() {
  const stageCopy = {
    uploading: "Uploading image",
    preprocessing: "Preprocessing the image",
    predicting: "Predicting findings",
  };
  const stageIndex = state.stage === "uploading" ? 1 : state.stage === "preprocessing" ? 2 : 3;
  const step = stageCopy[state.stage] || "Predicting findings";
  const actualPercent = state.stage === "uploading" && Number.isFinite(state.uploadProgress) ? Math.round(state.uploadProgress * 100) : null;
  const label = actualPercent === null ? `${step}, ${stageIndex} of 3` : `Uploading image, ${actualPercent}%`;
  return `<section class="card analysis-card" aria-live="polite" aria-busy="true">
    <p class="eyebrow">02 &nbsp; Analysing</p>
    <h1>Almost there.</h1>
    <p class="analysis-file">${state.file ? escapeHtml(state.file.name) : "Your image"}</p>
    <div class="analysis-progress"><strong id="stage-label">${label}</strong><span id="stage-percent">${actualPercent === null ? "Working" : `${actualPercent}%`}</span></div>
    <div class="progress-track" id="progress-track" role="progressbar" aria-label="Analysis progress" ${actualPercent === null ? 'aria-valuetext="Analysis in progress"' : `aria-valuemin="0" aria-valuemax="100" aria-valuenow="${actualPercent}"`}>
      <div id="progress-fill" class="progress-fill ${actualPercent === null ? "is-indeterminate" : ""}" style="width:${actualPercent ?? 34}%"></div>
    </div>
    <p class="analysis-message">The service reports a result when preprocessing and prediction finish, so no estimated percentage is shown for this step.</p>
    <button class="button button-secondary" id="cancel-analysis" type="button">Cancel</button>
  </section>`;
}

function formatPercent(probability, decimals = 1) {
  const pct = Math.min(Math.max(probability, 0), 1) * 100;
  return `${pct.toFixed(decimals)}%`;
}

function getProbabilityBand(percent) {
  if (percent < 10) return { id: "very-low", label: "Very low", range: "0–9%", tone: "clear", note: "Well below the model's 50% classification cutoff." };
  if (percent < 30) return { id: "low", label: "Low", range: "10–29%", tone: "clear", note: "Below the model's 50% classification cutoff." };
  if (percent < 50) return { id: "moderate", label: "Moderate", range: "30–49%", tone: "caution", note: "Approaching, but still below, the model's 50% classification cutoff." };
  if (percent < 75) return { id: "elevated", label: "Elevated", range: "50–74%", tone: "positive", note: "Above the model's 50% classification cutoff." };
  return { id: "high", label: "High", range: "75–100%", tone: "positive", note: "Substantially above the model's 50% classification cutoff." };
}

function formatOdds(probability) {
  const p = Math.min(Math.max(probability, 0), 1);
  if (p <= 0) return "0 : 1";
  if (p >= 1) return "∞ : 1";
  const odds = p / (1 - p);
  if (odds >= 1) return `${odds >= 100 ? odds.toFixed(0) : odds.toFixed(1)} : 1`;
  const inverse = (1 - p) / p;
  return `1 : ${inverse >= 100 ? inverse.toFixed(0) : inverse.toFixed(1)}`;
}

function formatLogOdds(probability) {
  const p = Math.min(Math.max(probability, 0), 1);
  if (p <= 0) return "−∞";
  if (p >= 1) return "+∞";
  const logit = Math.log(p / (1 - p));
  if (Math.abs(logit) < 0.005) return "0.00";
  return `${logit > 0 ? "+" : "−"}${Math.abs(logit).toFixed(2)}`;
}

function formatSmartPercent(probability) {
  const pct = Math.min(Math.max(probability, 0), 1) * 100;
  return `${pct.toFixed(pct < 10 ? 2 : 1)}%`;
}

function buildResultMetrics(result) {
  const p = Math.min(Math.max(result.findings[0]?.probability ?? 0, 0), 1);
  const complement = 1 - p;
  const percent = p * 100;
  const complementPercent = complement * 100;
  const threshold = typeof result.threshold === "number" && Number.isFinite(result.threshold) && result.threshold > 0 && result.threshold < 1 ? result.threshold : 0.5;
  const thresholdPct = threshold * 100;
  const rawScore = typeof result.rawScore === "number" && Number.isFinite(result.rawScore) ? Math.min(Math.max(result.rawScore, 0), 1) : null;
  const confidence = Math.min(Math.max(result.confidence ?? Math.max(p, complement), 0), 1);
  const cutoffDiff = percent - thresholdPct;
  const isPneumonia = result.label.toLowerCase() === "pneumonia";
  const band = getProbabilityBand(percent);
  const analyzedAt = result.analyzedAt || new Date().toISOString();
  const fileName = result.fileName || state.file?.name || "chest-xray";
  return {
    p,
    complement,
    percent,
    complementPercent,
    threshold,
    thresholdPct,
    rawScore,
    confidence,
    cutoffDiff,
    isPneumonia,
    band,
    analyzedAt,
    fileName,
    odds: formatOdds(p),
    logOdds: formatLogOdds(p),
  };
}

function buildPlainTextReport(result, metrics) {
  const direction = metrics.cutoffDiff >= 0 ? "above" : "below";
  const cutoffText = `${metrics.thresholdPct.toFixed(2)}%`;
  return [
    "CXR8 — Pneumonia Analysis Summary (Decision Support Only)",
    `File: ${metrics.fileName}`,
    `Analyzed: ${new Date(metrics.analyzedAt).toLocaleString()}`,
    `Model classification: ${result.label} (calibrated ${cutoffText} cutoff)`,
    `Pneumonia probability (prior-adjusted): ${formatPercent(metrics.p, 2)} (${metrics.p.toFixed(4)})`,
    ...(metrics.rawScore !== null ? [`Raw VGG16 score (before prior adjustment): ${(metrics.rawScore * 100).toFixed(1)}% (${metrics.rawScore.toFixed(4)})`] : []),
    `No Pneumonia probability (complement): ${formatPercent(metrics.complement, 2)} (${metrics.complement.toFixed(4)})`,
    `Model confidence: ${formatPercent(metrics.confidence, 1)}`,
    `Probability band (non-diagnostic): ${metrics.band.label} (${metrics.band.range})`,
    `Distance from ${cutoffText} cutoff: ${Math.abs(metrics.cutoffDiff).toFixed(2)} percentage points ${direction}`,
    `Estimated odds (Pneumonia : No Pneumonia): ${metrics.odds}`,
    `Log-odds (logit): ${metrics.logOdds}`,
    `Display threshold applied: ${state.threshold}%`,
    "",
    "Note: Decision support only — not a diagnosis. A qualified clinician must review the image and the full clinical picture.",
  ].join("\n");
}

function buildExportJson(result, metrics) {
  return {
    file: metrics.fileName,
    analyzed_at: metrics.analyzedAt,
    label: result.label,
    cutoff_percent: Number(metrics.thresholdPct.toFixed(4)),
    pneumonia_probability: Number(metrics.p.toFixed(6)),
    pneumonia_percent: Number(metrics.percent.toFixed(2)),
    raw_model_score: metrics.rawScore !== null ? Number(metrics.rawScore.toFixed(6)) : null,
    no_pneumonia_probability: Number(metrics.complement.toFixed(6)),
    no_pneumonia_percent: Number(metrics.complementPercent.toFixed(2)),
    confidence: Number(metrics.confidence.toFixed(6)),
    probability_band: metrics.band.label,
    cutoff_distance_percentage_points: Number(metrics.cutoffDiff.toFixed(2)),
    odds_ratio_text: metrics.odds,
    log_odds: metrics.p > 0 && metrics.p < 1 ? Number(Math.log(metrics.p / metrics.complement).toFixed(4)) : null,
    display_threshold_percent: state.threshold,
    disclaimer: "Decision support only; not a diagnosis.",
  };
}

function csvCell(value) {
  const str = String(value ?? "");
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function buildExportCsv(result, metrics) {
  const headers = [
    "file",
    "analyzed_at",
    "label",
    "pneumonia_probability",
    "pneumonia_percent",
    "no_pneumonia_probability",
    "no_pneumonia_percent",
    "confidence",
    "probability_band",
    "distance_from_50_cutoff_pts",
    "odds",
    "log_odds",
    "display_threshold_percent",
  ];
  const row = [
    metrics.fileName,
    metrics.analyzedAt,
    result.label,
    metrics.p.toFixed(6),
    metrics.percent.toFixed(2),
    metrics.complement.toFixed(6),
    metrics.complementPercent.toFixed(2),
    metrics.confidence.toFixed(6),
    metrics.band.label,
    metrics.cutoffDiff.toFixed(2),
    metrics.odds,
    metrics.logOdds,
    state.threshold,
  ];
  return `${headers.join(",")}\n${row.map(csvCell).join(",")}\n`;
}

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderGaugeSvg(metrics) {
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const useZoom = metrics.percent <= 10 && metrics.thresholdPct <= 10;
  const clamped = Math.min(Math.max(useZoom ? metrics.percent / 10 : metrics.p, 0), 1);
  const dash = clamped * circumference;
  const color = metrics.isPneumonia ? "var(--terracotta)" : "var(--forest)";
  const displayPct = formatSmartPercent(metrics.p);
  return `<svg class="gauge-svg" viewBox="0 0 148 148" role="img" aria-label="Pneumonia probability gauge showing ${displayPct}">
    <circle cx="74" cy="74" r="${radius}" fill="none" stroke="#E4E2D9" stroke-width="14"></circle>
    <circle cx="74" cy="74" r="${radius}" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round"
      stroke-dasharray="${dash.toFixed(2)} ${circumference.toFixed(2)}" transform="rotate(-90 74 74)"></circle>
    <text x="74" y="70" text-anchor="middle" class="gauge-value">${displayPct}</text>
    <text x="74" y="90" text-anchor="middle" class="gauge-sub">${useZoom ? "0–10% scale" : "Pneumonia"}</text>
  </svg>`;
}

function renderResultCharts(metrics) {
  const useZoom = metrics.percent <= 10 && metrics.thresholdPct <= 10;
  const scaleMax = useZoom ? 10 : 100;
  const scalePct = (val) => Math.min(Math.max((val / scaleMax) * 100, 0), 100).toFixed(2);
  const pinLeft = scalePct(metrics.percent);
  const cutoffLeft = scalePct(metrics.thresholdPct);
  const thresholdLeft = Math.min(Math.max((state.threshold / scaleMax) * 100, 0), 100).toFixed(2);
  const cutoffLabel = `${metrics.thresholdPct.toFixed(2)}%`;
  const pnWidth = Math.min(Math.max(metrics.percent, 0), 100).toFixed(2);
  const clearWidth = Math.min(Math.max(metrics.complementPercent, 0), 100).toFixed(2);
  const ticks = useZoom ? ["0%", "2.5%", "5%", "7.5%", "10%"] : ["0%", "25%", "50%", "75%", "100%"];
  return `<section class="result-visual-grid" aria-label="Visual probability outputs">
    <article class="card visual-card gauge-card">
      <div class="visual-head">
        <p class="eyebrow">Radial gauge</p>
        <span class="band-pill is-${metrics.isPneumonia ? "positive" : "clear"}">${metrics.isPneumonia ? "Above" : "Below"} ${cutoffLabel} cutoff</span>
      </div>
      <div class="gauge-wrap">${renderGaugeSvg(metrics)}</div>
      <p class="visual-caption">${useZoom ? "Zoomed 0–10% scale for visibility near the 1.28% NIH base rate." : escapeHtml(metrics.band.note)}</p>
    </article>
    <article class="card visual-card scale-card">
      <div class="visual-head">
        <p class="eyebrow">Spectrum &amp; cutoff position${useZoom ? " (zoomed 0–10%)" : ""}</p>
        <span class="cutoff-delta">${Math.abs(metrics.cutoffDiff).toFixed(2)} pts ${metrics.cutoffDiff >= 0 ? "above" : "below"} ${cutoffLabel}</span>
      </div>
      <div class="scale-container" role="img" aria-label="Probability position ${formatSmartPercent(metrics.p)} relative to the ${cutoffLabel} model cutoff">
        <div class="scale-track">
          <span class="scale-band scale-very-low"></span>
          <span class="scale-band scale-low"></span>
          <span class="scale-band scale-moderate"></span>
          <span class="scale-band scale-elevated"></span>
          <span class="scale-band scale-high"></span>
        </div>
        <span class="scale-marker is-cutoff" style="left:${cutoffLeft}%" title="Calibrated model cutoff (${cutoffLabel})">
          <small>${cutoffLabel} cutoff</small>
        </span>
        <span class="scale-marker is-threshold" id="scale-threshold-marker" style="left:${thresholdLeft}%" title="Display threshold (${state.threshold}%)">
          <small id="scale-threshold-label">Display ${state.threshold}%</small>
        </span>
        <span class="scale-pin ${metrics.isPneumonia ? "is-positive" : ""}" style="left:${pinLeft}%">
          <strong>${formatSmartPercent(metrics.p)}</strong>
        </span>
      </div>
      <div class="scale-ticks" aria-hidden="true">${ticks.map((t) => `<span>${t}</span>`).join("")}</div>
      <div class="split-block">
        <div class="split-labels">
          <span><strong>Pneumonia</strong> ${formatSmartPercent(metrics.p)}</span>
          <span><strong>No Pneumonia</strong> ${formatPercent(metrics.complement, 2)}</span>
        </div>
        <div class="split-bar" role="img" aria-label="Class split: ${formatSmartPercent(metrics.p)} Pneumonia vs ${formatPercent(metrics.complement, 2)} No Pneumonia">
          <span class="split-pneumonia" style="width:${pnWidth}%"></span>
          <span class="split-clear" style="width:${clearWidth}%"></span>
        </div>
      </div>
    </article>
  </section>`;
}

function resultPage() {
  if (!state.result) {
    return `<section class="card empty-state"><p class="eyebrow">03 &nbsp; Result</p><h2>No result to show yet.</h2><p>Choose an image to begin an analysis.</p><a class="button button-primary" href="#/upload">Back to upload</a></section>`;
  }
  const { label, heatmapUrl } = state.result;
  const metrics = buildResultMetrics(state.result);
  const image = state.previewUrl ? `<img src="${state.previewUrl}" alt="Chest X-ray submitted for analysis">` : '<div class="xray-placeholder" role="img" aria-label="X-ray preview unavailable">Preview unavailable</div>';
  const heatmap = heatmapUrl ? `<label class="switch-row heatmap-toggle"><input id="heatmap-switch" type="checkbox"><span class="switch-track" aria-hidden="true"></span><span>Show model attention overlay</span></label>` : "";
  const tabs = ["Summary", "Breakdown", "Next steps", "Export", "About"];
  return `<section class="page-heading">
    <p class="eyebrow holiday-eyebrow">${icons.holidayTrees} Christmas edition &nbsp; / &nbsp; 03 Result</p>
    <h1>A measured second look.</h1>
    <p class="result-file-meta">${escapeHtml(metrics.fileName)} · Analyzed ${new Date(metrics.analyzedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p>
  </section>
  <div class="result-top">
    <section class="card result-summary ${metrics.isPneumonia ? "is-positive" : "is-clear"}" aria-live="polite">
      <div class="result-title-row">
        <p class="eyebrow">Model output</p>
        <span class="band-pill is-${metrics.band.tone}">${escapeHtml(metrics.band.label)} estimate</span>
      </div>
      <h1>${escapeHtml(label)}</h1>
      <div class="result-score-grid">
        <div class="result-score result-score-primary">
          <span class="result-score-label">Pneumonia probability</span>
          <strong>${formatSmartPercent(metrics.p)}</strong>
          <div class="probability-meter" role="img" aria-label="Pneumonia probability ${formatSmartPercent(metrics.p)}"><span style="width:${Math.min(metrics.percent <= 10 ? metrics.percent * 10 : metrics.percent, 100).toFixed(1)}%"></span></div>
          <span class="meter-caption">Prior-adjusted (${metrics.p.toFixed(4)})</span>
        </div>
        <div class="result-score">
          <span class="result-score-label">No Pneumonia (complement)</span>
          <strong>${formatPercent(metrics.complement, 2)}</strong>
          <div class="probability-meter is-complement" role="img" aria-label="No Pneumonia probability ${formatPercent(metrics.complement, 2)}"><span style="width:${metrics.complementPercent.toFixed(1)}%"></span></div>
          <span class="meter-caption">100% − Pneumonia %</span>
        </div>
        <div class="result-score">
          <span class="result-score-label">${metrics.rawScore !== null ? "Raw VGG16 score" : "Model confidence"}</span>
          <strong>${metrics.rawScore !== null ? `${(metrics.rawScore * 100).toFixed(1)}%` : formatPercent(metrics.confidence, 1)}</strong>
          <span class="meter-caption">${metrics.rawScore !== null ? "Before prior-odds adjustment" : "Confidence in displayed class"}</span>
        </div>
        <div class="result-score">
          <span class="result-score-label">Gap to ${metrics.thresholdPct.toFixed(2)}% cutoff</span>
          <strong>${metrics.cutoffDiff >= 0 ? "+" : "−"}${Math.abs(metrics.cutoffDiff).toFixed(2)} pts</strong>
          <span class="meter-caption">${metrics.cutoffDiff >= 0 ? "Above" : "Below"} calibrated cutoff</span>
        </div>
      </div>
      <p class="confidence-line">The model uses its validation-calibrated ${metrics.thresholdPct.toFixed(2)}% prior-adjusted cutoff (Youden's J) for classification. Decision support only — not a diagnosis.</p>
      <span class="result-status">${metrics.isPneumonia ? `${icons.alert} Above the model's calibrated ${metrics.thresholdPct.toFixed(2)}% cutoff` : `${icons.check} Below the model's calibrated ${metrics.thresholdPct.toFixed(2)}% cutoff`}</span>
    </section>
    <figure class="card preview-card" aria-label="Submitted X-ray preview">${image}</figure>
  </div>
  ${renderResultCharts(metrics)}
  <section class="result-lower">
    <div class="card result-tools">
      <div class="slider-group">
        <label class="slider-heading" for="threshold-slider"><span>Display threshold</span><output id="threshold-output">${state.threshold}%</output></label>
        <input id="threshold-slider" type="range" min="0" max="100" value="${state.threshold}" style="--range-progress:${state.threshold}%" aria-label="Display threshold for flagged findings">
        <p class="file-note">Moves the display marker and flagging rule only. It never changes the model output.</p>
      </div>
      <div class="tools-right">
        ${heatmap}
        <label class="switch-row"><input id="show-all-switch" type="checkbox" ${state.showAll ? "checked" : ""}><span class="switch-track" aria-hidden="true"></span><span>Always show pneumonia score</span></label>
      </div>
    </div>
    <div class="result-tabs segmented" role="tablist" aria-label="Result details">
      ${tabs.map((tab) => `<button role="tab" class="segment" aria-selected="${state.resultTab === tab}" data-result-tab="${tab}">${tab}</button>`).join("")}
    </div>
    <section class="result-panel-body" id="result-tab-content" role="tabpanel" aria-live="polite">${resultTabContent()}</section>
  </section>
  <div class="upload-action"><a class="button button-secondary" href="#/upload">← Back</a><a class="button button-quiet" href="#/history">View history →</a></div>`;
}

function probabilityRow(label, probability, isFlagged, isComplement = false) {
  const pct = Math.min(Math.max(probability, 0), 1) * 100;
  const barWidth = !isComplement && pct <= 10 ? pct * 10 : pct;
  return `<div class="finding-row ${isFlagged ? "is-pneumonia" : ""} ${isComplement ? "is-complement-row" : ""}">
    <div class="finding-name">${isFlagged ? `${icons.alert} ` : ""}${escapeHtml(label)}${isFlagged ? '<span class="finding-status">Meets or exceeds display threshold</span>' : isComplement ? '<span class="finding-status">Complement of pneumonia score</span>' : '<span class="finding-status">Below display threshold</span>'}</div>
    <div class="finding-bar" aria-hidden="true"><span style="width:${Math.min(barWidth, 100).toFixed(1)}%"></span></div>
    <span class="finding-value">${formatSmartPercent(probability)}</span>
  </div>`;
}

function resultTabContent() {
  if (!state.result) return "";
  const metrics = buildResultMetrics(state.result);
  const meetsThreshold = metrics.percent >= state.threshold;
  const cutoffLabel = `${metrics.thresholdPct.toFixed(2)}%`;
  if (state.resultTab === "Summary") {
    const showPneumonia = state.showAll || meetsThreshold;
    const rows = [];
    if (showPneumonia) rows.push(probabilityRow("Pneumonia", metrics.p, meetsThreshold, false));
    rows.push(probabilityRow("No Pneumonia (complement)", metrics.complement, false, true));
    const direction = metrics.cutoffDiff >= 0 ? "above" : "below";
    return `<div class="findings-list">${rows.join("")}</div>
      <div class="card interpretation-card">
        <p class="eyebrow">Plain-language summary</p>
        <p>For <strong>${escapeHtml(metrics.fileName)}</strong>, the VGG16 model estimated a <strong>${formatSmartPercent(metrics.p)}</strong> prior-adjusted probability of pneumonia${metrics.rawScore !== null ? ` (raw score <strong>${(metrics.rawScore * 100).toFixed(1)}%</strong> before prior adjustment)` : ""} and a <strong>${formatPercent(metrics.complement, 2)}</strong> complement for no pneumonia. That puts the image <strong>${Math.abs(metrics.cutoffDiff).toFixed(2)} percentage points ${direction}</strong> the calibrated <strong>${cutoffLabel}</strong> classification cutoff.</p>
        ${!showPneumonia ? `<p class="muted-note">Pneumonia is hidden from the rows above because ${formatSmartPercent(metrics.p)} is below your ${state.threshold}% display threshold. Toggle "Always show pneumonia score" or lower the slider to display it.</p>` : ""}
      </div>`;
  }
  if (state.resultTab === "Breakdown") {
    const bands = [
      { id: "very-low", label: "Very low", range: "0–9%" },
      { id: "low", label: "Low", range: "10–29%" },
      { id: "moderate", label: "Moderate", range: "30–49%" },
      { id: "elevated", label: "Elevated", range: "50–74%" },
      { id: "high", label: "High", range: "75–100%" },
    ];
    const cutoffs = [Number(metrics.thresholdPct.toFixed(2)), 1, 2, 5, 10, 50]
      .filter((v, idx, arr) => arr.indexOf(v) === idx)
      .sort((a, b) => a - b);
    const modelCutoffRounded = Number(metrics.thresholdPct.toFixed(2));
    return `<div class="breakdown-grid">
      <div class="card breakdown-card">
        <p class="eyebrow">Numeric statistics</p>
        <table class="metrics-table">
          <tbody>
            <tr><th scope="row">Pneumonia probability</th><td>${metrics.p.toFixed(4)} (${formatPercent(metrics.p, 2)})</td></tr>
            ${metrics.rawScore !== null ? `<tr><th scope="row">Raw VGG16 score (1:5 prior)</th><td>${metrics.rawScore.toFixed(4)} (${(metrics.rawScore * 100).toFixed(1)}%)</td></tr>` : ""}
            <tr><th scope="row">No Pneumonia (complement)</th><td>${metrics.complement.toFixed(4)} (${formatPercent(metrics.complement, 2)})</td></tr>
            <tr><th scope="row">Model confidence</th><td>${metrics.confidence.toFixed(4)} (${formatPercent(metrics.confidence, 2)})</td></tr>
            <tr><th scope="row">Estimated odds (P : No P)</th><td>${escapeHtml(metrics.odds)}</td></tr>
            <tr><th scope="row">Log-odds (logit)</th><td>${escapeHtml(metrics.logOdds)}</td></tr>
            <tr><th scope="row">Calibrated cutoff (Youden's J)</th><td>${cutoffLabel}</td></tr>
            <tr><th scope="row">Distance from ${cutoffLabel} cutoff</th><td>${metrics.cutoffDiff >= 0 ? "+" : "−"}${Math.abs(metrics.cutoffDiff).toFixed(2)} pts</td></tr>
            <tr><th scope="row">Current display threshold</th><td>${state.threshold}% (${meetsThreshold ? "Flagged" : "Not flagged"})</td></tr>
          </tbody>
        </table>
      </div>
      <div class="card breakdown-card">
        <p class="eyebrow">Cutoff sensitivity preview</p>
        <p class="breakdown-note">Shows how the classification flag behaves at the calibrated model cutoff and other reference points.</p>
        <table class="metrics-table">
          <thead><tr><th scope="col">Cutoff</th><th scope="col">Flag status</th><th scope="col">Difference</th></tr></thead>
          <tbody>
            ${cutoffs.map((c) => {
              const flagged = metrics.percent >= c;
              const diff = metrics.percent - c;
              const isModel = c === modelCutoffRounded;
              return `<tr class="${isModel ? "is-model-cutoff" : ""}">
                <td>${c}%${isModel ? ' <span class="tiny-tag">Model</span>' : ""}</td>
                <td><span class="flag-chip ${flagged ? "is-flagged" : "is-clear"}">${flagged ? "Flagged" : "Below"}</span></td>
                <td>${diff >= 0 ? "+" : "−"}${Math.abs(diff).toFixed(2)} pts</td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
      <div class="card breakdown-card breakdown-wide">
        <p class="eyebrow">Non-diagnostic probability bands</p>
        <div class="band-grid">
          ${bands.map((b) => `<div class="band-cell ${b.id === metrics.band.id ? "is-active" : ""}"><strong>${b.label}</strong><span>${b.range}</span>${b.id === metrics.band.id ? '<small>This image</small>' : ""}</div>`).join("")}
        </div>
      </div>
    </div>`;
  }
  if (state.resultTab === "Next steps") {
    return `<div class="next-steps-grid">
      <div class="card next-steps-card">
        <p class="eyebrow">Why no timeline forecast is shown</p>
        <p class="breakdown-note">A single chest X-ray score cannot predict how many days pneumonia might take to spread or change without clinical evaluation. Progression depends on the underlying cause (bacterial, viral, or fungal), age, oxygen levels, immune status, and other health conditions.</p>
        <p class="eyebrow" style="margin-top:16px">Helpful details to share with a clinician</p>
        <ul class="guidance-list">
          <li><strong>Symptom timeline:</strong> when cough, fever, chills, fatigue, or sputum started and whether they are changing.</li>
          <li><strong>Breathing status:</strong> shortness of breath, chest pain when breathing, or home oxygen (SpO₂) readings if available.</li>
          <li><strong>Medical history:</strong> age, asthma/COPD, heart disease, diabetes, smoking history, or immune conditions.</li>
          <li><strong>Follow-up evaluation:</strong> physical exam, vital signs, pulse oximetry, lab tests, or repeat imaging if advised.</li>
        </ul>
      </div>
      <div class="card next-steps-card is-warning-card">
        <p class="eyebrow">General warning signs</p>
        <p class="breakdown-note">Seek prompt or urgent medical attention if any of these occur, regardless of the model score:</p>
        <ul class="guidance-list">
          <li>Trouble breathing, rapid/labored breathing, or bluish lips or face.</li>
          <li>Severe chest pain or a low oxygen reading.</li>
          <li>Confusion, extreme drowsiness, persistent high fever, or inability to keep fluids down.</li>
        </ul>
        <p class="muted-note" style="margin-top:12px">Educational information only — not a diagnosis or treatment plan.</p>
      </div>
    </div>`;
  }
  if (state.resultTab === "Export") {
    const summaryText = buildPlainTextReport(state.result, metrics);
    const jsonText = JSON.stringify(buildExportJson(state.result, metrics), null, 2);
    return `<div class="export-grid">
      <div class="card export-card">
        <p class="eyebrow">Actions (metadata only)</p>
        <p class="breakdown-note">Exports include numerical outputs only — never the uploaded X-ray image.</p>
        <div class="export-actions">
          <button class="button button-primary" id="copy-summary-btn" type="button">${icons.copy} Copy summary</button>
          <button class="button button-secondary" id="copy-json-btn" type="button">${icons.copy} Copy JSON</button>
          <button class="button button-secondary" id="download-json-btn" type="button">${icons.download} Download JSON</button>
          <button class="button button-secondary" id="download-csv-btn" type="button">${icons.download} Download CSV</button>
          <button class="button button-secondary" id="print-report-btn" type="button">${icons.print} Print report</button>
        </div>
      </div>
      <div class="card export-card">
        <p class="eyebrow">Readable summary</p>
        <pre class="report-pre">${escapeHtml(summaryText)}</pre>
      </div>
      <div class="card export-card">
        <p class="eyebrow">Structured JSON</p>
        <pre class="report-pre">${escapeHtml(jsonText)}</pre>
      </div>
    </div>`;
  }
  return `<div class="card interpretation-card">
    <p class="eyebrow">About this output</p>
    <p>This binary <strong>VGG16</strong> model (ImageNet transfer learning) returns a single prior-adjusted <strong>Pneumonia</strong> probability trained on NIH ChestX-ray14 (research evaluation only). It does not predict the other 13 NIH findings or generate a localization heatmap.</p>
    <p class="muted-note">All additional views — complement percentage, odds, log-odds, probability bands, cutoff position, and export formats — are derived mathematically from that single model probability. Decision support only; not a diagnosis.</p>
  </div>`;
}

function historyRecordProbability(record) {
  if (typeof record.pneumoniaProbability === "number" && Number.isFinite(record.pneumoniaProbability)) {
    return Math.min(Math.max(record.pneumoniaProbability, 0), 1);
  }
  const conf = Math.min(Math.max(Number(record.confidence) || 0, 0), 1);
  return String(record.label || "").toLowerCase() === "pneumonia" ? conf : 1 - conf;
}

function renderHistoryTrendChart(records) {
  const chronological = [...records].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  if (chronological.length < 2) {
    return `<section class="card trend-card" aria-label="Recorded probability trend">
      <div class="visual-head">
        <p class="eyebrow">Follow-up trend (recorded scans only)</p>
        <span class="cutoff-delta">${chronological.length} saved scan${chronological.length === 1 ? "" : "s"}</span>
      </div>
      <p class="trend-empty">Save at least 2 scans with <strong>Save results to history</strong> turned on to plot actual Pneumonia probability over time. This chart never forecasts future progression.</p>
    </section>`;
  }
  const width = 760;
  const height = 220;
  const pad = { top: 22, right: 24, bottom: 38, left: 44 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const xAt = (i) => pad.left + (i / (chronological.length - 1)) * plotW;
  const yAt = (pct) => pad.top + plotH - (Math.min(Math.max(pct, 0), 100) / 100) * plotH;
  const points = chronological.map((r, i) => {
    const p = historyRecordProbability(r);
    const pct = p * 100;
    return {
      x: xAt(i),
      y: yAt(pct),
      pct,
      label: r.label,
      dateLabel: new Date(r.timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      fullDate: new Date(r.timestamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
      isPos: pct >= 50,
    };
  });
  const linePath = points.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} L${points[0].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`;
  const gridLevels = [0, 25, 50, 75, 100];
  const labelIndices = new Set([0, points.length - 1, Math.floor((points.length - 1) / 2)]);
  return `<section class="card trend-card" aria-label="Recorded probability trend">
    <div class="visual-head">
      <p class="eyebrow">Follow-up trend (recorded scans only)</p>
      <span class="cutoff-delta">${chronological.length} saved scans · no forecast</span>
    </div>
    <p class="breakdown-note">Plots actual Pneumonia probability recorded for each saved scan over time. It does not predict how fast pneumonia could change.</p>
    <div class="trend-svg-wrap">
      <svg class="trend-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Line chart of ${chronological.length} recorded Pneumonia probability scores over time">
        ${gridLevels.map((lvl) => {
          const y = yAt(lvl).toFixed(1);
          const isCutoff = lvl === 50;
          return `<line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" class="${isCutoff ? "trend-cutoff-line" : "trend-grid-line"}"></line>
            <text x="${pad.left - 8}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end" class="trend-axis-text">${lvl}%</text>`;
        }).join("")}
        <text x="${width - pad.right}" y="${(yAt(50) - 6).toFixed(1)}" text-anchor="end" class="trend-cutoff-text">50% model cutoff</text>
        <path d="${areaPath}" class="trend-area"></path>
        <path d="${linePath}" class="trend-line"></path>
        ${points.map((pt, i) => `
          <g>
            <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="5" class="trend-dot ${pt.isPos ? "is-positive" : ""}">
              <title>${escapeHtml(pt.fullDate)}: ${pt.pct.toFixed(1)}% Pneumonia (${escapeHtml(pt.label)})</title>
            </circle>
            ${labelIndices.has(i) ? `<text x="${pt.x.toFixed(1)}" y="${height - 12}" text-anchor="middle" class="trend-axis-text">${escapeHtml(pt.dateLabel)}</text>` : ""}
          </g>`).join("")}
      </svg>
    </div>
  </section>`;
}

function historyPage() {
  const allRecords = readHistory();
  const records = allRecords.filter((record) => {
    const matchesText = `${record.label} ${record.fileName || ""} ${record.timestamp}`.toLowerCase().includes(state.historyQuery.toLowerCase());
    const date = new Date(record.timestamp);
    const ageDays = (Date.now() - date.getTime()) / 86400000;
    const matchesPeriod = state.historyPeriod === "All" ? true : state.historyPeriod === "Month" ? ageDays <= 31 : state.historyPeriod === "Week" ? ageDays <= 7 : date.toDateString() === new Date().toDateString();
    const matchesFilter = state.historyFilter === "All" || record.label.toLowerCase().includes(state.historyFilter.toLowerCase());
    return matchesText && matchesPeriod && matchesFilter;
  });
  const content = records.length ? records.map((record) => {
    const p = historyRecordProbability(record);
    return `<article class="card history-item">
    <div><h2>${escapeHtml(record.label)}</h2><p>${new Date(record.timestamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}${record.fileName ? ` · ${escapeHtml(record.fileName)}` : ""} · Pneumonia ${(p * 100).toFixed(1)}%</p></div>
    <div class="history-confidence" aria-label="${(p * 100).toFixed(1)} percent pneumonia probability">${(p * 100).toFixed(1)}%</div>
  </article>`;
  }).join("") : `<section class="card empty-state"><span class="drop-icon">${icons.spark}</span><h2>Nothing here just yet.</h2><p>${allRecords.length ? "No saved scans match these filters." : "Saved results appear here only when you turn history on. Images are never saved."}</p></section>`;
  return `<section class="page-heading">
    <p class="eyebrow">04 &nbsp; History</p>
    <h1>A quiet record.</h1>
    <p>Only result metadata is kept in this browser. Images are never stored here.</p>
  </section>
  ${renderHistoryTrendChart(records)}
  <div class="history-toolbar">
    <label class="field-pill history-search">${icons.search}<input id="history-search" type="search" placeholder="Find a scan" value="${escapeHtml(state.historyQuery)}" aria-label="Find a scan"></label>
    <button class="filter-chip ${state.historyFilter !== "All" ? "is-active" : ""}" id="history-filter" type="button" aria-label="Toggle pneumonia filter">${icons.filter} <span>${escapeHtml(state.historyFilter)}</span></button>
    <div class="segmented" role="tablist" aria-label="History period">${["All", "Today", "Week", "Month"].map((period) => `<button class="segment" role="tab" aria-selected="${state.historyPeriod === period}" data-history-period="${period}">${period}</button>`).join("")}</div>
    <button class="button button-quiet" id="clear-history" type="button" ${allRecords.length ? "" : "disabled"}>Clear history</button>
  </div>
  <section class="history-list" aria-live="polite">${content}</section>`;
}

function aboutPage() {
  return `<section class="page-heading">
    <p class="eyebrow">05 &nbsp; About</p>
    <h1>Built to support, not decide.</h1>
    <p>CXR8 is a decision-support interface for reviewing chest X-rays with care and context.</p>
  </section>
  <div class="about-grid">
    <article class="card about-card"><p class="eyebrow">Model</p><h2>Binary pneumonia VGG16</h2><p>The local model is <strong>VGG16</strong> (ImageNet transfer learning, two-stage fine-tuning with unfrozen <code>block5_*</code>) predicting one prior-adjusted Pneumonia probability (balanced 1:5 sampling, prior odds factor 15.47). For research evaluation only.</p></article>
    <article class="card about-card"><p class="eyebrow">Dataset</p><h2>NIH ChestX-ray14</h2><p>112,120 frontal-view chest X-ray images (1,431 Pneumonia positive, 110,689 negative) split by patient: 78,447 train, 16,840 validation, and 16,833 test. Dataset labels are not a substitute for clinical interpretation.</p></article>
    <article class="card about-card about-wide"><p class="eyebrow">Evaluation (research only)</p><h2>Recorded VGG16 test metrics</h2>
      <p class="breakdown-note">Measured on the full held-out patient-disjoint test split of 16,833 images (<code>pneumonia_vgg16_training_report.json</code>) using the validation-calibrated Youden's J threshold (<code>0.47%</code> / <code>0.0047</code>).</p>
      <div class="eval-metric-grid">
        <div class="eval-metric"><strong>0.699</strong><span>ROC-AUC</span></div>
        <div class="eval-metric"><strong>0.036</strong><span>PR-AUC</span></div>
        <div class="eval-metric"><strong>69.6%</strong><span>Sensitivity (144/207)</span></div>
        <div class="eval-metric"><strong>58.6%</strong><span>Specificity</span></div>
        <div class="eval-metric"><strong>0.47%</strong><span>Calibrated cutoff</span></div>
      </div>
      <p class="muted-note" style="margin-top:12px">Up from the legacy 4-block CNN (ROC-AUC <code>0.597</code>, PR-AUC <code>0.019</code>, Sensitivity <code>0.0%</code>). These metrics are research evaluation only and are <strong>not</strong> evidence of clinical validity.</p>
    </article>
    <article class="card about-card about-wide"><p class="eyebrow">Limitations</p><h2>One input, one perspective</h2><ul><li>Performance depends on the training data, severe class imbalance, and image quality.</li><li>Cannot predict disease spread speed, pathogen type, or clinical progression from a single image.</li><li>Do not use this tool as the sole basis for diagnosis or treatment decisions.</li></ul></article>
    <section class="decision-panel">${icons.spark}<div><h2>Decision support only</h2><p>This tool does not diagnose. A qualified clinician must review the image, consider the full clinical picture, and make the final decision.</p></div></section>
  </div>`;
}

function designSystemPage() {
  return `<section class="page-heading">
    <p class="eyebrow">CXR8 &nbsp; / &nbsp; Design system</p>
    <h1>Calm, by design.</h1>
    <p>A small set of considered components for a clear, clinician-supportive experience.</p>
  </section>
  <section class="design-grid">
    <article class="card design-card"><h2>01 · Color palette</h2><div class="swatch-grid">
      <div class="swatch" style="background:#0F5132;color:white"><strong>Forest</strong>#0F5132</div>
      <div class="swatch" style="background:#B7D9C1;color:#0F5132"><strong>Mint</strong>#B7D9C1</div>
      <div class="swatch" style="background:#FAF9F4;color:#0F5132"><strong>Ivory</strong>#FAF9F4</div>
      <div class="swatch" style="background:#D6D3C8;color:#173C2A"><strong>Stone</strong>#D6D3C8</div>
      <div class="swatch" style="background:#B4572F;color:white"><strong>Terracotta</strong>#B4572F</div>
    </div></article>
    <article class="card design-card"><h2>02 · Typography</h2><p class="eyebrow">Small uppercase label</p><h3 style="margin:12px 0;font:400 2.2rem var(--serif)">Clarity feels good.</h3><p style="margin:0;color:var(--muted)">DM Sans keeps interface text quiet and readable.</p></article>
    <article class="card design-card"><h2>03 · Buttons</h2><div style="display:flex;flex-wrap:wrap;gap:12px"><button class="button button-primary">Analyse X-ray →</button><button class="button button-secondary">← Back</button><button class="button button-primary" disabled>Disabled</button></div></article>
    <article class="card design-card"><h2>04 · Search field</h2><label class="field-pill">${icons.search}<input type="search" placeholder="Find a scan" aria-label="Find a scan"><button class="icon-button" type="button" aria-label="Filter scans">${icons.filter}</button></label></article>
    <article class="card design-card"><h2>05 · Switches and checkbox</h2><div style="display:grid;gap:15px"><label class="switch-row"><input type="checkbox"><span class="switch-track" aria-hidden="true"></span><span>Save results to history</span></label><label class="switch-row"><input type="checkbox" checked><span class="switch-track" aria-hidden="true"></span><span>Always show pneumonia score</span></label><label class="check-row"><input type="checkbox"><span>I understand this is decision support, not a diagnosis.</span></label></div></article>
    <article class="card design-card"><h2>06 · Progress</h2><div class="analysis-progress"><strong>Reading the image, 2 of 3</strong><span>Working</span></div><div class="progress-track"><div class="progress-fill is-indeterminate"></div></div></article>
    <article class="card design-card"><h2>07 · Tabs and threshold</h2><div class="segmented" role="tablist" aria-label="Example tabs"><button class="segment" aria-selected="true">Summary</button><button class="segment" aria-selected="false">Breakdown</button><button class="segment" aria-selected="false">Export</button></div><div class="design-slider" style="margin-top:22px"><label class="slider-heading"><span>Display threshold</span><output>50%</output></label><input type="range" min="0" max="100" value="50" aria-label="Example display threshold"></div></article>
    <article class="card design-card"><h2>08 · Notifications</h2><div class="toast-demo">
      <div class="toast"><span class="toast-icon">${icons.check}</span><div class="toast-copy"><strong>All set.</strong><span>Your result is ready.</span></div><button class="icon-button" aria-label="Close notification">${icons.close}</button></div>
      <div class="toast toast-error"><span class="toast-icon">${icons.alert}</span><div class="toast-copy"><strong>That file didn't work.</strong><span>Try a PNG or JPEG.</span></div><button class="icon-button" aria-label="Close notification">${icons.close}</button></div>
    </div></article>
  </section>
  <div class="upload-action"><a class="button button-secondary" href="#/upload">← Back to upload</a></div>`;
}

function bindPageEvents(page) {
  document.querySelector("#logout-button")?.addEventListener("click", logout);
  if (page === "login") bindLoginEvents();
  if (page === "upload") bindUploadEvents();
  if (page === "analysing") document.querySelector("#cancel-analysis")?.addEventListener("click", cancelAnalysis);
  if (page === "result") bindResultEvents();
  if (page === "history") bindHistoryEvents();
  if (page === "design-system") {
    document.querySelectorAll(".toast-demo .icon-button").forEach((button) => button.addEventListener("click", () => button.closest(".toast")?.remove()));
  }
}

function bindLoginEvents() {
  const form = document.querySelector("#login-form");
  const error = document.querySelector("#login-error");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const email = document.querySelector("#login-email").value.trim().toLowerCase();
    const password = document.querySelector("#login-password").value;
    if (email === DEMO_CREDENTIALS.email && password === DEMO_CREDENTIALS.password) {
      try {
        sessionStorage.setItem(AUTH_KEY, "true");
      } catch {
        error.textContent = "This browser blocked sign-in storage. Allow session storage and try again.";
        return;
      }
      location.hash = "#/upload";
      render();
      showToast("Welcome.", "The demo workspace is ready.");
      return;
    }
    error.textContent = "Those details didn't match the demo account.";
    document.querySelector("#login-password").focus();
  });
}

function logout() {
  try {
    sessionStorage.removeItem(AUTH_KEY);
  } catch {
    // The login route will still clear access for the current rendered view.
  }
  location.hash = "#/login";
  render();
}

function bindUploadEvents() {
  const input = document.querySelector("#image-input");
  const zone = document.querySelector("#dropzone");
  const chooseFile = () => input.click();
  zone.addEventListener("click", chooseFile);
  zone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      chooseFile();
    }
  });
  input.addEventListener("change", () => setFile(input.files?.[0]));
  document.querySelector("#save-history-switch").addEventListener("change", (event) => {
    state.saveToHistory = event.target.checked;
  });
  document.querySelector("#consent-check").addEventListener("change", (event) => {
    state.consentChecked = event.target.checked;
  });
  zone.addEventListener("dragover", (event) => {
    event.preventDefault();
    zone.classList.add("is-dragging");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("is-dragging"));
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    zone.classList.remove("is-dragging");
    setFile(event.dataTransfer?.files?.[0]);
  });
  document.querySelector("#remove-file")?.addEventListener("click", clearSelectedFile);
  document.querySelector("#continue-button").addEventListener("click", beginAnalysis);
}

function handlePaste(event) {
  if (currentPage() !== "upload") return;
  const item = [...(event.clipboardData?.items ?? [])].find((entry) => entry.type.startsWith("image/"));
  const file = item?.getAsFile();
  if (file) setFile(new File([file], `pasted-xray.${file.type === "image/png" ? "png" : "jpg"}`, { type: file.type }));
}

function setFile(file) {
  if (!file) return;
  try {
    validateImage(file);
  } catch (error) {
    showToast("That file didn't work.", error.message, "error");
    return;
  }
  clearPreview();
  state.file = file;
  state.previewUrl = URL.createObjectURL(file);
  render();
}

function clearPreview() {
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.previewUrl = null;
}

function clearSelectedFile() {
  state.file = null;
  clearPreview();
  const input = document.querySelector("#image-input");
  if (input) input.value = "";
  render();
}

function updateAnalysisProgress() {
  const stageCopy = {
    uploading: "Uploading image",
    preprocessing: "Preprocessing the image",
    predicting: "Predicting findings",
  };
  const stageIndex = state.stage === "uploading" ? 1 : state.stage === "preprocessing" ? 2 : 3;
  const step = stageCopy[state.stage] || "Predicting findings";
  const actualPercent = state.stage === "uploading" && Number.isFinite(state.uploadProgress) ? Math.round(state.uploadProgress * 100) : null;
  const label = actualPercent === null ? `${step}, ${stageIndex} of 3` : `Uploading image, ${actualPercent}%`;
  const stageLabel = document.querySelector("#stage-label");
  const stagePercent = document.querySelector("#stage-percent");
  const progressTrack = document.querySelector("#progress-track");
  const progressFill = document.querySelector("#progress-fill");
  if (stageLabel) stageLabel.textContent = label;
  if (stagePercent) stagePercent.textContent = actualPercent === null ? "Working" : `${actualPercent}%`;
  if (progressTrack) {
    if (actualPercent === null) {
      progressTrack.removeAttribute("aria-valuemin");
      progressTrack.removeAttribute("aria-valuemax");
      progressTrack.removeAttribute("aria-valuenow");
      progressTrack.setAttribute("aria-valuetext", "Analysis in progress");
    } else {
      progressTrack.removeAttribute("aria-valuetext");
      progressTrack.setAttribute("aria-valuemin", "0");
      progressTrack.setAttribute("aria-valuemax", "100");
      progressTrack.setAttribute("aria-valuenow", String(actualPercent));
    }
  }
  if (progressFill) {
    progressFill.classList.toggle("is-indeterminate", actualPercent === null);
    progressFill.style.width = `${actualPercent ?? 34}%`;
  }
}

async function beginAnalysis() {
  if (!state.file) return;
  state.consentChecked = document.querySelector("#consent-check")?.checked ?? false;
  if (!state.consentChecked) {
    showToast("A quick note.", "Please confirm the decision-support notice before continuing.", "error");
    document.querySelector("#consent-check")?.focus();
    return;
  }
  state.saveToHistory = document.querySelector("#save-history-switch")?.checked ?? false;
  state.controller = new AbortController();
  state.stage = "uploading";
  state.uploadProgress = null;
  location.hash = "#/analysing";
  render();
  try {
    const result = await analyzeImage(state.file, {
      signal: state.controller.signal,
      onStage: (stage) => {
        state.stage = stage;
        if (currentPage() === "analysing") updateAnalysisProgress();
      },
      onUploadProgress: (progress) => {
        state.uploadProgress = progress;
        if (currentPage() === "analysing") updateAnalysisProgress();
      },
    });
    state.result = {
      ...result,
      fileName: state.file.name,
      analyzedAt: new Date().toISOString(),
    };
    state.resultTab = "Summary";
    let historyError = "";
    if (state.saveToHistory) {
      try {
        saveHistory(state.result);
      } catch (storageError) {
        historyError = storageError.message || "This browser could not store the result.";
      }
    }
    state.controller = null;
    location.hash = "#/result";
    render();
    if (historyError) showToast("History couldn't be saved.", `Your result is ready, but ${historyError}`, "error");
    else showToast("All set.", "Your result is ready.");
  } catch (error) {
    state.controller = null;
    if (error.name === "AbortError") {
      location.hash = "#/upload";
      render();
      return;
    }
    location.hash = "#/upload";
    render();
    showToast("Analysis couldn't be completed.", error.message || "Check the connection to the analysis service and try again.", "error");
  }
}

function cancelAnalysis() {
  state.controller?.abort();
}

async function copyText(text, successMessage) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    showToast("Copied.", successMessage);
  } catch {
    showToast("Copy failed.", "Your browser blocked clipboard access. Select the text manually.", "error");
  }
}

function bindResultTabActions() {
  if (!state.result) return;
  const metrics = buildResultMetrics(state.result);
  const baseName = metrics.fileName.replace(/\.[^.]+$/, "").replace(/[^a-z0-9_-]+/gi, "-") || "cxr8-result";
  document.querySelector("#copy-summary-btn")?.addEventListener("click", () => {
    copyText(buildPlainTextReport(state.result, metrics), "Readable summary copied to clipboard.");
  });
  document.querySelector("#copy-json-btn")?.addEventListener("click", () => {
    copyText(JSON.stringify(buildExportJson(state.result, metrics), null, 2), "Structured JSON copied to clipboard.");
  });
  document.querySelector("#download-json-btn")?.addEventListener("click", () => {
    triggerDownload(`${baseName}-result.json`, JSON.stringify(buildExportJson(state.result, metrics), null, 2), "application/json");
    showToast("Downloaded.", "Saved result metadata as JSON.");
  });
  document.querySelector("#download-csv-btn")?.addEventListener("click", () => {
    triggerDownload(`${baseName}-result.csv`, buildExportCsv(state.result, metrics), "text/csv;charset=utf-8");
    showToast("Downloaded.", "Saved result metadata as CSV.");
  });
  document.querySelector("#print-report-btn")?.addEventListener("click", () => {
    window.print();
  });
}

function bindResultEvents() {
  document.querySelector("#threshold-slider")?.addEventListener("input", (event) => {
    state.threshold = Number(event.target.value);
    event.target.style.setProperty("--range-progress", `${state.threshold}%`);
    document.querySelector("#threshold-output").value = `${state.threshold}%`;
    const marker = document.querySelector("#scale-threshold-marker");
    const markerLabel = document.querySelector("#scale-threshold-label");
    if (marker) {
      const metrics = state.result ? buildResultMetrics(state.result) : null;
      const scaleMax = metrics && metrics.percent <= 10 && metrics.thresholdPct <= 10 ? 10 : 100;
      marker.style.left = `${Math.min(Math.max((state.threshold / scaleMax) * 100, 0), 100).toFixed(2)}%`;
      marker.title = `Display threshold (${state.threshold}%)`;
    }
    if (markerLabel) markerLabel.textContent = `Display ${state.threshold}%`;
    document.querySelector("#result-tab-content").innerHTML = resultTabContent();
    bindResultTabActions();
  });
  document.querySelector("#show-all-switch")?.addEventListener("change", (event) => {
    state.showAll = event.target.checked;
    render();
  });
  document.querySelectorAll("[data-result-tab]").forEach((button) => button.addEventListener("click", () => {
    state.resultTab = button.dataset.resultTab;
    render();
  }));
  document.querySelector("#heatmap-switch")?.addEventListener("change", (event) => {
    const image = document.querySelector(".preview-card img");
    if (image && state.result.heatmapUrl) image.src = event.target.checked ? state.result.heatmapUrl : state.previewUrl;
  });
  bindResultTabActions();
}

function bindHistoryEvents() {
  document.querySelector("#history-search")?.addEventListener("input", (event) => {
    state.historyQuery = event.target.value;
    const cursor = event.target.selectionStart;
    render();
    const field = document.querySelector("#history-search");
    field.focus();
    field.setSelectionRange(cursor, cursor);
  });
  document.querySelectorAll("[data-history-period]").forEach((button) => button.addEventListener("click", () => {
    state.historyPeriod = button.dataset.historyPeriod;
    render();
  }));
  document.querySelector("#history-filter")?.addEventListener("click", () => {
    state.historyFilter = state.historyFilter === "All" ? "Pneumonia" : "All";
    showToast("History filter", `Showing ${state.historyFilter.toLowerCase()} results.`);
    render();
  });
  document.querySelector("#clear-history")?.addEventListener("click", () => {
    if (!window.confirm("Clear all saved result metadata from this browser?")) return;
    try {
      localStorage.removeItem(HISTORY_KEY);
    } catch (error) {
      showToast("History couldn't be cleared.", error.message || "This browser could not remove saved history.", "error");
      return;
    }
    render();
    showToast("History cleared.", "Saved result metadata was removed.");
  });
}

function saveHistory(result) {
  const history = readHistory();
  const topFinding = [...result.findings].sort((a, b) => b.probability - a.probability)[0];
  history.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: result.analyzedAt || new Date().toISOString(),
    fileName: result.fileName || state.file?.name || "",
    label: result.label || (result.confidence >= 0.5 ? "Pneumonia" : "No pneumonia"),
    confidence: result.confidence,
    pneumoniaProbability: topFinding?.probability ?? 0,
    topFinding: topFinding?.name ?? "",
  });
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 100)));
}

function readHistory() {
  let serialized;
  try {
    serialized = localStorage.getItem(HISTORY_KEY);
  } catch (error) {
    notifyHistoryReadError(error.message || "This browser could not access saved history.");
    return [];
  }
  if (!serialized) return [];
  let entries;
  try {
    entries = JSON.parse(serialized);
  } catch {
    notifyHistoryReadError("Saved history could not be read.");
    return [];
  }
  if (!Array.isArray(entries)) {
    notifyHistoryReadError("Saved history has an unexpected format.");
    return [];
  }
  return entries.filter((entry) => entry && typeof entry.timestamp === "string" && Number.isFinite(entry.confidence));
}

function notifyHistoryReadError(message) {
  if (historyReadErrorShown) return;
  historyReadErrorShown = true;
  showToast("History is unavailable.", message, "error");
}

function showToast(title, message, type = "success") {
  const toast = document.createElement("div");
  toast.className = `toast ${type === "error" ? "toast-error" : ""}`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  toast.innerHTML = `<span class="toast-icon">${type === "error" ? icons.alert : icons.check}</span><div class="toast-copy"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(message)}</span></div><button class="icon-button toast-close" type="button" aria-label="Close notification">${icons.close}</button>`;
  toast.querySelector("button").addEventListener("click", () => toast.remove());
  toastRegion.append(toast);
  window.setTimeout(() => toast.remove(), 6500);
}

function formatBytes(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(0)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

document.addEventListener("paste", handlePaste);
window.addEventListener("hashchange", render);
render();
