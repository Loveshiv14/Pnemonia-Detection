"""Train a binary Pneumonia VGG16 transfer-learning model on NIH ChestX-ray14."""

from __future__ import annotations

import argparse
import json
import os
import random
from pathlib import Path
from typing import Any

os.environ["KERAS_BACKEND"] = "torch"

import keras
import numpy as np
import pandas as pd
import torch
from PIL import Image
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    confusion_matrix,
    f1_score,
    roc_auc_score,
)
from sklearn.model_selection import train_test_split


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_IMAGES = Path(r"E:\CXR8_Pneumonia_Images\images")
DEFAULT_LABELS = ROOT / "data" / "Data_Entry_2017_v2020.csv"
DEFAULT_OUTPUT = ROOT / "artifacts"
IMAGE_SIZE = (224, 224)
MODEL_NAME = "pneumonia_vgg16_nihcxr14.keras"
REPORT_NAME = "pneumonia_vgg16_training_report.json"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images-dir", type=Path, default=DEFAULT_IMAGES)
    parser.add_argument("--labels-csv", type=Path, default=DEFAULT_LABELS)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--stage1-epochs", type=int, default=6)
    parser.add_argument("--stage2-epochs", type=int, default=8)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--eval-batch-size", type=int, default=32)
    parser.add_argument(
        "--neg-per-pos",
        type=float,
        default=5.0,
        help="Negative images sampled per positive image each training epoch.",
    )
    parser.add_argument(
        "--val-neg-per-pos",
        type=float,
        default=10.0,
        help="Negative images per positive in the fast per-epoch validation subset.",
    )
    parser.add_argument("--seed", type=int, default=2026)
    parser.add_argument("--dry-run", action="store_true")
    return parser.parse_args()


def prepare_records(images_dir: Path, labels_csv: Path) -> pd.DataFrame:
    if not images_dir.is_dir():
        raise FileNotFoundError(f"Image directory not found: {images_dir}")
    if not labels_csv.is_file():
        raise FileNotFoundError(f"Labels CSV not found: {labels_csv}")

    labels = pd.read_csv(labels_csv)
    required = {"Image Index", "Finding Labels", "Patient ID"}
    missing_columns = required - set(labels.columns)
    if missing_columns:
        raise ValueError(f"Labels CSV is missing columns: {', '.join(sorted(missing_columns))}")
    if labels["Image Index"].duplicated().any():
        raise ValueError("Labels CSV contains duplicate image names.")

    image_paths = {
        path.name.lower(): path
        for path in images_dir.iterdir()
        if path.is_file() and path.suffix.lower() in {".png", ".jpg", ".jpeg"}
    }
    if not image_paths:
        raise ValueError(f"No PNG or JPEG images found in {images_dir}")

    labels["Image Index"] = labels["Image Index"].astype(str).map(lambda value: Path(value).name)
    labels["image_path"] = labels["Image Index"].map(lambda name: image_paths.get(name.lower()))
    missing_images = labels.loc[labels["image_path"].isna(), "Image Index"]
    if not missing_images.empty:
        examples = ", ".join(missing_images.head(5).tolist())
        raise ValueError(
            f"{len(missing_images)} labeled images are missing from {images_dir}; examples: {examples}"
        )

    labels["target"] = labels["Finding Labels"].fillna("").map(
        lambda value: int("Pneumonia" in str(value).split("|"))
    )
    labels["Patient ID"] = labels["Patient ID"].astype(str)
    return labels


