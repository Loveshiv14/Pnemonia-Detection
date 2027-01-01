<p align="center">
  <img src="assets/cxr8-pipeline.svg?v=4" alt="CXR8 Pneumonia Detection Pipeline" width="100%" />
</p>

> **Research & clinician-support notice:** CXR8 provides a local front end for a chest X-ray prediction service. It does **not** provide a diagnosis--a clinician makes the final decision.

## Model & Service Status

- **Architecture:** **VGG16** (`keras.applications.VGG16`, pretrained on ImageNet) predicting a single `Pneumonia` probability (`0`–`1`), not all 14 NIH findings. Grayscale X-rays are converted to 3-channel RGB (`224×224×3`) with `vgg16.preprocess_input`.
- **Training strategy:** Two-stage transfer learning (frozen head → unfrozen `block5_*` fine-tuning) with balanced epochs (all positives + freshly sampled negatives per epoch), light augmentation, prior-odds probability adjustment, and validation-set threshold calibration.
- **Validation:** Patient-disjoint train/validation/test split reporting ROC-AUC, PR-AUC, F1, sensitivity, and specificity on the full held-out test set.
- **Backward compatibility:** `app/app.py` automatically loads `artifacts/pneumonia_vgg16_nihcxr14.keras` when present, and falls back to the legacy 4-block CNN (`pneumonia_binary_nihcxr14.keras`) otherwise.
- **Privacy by design:** PNG/JPEG uploads up to 15 MB. Analysis runs on the local machine. History is off by default and stores metadata only in `localStorage` (never images).

## Quick Start

Requirements: Git LFS and Python 3.10 or newer. The trained model files are stored with Git LFS, so pull them after cloning:

```powershell
git lfs install
git lfs pull
```

Create a virtual environment and install the CPU-compatible dependencies:

```powershell
# Windows PowerShell
py -3.10 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Start both local services in separate terminals:

```powershell
# Terminal 1: model API
.\.venv\Scripts\python.exe -m app.app
```

```powershell
# Terminal 2: front end
python -m http.server 8000 --bind 127.0.0.1 --directory app/frontend
```

Open **http://127.0.0.1:8000**. The front end and model API are both bound to loopback; no hosted service, account, or training run is needed. macOS/Linux users can create the environment with `python3 -m venv .venv` and run the venv interpreter at `.venv/bin/python` in place of `.\.venv\Scripts\python.exe`.

<details>
<summary><strong>API Contract & Upload Flow</strong></summary>

Uploads go to `/gradio_api/upload`, call `/gradio_api/call/predict` with a Gradio 5 `FileData` input, and stream completion from `/gradio_api/call/predict/{event_id}`. Progress tracks real transferred bytes during upload and uses indeterminate steps for preprocessing and prediction.

```json
{
  "label": "Pneumonia",
  "confidence": 0.82,
  "findings": [
    { "name": "Pneumonia", "probability": 0.82 }
  ]
}
```

The local Gradio service also returns formatted HTML as its second output; the static front end reads JSON from the first output and removes temporary upload files after prediction.

</details>

<details>
<summary><strong>Training Paths & Artifacts</strong></summary>

- Images: `E:\CXR8_Pneumonia_Images\images`
- Metadata: `data/Data_Entry_2017_v2020.csv`
- Pretrained backbone: `keras.applications.VGG16` (`weights="imagenet"`, downloaded automatically once)
- Outputs: `artifacts/pneumonia_vgg16_nihcxr14.keras` and `artifacts/pneumonia_vgg16_training_report.json` (the legacy `pneumonia_binary_nihcxr14.keras` artifact is preserved and never overwritten).
- Training is optional; the checked-in model is used for local analysis. Tune epochs, sampling ratio, and batch sizes via `.\.venv\Scripts\python.exe -m app.train --help`.

</details>

## Local-only use

The application has no authentication and is intended to run only on the local machine. Do not expose either service to a network or use the predictions as a diagnosis or the sole basis for clinical decisions.

