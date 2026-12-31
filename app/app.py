"""Local Gradio API for the trained binary pneumonia model."""

from __future__ import annotations

import html
import json
import logging
import os
import tempfile
from pathlib import Path
from typing import TypedDict

os.environ["KERAS_BACKEND"] = "torch"

import gradio as gr
import keras
import numpy as np
from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
VGG16_MODEL_PATH = ROOT / "artifacts" / "pneumonia_vgg16_nihcxr14.keras"
VGG16_REPORT_PATH = ROOT / "artifacts" / "pneumonia_vgg16_training_report.json"
LEGACY_MODEL_PATH = ROOT / "artifacts" / "pneumonia_binary_nihcxr14.keras"
LEGACY_REPORT_PATH = ROOT / "artifacts" / "pneumonia_training_report.json"
IMAGE_SIZE = (224, 224)


def load_model_and_report() -> tuple[keras.Model, float, float, bool]:
    """Load the VGG16 model if trained, otherwise fall back to the legacy 4-block CNN."""
    if VGG16_MODEL_PATH.is_file() and VGG16_REPORT_PATH.is_file():
        model_path, report_path, is_vgg16 = VGG16_MODEL_PATH, VGG16_REPORT_PATH, True
    elif LEGACY_MODEL_PATH.is_file() and LEGACY_REPORT_PATH.is_file():
        model_path, report_path, is_vgg16 = LEGACY_MODEL_PATH, LEGACY_REPORT_PATH, False
    else:
        raise FileNotFoundError(
            "Train the model first with `python -m app.train`; a trained model and report are required."
        )
    report = json.loads(report_path.read_text(encoding="utf-8"))
    positive_weight = report.get("positive_class_weight")
    if not isinstance(positive_weight, (int, float)) or positive_weight <= 0:
        raise ValueError("Training report is missing a valid positive class weight.")
    threshold = report.get("model_threshold", 0.5)
    if not isinstance(threshold, (int, float)) or not (0.0 < threshold < 1.0):
        threshold = 0.5
    model = keras.models.load_model(model_path, compile=False)
    expected_shape = (None, 224, 224, 3) if is_vgg16 else (None, 224, 224, 1)
    if model.input_shape != expected_shape or model.output_shape != (None, 1):
        raise ValueError(
            f"The trained model ({model_path.name}) has an unexpected shape: "
            f"{model.input_shape} -> {model.output_shape}"
        )
    return model, float(positive_weight), float(threshold), is_vgg16


MODEL, POSITIVE_WEIGHT, MODEL_THRESHOLD, IS_VGG16 = load_model_and_report()


class Finding(TypedDict):
    name: str
    probability: float


class Prediction(TypedDict):
    label: str
    confidence: float
    threshold: float
    raw_score: float
    findings: list[Finding]


HOLIDAY_TREES = (
    '<svg viewBox="0 0 48 30" width="40" height="25" fill="none" aria-hidden="true">'
    '<path d="m12 2-8 9h5l-7 8h8v7h5v-7h8l-7-8h5l-8-9-1 3-1-3Z" fill="#0F5132"/>'
    '<path d="M35 2 27 11h5l-7 8h8v7h5v-7h8l-7-8h5l-8-9-1 3-1-3Z" fill="#B4572F"/>'
    '<circle cx="12" cy="13" r="1.5" fill="#B4572F"/>'
    '<circle cx="17" cy="18" r="1.5" fill="#F2C66D"/>'
    '<circle cx="35" cy="13" r="1.5" fill="#B7D9C1"/>'
    '<circle cx="40" cy="18" r="1.5" fill="#F2C66D"/>'
    "</svg>"
)


def posterior_probability(weighted_score: float) -> float:
    score = min(max(weighted_score, 0.0), 1.0)
    return score / (POSITIVE_WEIGHT * (1.0 - score) + score)


def remove_temporary_upload(image_path: str) -> None:
    uploaded_path = Path(image_path).resolve()
    cache_path = Path(gr.utils.get_cache_folder()).resolve()
    if uploaded_path.is_relative_to(cache_path) and uploaded_path.is_file():
        try:
            uploaded_path.unlink()
        except OSError:
            logging.exception("Could not remove temporary uploaded image: %s", uploaded_path)


