<p align="center">
  <img src="assets/cxr8-pipeline.svg?v=4" alt="CXR8 Pneumonia Detection Pipeline" width="100%" />
</p>

> **Research & clinician-support notice:** CXR8 provides a calm front-end for a chest X-ray prediction service. It does **not** provide a diagnosis--a clinician makes the final decision.

## Model & Service Status

- **Architecture:** **VGG16** (`keras.applications.VGG16`, pretrained on ImageNet) predicting a single `Pneumonia` probability (`0`–`1`), not all 14 NIH findings. Grayscale X-rays are converted to 3-channel RGB (`224×224×3`) with `vgg16.preprocess_input`.
- **Training strategy:** Two-stage transfer learning (frozen head → unfrozen `block5_*` fine-tuning) with balanced epochs (all positives + freshly sampled negatives per epoch), light augmentation, prior-odds probability adjustment, and validation-set threshold calibration.
- **Validation:** Patient-disjoint train/validation/test split reporting ROC-AUC, PR-AUC, F1, sensitivity, and specificity on the full held-out test set.
- **Backward compatibility:** `app/app.py` automatically loads `artifacts/pneumonia_vgg16_nihcxr14.keras` when present, and falls back to the legacy 4-block CNN (`pneumonia_binary_nihcxr14.keras`) otherwise.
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
- Pretrained backbone: `keras.applications.VGG16` (`weights="imagenet"`, downloaded automatically once)
- Outputs: `artifacts/pneumonia_vgg16_nihcxr14.keras` and `artifacts/pneumonia_vgg16_training_report.json` (the legacy `pneumonia_binary_nihcxr14.keras` artifact is preserved and never overwritten).
- Tune epochs, sampling ratio, and batch sizes via `.\.venv\Scripts\python.exe -m app.train --help`.

</details>

<details>
<summary><strong>Live Deployment: Render (Backend) + Firebase (Auth & Hosting)</strong></summary>

1. **Deploy the VGG16 API on Render:**
   - Push this repo to GitHub (`Loveshiv14/Pnemonia-Detection`) with Git LFS enabled for `artifacts/pneumonia_vgg16_nihcxr14.keras`.
   - Create a **Web Service** on [Render](https://render.com) connected to your repo (it will auto-detect `render.yaml` + `Dockerfile` + `requirements-render.txt`; use the **Standard** plan / 2 GB RAM for PyTorch + VGG16).
   - Copy your live Render URL (e.g., `https://cxr8-pneumonia-api.onrender.com`).

2. **Enable Firebase Authentication & Hosting:**
   - Create a project in [Firebase Console](https://console.firebase.google.com), enable **Email/Password** under *Authentication → Sign-in method*, and register a Web App to get `firebaseConfig`.
   - Update `app/frontend/config.js` with your Render URL (`window.CXR8_API_ORIGIN`) and `window.CXR8_FIREBASE_CONFIG`.
   - Deploy the frontend (`firebase.json` + `firestore.rules` deny-by-default):
     ```powershell
     npm install -g firebase-tools
     firebase login
     firebase use --add
     firebase deploy --only hosting,firestore:rules
     ```
   - Add your live Firebase Hosting domain under *Authentication → Settings → Authorized domains*.

</details>

<details>
<summary><strong>Demo Sign-In & Production Security Checklist</strong></summary>

The static gate is demo-only (credentials are not displayed in the UI or stored in plaintext in this README) and is unsuitable for clinical use. Before real deployment, swap in server-side authentication such as Firebase Authentication:

- Enable only deployment-approved identity providers.
- Deny access to patient or clinical records by default in Firebase Security Rules.
- Serve over HTTPS and restrict authorized domains in Firebase.
- Keep service-account keys and server credentials out of the front end.
- Confirm MFA, password policy, session duration, audit logging, account recovery, and regional data rules with security.
- Maintain separate Firebase projects for development and production.

</details>

