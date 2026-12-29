<p align="center">
  <img src="assets/cxr8-pipeline.svg?v=2" alt="CXR8 Pneumonia Detection Pipeline" width="100%" />
</p>

> **Research & clinician-support notice:** CXR8 provides a calm front-end for a chest X-ray prediction service. It does **not** provide a diagnosisâ€”a clinician makes the final decision.

## Model & Service Status

- **Architecture:** Four-block binary CNN (not VGG16) predicting a single `Pneumonia` probability (`0`â€“`1`), not all 14 NIH findings.
- **Validation:** Patient-disjoint train/validation/test split reporting ROC-AUC, PR-AUC, sensitivity, and specificity.
- **Privacy by design:** PNG/JPEG uploads up to 15 MB. History is off by default and stores metadata only in `localStorage` (never images).

## Quick Start

```powershell
# 1. Serve the static front end (http://127.0.0.1:8000 & /design-system/)
python -m http.server 8000 --directory app/frontend
```

```powershell
# 2. Install dependencies, dry-run, train, and launch Gradio (127.0.0.1:7860)
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m app.train --dry-run
.\.venv\Scripts\python.exe -m app.train
.\.venv\Scripts\python.exe -m app.app
```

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

The Gradio service also returns formatted HTML as its second output; the static front end reads JSON from the first output and expects Gradio to delete temporary upload files after prediction.

</details>

<details>
<summary><strong>Training Paths & Artifacts</strong></summary>

- Images: `E:\CXR8_Pneumonia_Images\images`
- Metadata: `data/Data_Entry_2017_v2020.csv`
- Source checkpoint (never overwritten): `E:\CXR8_Pneumonia_Images\pneumonia_cnn_unvalidated_training_checkpoint_2026-11-14.keras`
- Outputs: written separately under `artifacts/` (override flags with `python -m app.train --help`).

</details>

<details>
<summary><strong>Demo Sign-In & Production Firebase Checklist</strong></summary>

The static gate is demo-only (`clinician@cxr8.demo` / `CXR8demo!2026`) and unsuitable for clinical use. Before real deployment, swap in Firebase Authentication:

- Enable only deployment-approved identity providers.
- Deny access to patient or clinical records by default in Firebase Security Rules.
- Serve over HTTPS and restrict authorized domains in Firebase.
- Keep service-account keys and server credentials out of the front end.
- Confirm MFA, password policy, session duration, audit logging, account recovery, and regional data rules with security.
- Maintain separate Firebase projects for development and production.

</details>