def validate_chest_xray_image(image: Image.Image) -> None:
    """Reject clearly non-X-ray uploads (color photos, line art, blank frames, banners)."""
    width, height = image.size
    if width < 64 or height < 64:
        raise gr.Error(
            "Image is too small. Please upload a clear frontal chest X-ray (PNG or JPEG)."
        )
    aspect = width / max(height, 1)
    if aspect < 0.55 or aspect > 1.80:
        raise gr.Error(
            "This image does not look like a chest X-ray (unusual aspect ratio). Please upload a frontal chest X-ray."
        )
    rgb = np.asarray(
        image.convert("RGB").resize(IMAGE_SIZE, Image.Resampling.BILINEAR),
        dtype=np.float32,
    )
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    chroma = np.maximum(np.maximum(np.abs(r - g), np.abs(g - b)), np.abs(r - b))
    if float(chroma.mean()) > 12.0 or float(np.quantile(chroma, 0.95)) > 35.0:
        raise gr.Error(
            "This appears to be a color image, not a chest X-ray. Please upload a grayscale frontal chest X-ray."
        )
    gray = 0.299 * r + 0.587 * g + 0.114 * b
    gray_std = float(gray.std())
    gray_mean = float(gray.mean())
    if gray_std < 18.0 or gray_mean < 25.0 or gray_mean > 225.0:
        raise gr.Error(
            "This image is too blank, dark, or bright to be a chest X-ray. Please upload a valid frontal chest X-ray."
        )
    extreme_frac = float(((gray <= 10) | (gray >= 245)).mean())
    mid_frac = float(((gray >= 30) & (gray <= 220)).mean())
    if extreme_frac > 0.55 or mid_frac < 0.35:
        raise gr.Error(
            "This image does not look like a chest X-ray (high-contrast graphic, screenshot, or illustration detected). Please upload a frontal chest X-ray."
        )


def predict_xray(image_path: str) -> Prediction:
    if not image_path:
        raise gr.Error("Choose a chest X-ray image to continue.")
    try:
        with Image.open(image_path) as image:
            validate_chest_xray_image(image)
            if IS_VGG16:
                rgb = image.convert("RGB").resize(IMAGE_SIZE, Image.Resampling.BILINEAR)
                array = np.asarray(rgb, dtype=np.float32)[None, :, :, :]
                array = keras.applications.vgg16.preprocess_input(array)
            else:
                gray = image.convert("L").resize(IMAGE_SIZE, Image.Resampling.BILINEAR)
                array = np.asarray(gray, dtype=np.float32)[None, :, :, None] / 255.0
        weighted_score = float(MODEL.predict(array, verbose=0)[0, 0])
        pneumonia_probability = posterior_probability(weighted_score)
        label = "Pneumonia" if pneumonia_probability >= MODEL_THRESHOLD else "No Pneumonia"
        return {
            "label": label,
            "confidence": max(pneumonia_probability, 1.0 - pneumonia_probability),
            "threshold": MODEL_THRESHOLD,
            "raw_score": weighted_score,
            "findings": [
                {"name": "Pneumonia", "probability": pneumonia_probability},
            ],
        }
    finally:
        remove_temporary_upload(image_path)