def split_by_patient(records: pd.DataFrame, seed: int) -> tuple[pd.DataFrame, ...]:
    patient_targets = records.groupby("Patient ID", sort=True)["target"].max()
    patient_ids = patient_targets.index.to_numpy()
    patient_labels = patient_targets.to_numpy()

    train_validation_ids, test_ids = train_test_split(
        patient_ids,
        test_size=0.15,
        random_state=seed,
        stratify=patient_labels,
    )
    train_validation_targets = patient_targets.loc[train_validation_ids]
    train_ids, validation_ids = train_test_split(
        train_validation_ids,
        test_size=0.1764705882,
        random_state=seed,
        stratify=train_validation_targets.to_numpy(),
    )
    patient_column = records["Patient ID"]
    return (
        records.loc[patient_column.isin(train_ids)].reset_index(drop=True),
        records.loc[patient_column.isin(validation_ids)].reset_index(drop=True),
        records.loc[patient_column.isin(test_ids)].reset_index(drop=True),
    )


def sample_fixed_subset(
    records: pd.DataFrame, neg_per_pos: float, seed: int
) -> pd.DataFrame:
    pos = records.loc[records["target"] == 1]
    neg = records.loc[records["target"] == 0]
    neg_count = min(len(neg), max(1, int(round(len(pos) * neg_per_pos))))
    sampled_neg = neg.sample(n=neg_count, random_state=seed)
    return pd.concat([pos, sampled_neg], ignore_index=True).sample(
        frac=1.0, random_state=seed
    ).reset_index(drop=True)


class BalancedXrayDataset(keras.utils.PyDataset):
    """Yields all positives + freshly sampled negatives each epoch for fast, balanced training."""

    def __init__(
        self,
        records: pd.DataFrame,
        batch_size: int,
        neg_per_pos: float,
        augment: bool,
        seed: int,
    ) -> None:
        super().__init__()
        self.pos_records = records.loc[records["target"] == 1].reset_index(drop=True)
        self.neg_records = records.loc[records["target"] == 0].reset_index(drop=True)
        self.batch_size = batch_size
        self.neg_per_pos = neg_per_pos
        self.augment = augment
        self.rng = np.random.default_rng(seed)
        self.epoch_records = pd.DataFrame()
        self.on_epoch_end()

    def on_epoch_end(self) -> None:
        neg_count = min(
            len(self.neg_records),
            max(1, int(round(len(self.pos_records) * self.neg_per_pos))),
        )
        sampled_indices = self.rng.choice(len(self.neg_records), size=neg_count, replace=False)
        sampled_neg = self.neg_records.iloc[sampled_indices]
        combined = pd.concat([self.pos_records, sampled_neg], ignore_index=True)
        perm = self.rng.permutation(len(combined))
        self.epoch_records = combined.iloc[perm].reset_index(drop=True)

    def __len__(self) -> int:
        return (len(self.epoch_records) + self.batch_size - 1) // self.batch_size

    def __getitem__(self, batch_index: int) -> tuple[np.ndarray, np.ndarray]:
        start = batch_index * self.batch_size
        batch_df = self.epoch_records.iloc[start : start + self.batch_size]
        images = np.empty((len(batch_df), *IMAGE_SIZE, 3), dtype=np.float32)
        targets = batch_df["target"].to_numpy(dtype=np.float32).reshape(-1, 1)

        for offset, path in enumerate(batch_df["image_path"]):
            with Image.open(path) as image:
                rgb = image.convert("RGB").resize(IMAGE_SIZE, Image.Resampling.BILINEAR)
                arr = np.asarray(rgb, dtype=np.float32)
            if self.augment:
                if self.rng.random() < 0.5:
                    arr = arr[:, ::-1, :]
                brightness = float(self.rng.uniform(0.9, 1.1))
                arr = np.clip(arr * brightness, 0.0, 255.0)
            images[offset] = arr

        images = keras.applications.vgg16.preprocess_input(images)
        return images, targets


class EvalXrayDataset(keras.utils.PyDataset):
    """Deterministic RGB VGG16 evaluation dataset."""

    def __init__(self, records: pd.DataFrame, batch_size: int) -> None:
        super().__init__()
        self.paths = records["image_path"].tolist()
        self.targets = records["target"].to_numpy(dtype=np.float32)
        self.batch_size = batch_size

    def __len__(self) -> int:
        return (len(self.paths) + self.batch_size - 1) // self.batch_size

    def __getitem__(self, batch_index: int) -> tuple[np.ndarray, np.ndarray]:
        start = batch_index * self.batch_size
        end = min(start + self.batch_size, len(self.paths))
        images = np.empty((end - start, *IMAGE_SIZE, 3), dtype=np.float32)
        targets = self.targets[start:end].reshape(-1, 1)
        for offset, path in enumerate(self.paths[start:end]):
            with Image.open(path) as image:
                rgb = image.convert("RGB").resize(IMAGE_SIZE, Image.Resampling.BILINEAR)
                images[offset] = np.asarray(rgb, dtype=np.float32)
        images = keras.applications.vgg16.preprocess_input(images)
        return images, targets


def build_vgg16_model() -> tuple[keras.Model, keras.Model]:
    base_model = keras.applications.VGG16(
        include_top=False,
        weights="imagenet",
        input_shape=(*IMAGE_SIZE, 3),
    )
    base_model.trainable = False

    inputs = keras.Input(shape=(*IMAGE_SIZE, 3), name="xray_rgb")
    x = base_model(inputs, training=False)
    x = keras.layers.GlobalAveragePooling2D(name="gap")(x)
    x = keras.layers.Dropout(0.35, name="drop_1")(x)
    x = keras.layers.Dense(128, activation="relu", name="head_dense")(x)
    x = keras.layers.Dropout(0.3, name="drop_2")(x)
    outputs = keras.layers.Dense(1, activation="sigmoid", name="pneumonia_score")(x)
    model = keras.Model(inputs=inputs, outputs=outputs, name="pneumonia_vgg16")
    return model, base_model


def adjust_probabilities(raw_scores: np.ndarray, prior_odds_factor: float) -> np.ndarray:
    scores = np.clip(raw_scores, 0.0, 1.0)
    return scores / (prior_odds_factor * (1.0 - scores) + scores)


def find_optimal_threshold(targets: np.ndarray, probabilities: np.ndarray) -> dict[str, float]:
    candidates = np.unique(np.quantile(probabilities, np.linspace(0.05, 0.995, 120)))
    best_youden = -1.0
    best_youden_t = 0.5
    best_f1 = -1.0
    best_f1_t = 0.5

    for t in candidates:
        preds = (probabilities >= t).astype(np.int32)
        tn, fp, fn, tp = confusion_matrix(targets, preds, labels=[0, 1]).ravel()
        sens = tp / max(tp + fn, 1)
        spec = tn / max(tn + fp, 1)
        youden = sens + spec - 1.0
        f1 = f1_score(targets, preds, zero_division=0)
        if youden > best_youden:
            best_youden = youden
            best_youden_t = float(t)
        if f1 > best_f1:
            best_f1 = f1
            best_f1_t = float(t)

    return {
        "youden_j_threshold": best_youden_t,
        "youden_j_score": float(best_youden),
        "best_f1_threshold": best_f1_t,
        "best_f1_score": float(best_f1),
    }


def evaluate_predictions(
    targets: np.ndarray, probabilities: np.ndarray, threshold: float
) -> dict[str, float]:
    preds = (probabilities >= threshold).astype(np.int32)
    tn, fp, fn, tp = confusion_matrix(targets, preds, labels=[0, 1]).ravel()
    return {
        "roc_auc": float(roc_auc_score(targets, probabilities)),
        "pr_auc": float(average_precision_score(targets, probabilities)),
        "accuracy": float(accuracy_score(targets, preds)),
        "f1": float(f1_score(targets, preds, zero_division=0)),
        "sensitivity": float(tp / max(tp + fn, 1)),
        "specificity": float(tn / max(tn + fp, 1)),
        "true_positives": int(tp),
        "false_positives": int(fp),
        "true_negatives": int(tn),
        "false_negatives": int(fn),
    }