def render_prediction(result: Prediction) -> str:
    probability = result["findings"][0]["probability"]
    threshold = result.get("threshold", MODEL_THRESHOLD)
    raw_score = result.get("raw_score", probability)
    label = html.escape(result["label"])
    probability_pct = probability * 100
    threshold_pct = threshold * 100
    raw_pct = raw_score * 100
    outcome_class = "is-positive" if result["label"] == "Pneumonia" else "is-clear"
    bar_width = min(max(probability_pct * 10 if probability_pct <= 10 else probability_pct, 0), 100)
    return f"""
    <section class="prediction-card {outcome_class}" aria-live="polite">
      <div class="prediction-heading">
        <span class="prediction-kicker">Your result</span>
        <span class="prediction-badge"><span class="holiday-tree-pair">{HOLIDAY_TREES}</span> Holiday edition</span>
      </div>
      <h2>{label}</h2>
      <div class="prediction-scores">
        <div class="prediction-score">
          <span>Prior-adjusted probability</span>
          <strong>{probability_pct:.2f}%</strong>
          <div class="prediction-track" role="img" aria-label="Pneumonia probability {probability_pct:.2f}%">
            <span style="width:{bar_width:.1f}%"></span>
          </div>
        </div>
        <div class="prediction-score">
          <span>Raw VGG16 score (cutoff {threshold_pct:.2f}%)</span>
          <strong>{raw_pct:.1f}%</strong>
        </div>
      </div>
      <p class="prediction-note">Calibrated screening cutoff: {threshold_pct:.2f}% prior-adjusted probability. Decision support only—not a diagnosis.</p>
    </section>
    """


def predict_for_display(image_path: str) -> tuple[Prediction, str]:
    result = predict_xray(image_path)
    return result, render_prediction(result)


GRADIO_CSS = """
.gradio-container {
  max-width: 1120px !important;
  margin: 0 auto !important;
  color: #173c2a !important;
  background:
    radial-gradient(ellipse at 85% 0%, rgba(183, 217, 193, .3), transparent 32rem),
    #faf9f4 !important;
}
.holiday-hero {
  position: relative;
  overflow: hidden;
  margin: 1rem 0 1.25rem;
  padding: clamp(1.5rem, 5vw, 3rem);
  border: 1px solid rgba(15, 81, 50, .12);
  border-radius: 24px;
  background: linear-gradient(125deg, #fffdf8, #edf4eb 72%, #f8eee7);
  box-shadow: 0 12px 35px rgba(15, 81, 50, .08);
}
.holiday-hero::before {
  position: absolute;
  top: 0;
  right: 8%;
  left: 8%;
  height: 17px;
  border-top: 2px solid rgba(15, 81, 50, .2);
  background:
    radial-gradient(circle, #b4572f 0 3px, transparent 3.6px) 0 0 / 52px 14px repeat-x,
    radial-gradient(circle, #0f5132 0 3px, transparent 3.6px) 26px 0 / 52px 14px repeat-x;
  content: "";
  opacity: .75;
}
.holiday-hero::after {
  position: absolute;
  top: 18%;
  right: 8%;
  color: rgba(180, 87, 47, .24);
  content: "✦";
  font-size: 5rem;
  animation: holiday-twinkle 3s ease-in-out infinite;
}
.holiday-label {
  display: inline-flex;
  align-items: center;
  gap: .35rem;
  margin: 0 0 .75rem;
  padding: .4rem .8rem;
  border: 1px solid rgba(180, 87, 47, .22);
  border-radius: 999px;
  color: #7a3b20;
  background: #f8eee7;
  font-size: .78rem;
  font-weight: 600;
  letter-spacing: .06em;
}
.holiday-tree-pair { display: inline-flex; align-items: center; }
.holiday-tree-pair svg { display: block; transform-origin: bottom center; animation: holiday-sway 4s ease-in-out infinite; }
.prediction-badge { display: inline-flex; align-items: center; gap: .3rem; }
.holiday-hero h1 { margin: 0 0 .55rem; color: #0f5132; font-size: clamp(2rem, 5vw, 3rem); }
.holiday-hero p:last-child { max-width: 650px; margin: 0; color: #53665a; line-height: 1.7; }
.upload-panel, .result-panel {
  padding: clamp(1rem, 3vw, 1.5rem);
  border: 1px solid rgba(15, 81, 50, .1);
  border-radius: 20px;
  background: rgba(255, 253, 248, .9);
  box-shadow: 0 8px 25px rgba(15, 81, 50, .06);
}
.upload-panel { height: 100%; }
.prediction-card {
  padding: 1.4rem;
  border: 1px solid rgba(15, 81, 50, .12);
  border-radius: 18px;
  background: linear-gradient(145deg, #fffdf8, #f1f5ee);
  animation: result-arrive .45s ease-out both;
}
.prediction-card.is-positive { border-color: rgba(180, 87, 47, .28); background: linear-gradient(145deg, #fffaf6, #f8eee7); }
.prediction-heading, .prediction-scores { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
.prediction-kicker { color: #647267; font-size: .8rem; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; }
.prediction-badge { color: #7a3b20; font-size: .78rem; }
.prediction-card h2 { margin: .6rem 0 1.2rem; color: #0f5132; font-size: clamp(1.8rem, 4vw, 2.5rem); }
.prediction-scores { align-items: stretch; }
.prediction-score { flex: 1; min-width: 0; padding: 1rem; border-radius: 14px; background: rgba(231, 240, 232, .72); }
.prediction-score > span { display: block; color: #53665a; font-size: .85rem; }
.prediction-score strong { display: block; margin: .25rem 0; color: #0f5132; font-size: 2rem; font-variant-numeric: tabular-nums; }
.prediction-track { height: 7px; overflow: hidden; border-radius: 99px; background: #d6d3c8; }
.prediction-track span { display: block; height: 100%; border-radius: inherit; background: #b4572f; transition: width .6s ease; }
.prediction-note { margin: 1rem 0 0; color: #647267; font-size: .85rem; line-height: 1.6; }
.service-note { color: #647267; font-size: .85rem; line-height: 1.6; }
@keyframes holiday-twinkle { 0%, 100% { opacity: .45; transform: scale(.88) rotate(0); } 50% { opacity: 1; transform: scale(1.08) rotate(18deg); } }
@keyframes holiday-sway { 0%, 100% { transform: rotate(-2deg); } 50% { transform: rotate(2deg); } }
@keyframes result-arrive { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
@media (max-width: 700px) {
  .prediction-scores { flex-direction: column; }
  .holiday-hero::after { top: 8%; right: 5%; font-size: 3rem; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; scroll-behavior: auto !important; transition-duration: .01ms !important; }
}
"""

with gr.Blocks(
    title="CXR8 — Pneumonia Detection",
    css=GRADIO_CSS,
    theme=gr.themes.Soft(
        primary_hue="green",
        secondary_hue="orange",
        neutral_hue="stone",
    ),
) as demo:
    gr.HTML(
        f"""
        <header class="holiday-hero">
          <span class="holiday-label"><span class="holiday-tree-pair">{HOLIDAY_TREES}</span> Christmas edition</span>
          <h1>A thoughtful second look.</h1>
          <p>Upload a chest X-ray for a pneumonia prediction, presented clearly and with care.
          This tool supports clinical review; it does not provide a diagnosis.</p>
        </header>
        """
    )
    with gr.Row(equal_height=True):
        with gr.Column(scale=1, elem_classes="upload-panel"):
            image_input = gr.Image(
                type="filepath",
                label="Chest X-ray",
                sources=["upload"],
                height=360,
            )
            analyze_button = gr.Button("Analyze X-ray", variant="primary")
            gr.Markdown(
                "PNG or JPEG · up to 15 MB\n\n"
                "**Privacy note:** the image is sent to the configured analysis "
                "service and removed from its temporary upload cache after prediction.",
                elem_classes="service-note",
            )
        with gr.Column(scale=1, elem_classes="result-panel"):
            prediction_json = gr.JSON(label="Prediction data", visible=False)
            prediction_display = gr.HTML(
                value=(
                    '<div class="prediction-card"><span class="prediction-kicker">'
                    "Prediction result</span><p class=\"prediction-note\">"
                    "Upload an image and select Analyze to see the result here.</p></div>"
                ),
                label="Prediction result",
            )
    analyze_button.click(
        fn=predict_for_display,
        inputs=image_input,
        outputs=[prediction_json, prediction_display],
        api_name="predict",
    )


if __name__ == "__main__":
    demo.launch(
        server_name="0.0.0.0",
        server_port=int(os.environ.get("PORT", "7860")),
        share=os.environ.get("GRADIO_SHARE", "").lower() == "true",
        max_file_size="15mb",
    )