def main() -> None:
    args = parse_args()
    if args.stage1_epochs < 1 or args.stage2_epochs < 0 or args.batch_size < 1:
        raise ValueError("Epoch counts and batch size must be valid.")
    random.seed(args.seed)
    np.random.seed(args.seed)

    records = prepare_records(args.images_dir, args.labels_csv)
    train_records, validation_records, test_records = split_by_patient(records, args.seed)
    positives = int(records["target"].sum())
    negatives = len(records) - positives
    if positives == 0 or negatives == 0:
        raise ValueError("Training requires both positive and negative pneumonia labels.")

    true_neg_per_pos = negatives / positives
    prior_odds_factor = true_neg_per_pos / args.neg_per_pos

    print(f"Matched images: {len(records):,}")
    print(f"Pneumonia-positive images: {positives:,}; negative: {negatives:,}")
    print(
        "Patient-disjoint split: "
        f"train {len(train_records):,}, validation {len(validation_records):,}, "
        f"test {len(test_records):,}"
    )
    print(
        f"Balanced training: neg_per_pos={args.neg_per_pos:.1f} "
        f"(true ratio={true_neg_per_pos:.2f}, prior_odds_factor={prior_odds_factor:.2f})"
    )
    if args.dry_run:
        print("Dry run complete; no model was loaded or trained.")
        return

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    torch.set_default_device(device)
    print(f"Training device: {device}")

    args.output_dir.mkdir(parents=True, exist_ok=True)
    model_path = args.output_dir / MODEL_NAME
    report_path = args.output_dir / REPORT_NAME

    model, base_model = build_vgg16_model()
    train_data = BalancedXrayDataset(
        train_records,
        batch_size=args.batch_size,
        neg_per_pos=args.neg_per_pos,
        augment=True,
        seed=args.seed,
    )
    fast_val_records = sample_fixed_subset(validation_records, args.val_neg_per_pos, args.seed)
    fast_val_data = EvalXrayDataset(fast_val_records, args.eval_batch_size)

    print(
        f"\n--- Stage 1: Train VGG16 classification head "
        f"({args.stage1_epochs} epochs, {len(train_data)} steps/epoch) ---"
    )
    model.compile(
        optimizer=keras.optimizers.Adam(learning_rate=1e-3),
        loss=keras.losses.BinaryCrossentropy(),
        metrics=[
            keras.metrics.AUC(name="roc_auc"),
            keras.metrics.AUC(curve="PR", name="pr_auc"),
        ],
    )
    s1_callbacks = [
        keras.callbacks.ModelCheckpoint(
            filepath=model_path,
            monitor="val_roc_auc",
            mode="max",
            save_best_only=True,
        ),
        keras.callbacks.ReduceLROnPlateau(
            monitor="val_roc_auc",
            mode="max",
            factor=0.5,
            patience=2,
            min_lr=1e-5,
            verbose=1,
        ),
        keras.callbacks.EarlyStopping(
            monitor="val_roc_auc",
            mode="max",
            patience=3,
            restore_best_weights=True,
        ),
    ]
    h1 = model.fit(
        train_data,
        validation_data=fast_val_data,
        epochs=args.stage1_epochs,
        callbacks=s1_callbacks,
        verbose=1,
    )
    best_val_roc = float(max(h1.history["val_roc_auc"]))
    best_val_pr = float(max(h1.history["val_pr_auc"]))

    if args.stage2_epochs > 0:
        print(
            f"\n--- Stage 2: Fine-tune VGG16 block5 "
            f"({args.stage2_epochs} epochs, LR=1e-5) ---"
        )
        base_model.trainable = True
        for layer in base_model.layers:
            layer.trainable = layer.name.startswith("block5_")

        model.compile(
            optimizer=keras.optimizers.Adam(learning_rate=1e-5),
            loss=keras.losses.BinaryCrossentropy(),
            metrics=[
                keras.metrics.AUC(name="roc_auc"),
                keras.metrics.AUC(curve="PR", name="pr_auc"),
            ],
        )
        s2_callbacks = [
            keras.callbacks.ModelCheckpoint(
                filepath=model_path,
                monitor="val_roc_auc",
                mode="max",
                save_best_only=True,
            ),
            keras.callbacks.ReduceLROnPlateau(
                monitor="val_roc_auc",
                mode="max",
                factor=0.5,
                patience=2,
                min_lr=1e-6,
                verbose=1,
            ),
            keras.callbacks.EarlyStopping(
                monitor="val_roc_auc",
                mode="max",
                patience=3,
                restore_best_weights=True,
            ),
        ]
        h2 = model.fit(
            train_data,
            validation_data=fast_val_data,
            epochs=args.stage2_epochs,
            callbacks=s2_callbacks,
            verbose=1,
        )
        best_val_roc = max(best_val_roc, float(max(h2.history["val_roc_auc"])))
        best_val_pr = max(best_val_pr, float(max(h2.history["val_pr_auc"])))

    # Reload best saved checkpoint for final calibration & evaluation
    best_model = keras.models.load_model(model_path, compile=False)

    print(f"\n--- Calibrating threshold on validation set ({len(fast_val_records):,} images) ---")
    val_raw = best_model.predict(fast_val_data, verbose=0).reshape(-1)
    val_probs = adjust_probabilities(val_raw, prior_odds_factor)
    val_targets = fast_val_records["target"].to_numpy(dtype=np.int32)
    thresholds = find_optimal_threshold(val_targets, val_probs)
    calibrated_threshold = thresholds["youden_j_threshold"]
    print(f"Calibrated threshold (Youden's J): {calibrated_threshold:.4f}")

    print(f"\n--- Evaluating on FULL patient-disjoint test set ({len(test_records):,} images) ---")
    test_data = EvalXrayDataset(test_records, args.eval_batch_size)
    test_raw = best_model.predict(test_data, verbose=0).reshape(-1)
    test_probs = adjust_probabilities(test_raw, prior_odds_factor)
    test_targets = test_records["target"].to_numpy(dtype=np.int32)
    metrics_calibrated = evaluate_predictions(test_targets, test_probs, calibrated_threshold)
    metrics_at_0_5 = evaluate_predictions(test_targets, test_probs, 0.5)

    report: dict[str, Any] = {
        "architecture": "VGG16 (ImageNet transfer learning)",
        "dataset": "NIH ChestX-ray14",
        "target": "Pneumonia",
        "input_shape": [224, 224, 3],
        "images": len(records),
        "positive_images": positives,
        "negative_images": negatives,
        "patient_disjoint_split": {
            "train_images": len(train_records),
            "validation_images": len(validation_records),
            "test_images": len(test_records),
        },
        "balanced_training": {
            "neg_per_pos": args.neg_per_pos,
            "true_neg_per_pos": true_neg_per_pos,
            "stage1_epochs": args.stage1_epochs,
            "stage2_epochs": args.stage2_epochs,
        },
        "positive_class_weight": prior_odds_factor,
        "probability_correction": "balanced_sampling_prior_odds_adjustment",
        "model_threshold": calibrated_threshold,
        "threshold_calibration": thresholds,
        "best_validation_roc_auc": best_val_roc,
        "best_validation_pr_auc": best_val_pr,
        "test_metrics": metrics_calibrated,
        "test_metrics_at_0_5": metrics_at_0_5,
        "test_probability_quantiles": {
            "p05": float(np.quantile(test_probs, 0.05)),
            "p50": float(np.quantile(test_probs, 0.50)),
            "p95": float(np.quantile(test_probs, 0.95)),
            "max": float(np.max(test_probs)),
        },
        "model_file": model_path.name,
    }
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
