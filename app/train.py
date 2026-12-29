"""Fine-tune the local binary pneumonia CNN on NIH ChestX-ray14 labels."""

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
    roc_auc_score,
)
from sklearn.model_selection import train_test_split


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_IMAGES = Path(r"E:\CXR8_Pneumonia_Images\images")
DEFAULT_LABELS = ROOT / "data" / "Data_Entry_2017_v2020.csv"
DEFAULT_CHECKPOINT = Path(
    r"E:\CXR8_Pneumonia_Images\pneumonia_cnn_unvalidated_training_checkpoint_2026-11-14.keras"
)
DEFAULT_OUTPUT = ROOT / "artifacts"
IMAGE_SIZE = (224, 224)
MODEL_NAME = "pneumonia_binary_nihcxr14.keras"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images-dir", type=Path, default=DEFAULT_IMAGES)
    parser.add_argument("--labels-csv", type=Path, default=DEFAULT_LABELS)
    parser.add_argument("--checkpoint", type=Path, default=DEFAULT_CHECKPOINT)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--epochs", type=int, default=10)
    parser.add_argument("--batch-size", type=int, default=16)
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


class XrayDataset(keras.utils.PyDataset):
    def __init__(
        self,
        records: pd.DataFrame,
        batch_size: int,
        shuffle: bool,
        seed: int,
    ) -> None:
        super().__init__()
        self.paths = records["image_path"].tolist()
        self.targets = records["target"].to_numpy(dtype=np.float32)
        self.batch_size = batch_size
        self.shuffle = shuffle
        self.random = np.random.default_rng(seed)
        self.indices = np.arange(len(self.paths))
        self.on_epoch_end()

    def __len__(self) -> int:
        return (len(self.paths) + self.batch_size - 1) // self.batch_size

    def __getitem__(self, batch_index: int) -> tuple[np.ndarray, np.ndarray]:
        start = batch_index * self.batch_size
        batch_indices = self.indices[start : start + self.batch_size]
        images = np.empty((len(batch_indices), *IMAGE_SIZE, 1), dtype=np.float32)
        targets = self.targets[batch_indices].reshape(-1, 1)

        for offset, index in enumerate(batch_indices):
            with Image.open(self.paths[index]) as image:
                grayscale = image.convert("L").resize(IMAGE_SIZE, Image.Resampling.BILINEAR)
                images[offset, :, :, 0] = np.asarray(grayscale, dtype=np.float32) / 255.0

        return images, targets

    def on_epoch_end(self) -> None:
        if self.shuffle:
            self.random.shuffle(self.indices)


def evaluate(
    model: keras.Model,
    dataset: XrayDataset,
    records: pd.DataFrame,
    positive_weight: float,
) -> dict[str, float]:
    weighted_scores = model.predict(dataset, verbose=0).reshape(-1)
    probabilities = weighted_scores / (
        positive_weight * (1.0 - weighted_scores) + weighted_scores
    )
    targets = records["target"].to_numpy(dtype=np.int32)
    predictions = probabilities >= 0.5
    true_negative, false_positive, false_negative, true_positive = confusion_matrix(
        targets, predictions, labels=[0, 1]
    ).ravel()
    return {
        "roc_auc": float(roc_auc_score(targets, probabilities)),
        "pr_auc": float(average_precision_score(targets, probabilities)),
        "accuracy": float(accuracy_score(targets, predictions)),
        "sensitivity_at_0_5": float(true_positive / max(true_positive + false_negative, 1)),
        "specificity_at_0_5": float(true_negative / max(true_negative + false_positive, 1)),
    }


def main() -> None:
    args = parse_args()
    if args.epochs < 1 or args.batch_size < 1:
        raise ValueError("Epochs and batch size must be positive integers.")
    random.seed(args.seed)
    np.random.seed(args.seed)

    records = prepare_records(args.images_dir, args.labels_csv)
    train_records, validation_records, test_records = split_by_patient(records, args.seed)
    positives = int(records["target"].sum())
    negatives = len(records) - positives
    if positives == 0 or negatives == 0:
        raise ValueError("Training requires both positive and negative pneumonia labels.")
    positive_weight = negatives / positives

    print(f"Matched images: {len(records):,}")
    print(f"Pneumonia-positive images: {positives:,}; negative: {negatives:,}")
    print(
        "Patient-disjoint split: "
        f"train {len(train_records):,}, validation {len(validation_records):,}, "
        f"test {len(test_records):,}"
    )
    if args.dry_run:
        print("Dry run complete; no model was loaded or trained.")
        return
    if not args.checkpoint.is_file():
        raise FileNotFoundError(f"Checkpoint not found: {args.checkpoint}")

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    torch.set_default_device(device)
    print(f"Training device: {device}")
    model = keras.models.load_model(args.checkpoint, compile=False)
    if model.input_shape != (None, 224, 224, 1) or model.output_shape != (None, 1):
        raise ValueError(
            "The checkpoint must accept 224x224 grayscale images and return one binary score."
        )
    model.compile(
        optimizer=keras.optimizers.Adam(learning_rate=1e-5),
        loss=keras.losses.BinaryCrossentropy(),
        metrics=[
            keras.metrics.AUC(name="roc_auc"),
            keras.metrics.AUC(curve="PR", name="pr_auc"),
        ],
    )

    args.output_dir.mkdir(parents=True, exist_ok=True)
    model_path = args.output_dir / MODEL_NAME
    train_data = XrayDataset(train_records, args.batch_size, True, args.seed)
    validation_data = XrayDataset(validation_records, args.batch_size, False, args.seed)
    test_data = XrayDataset(test_records, args.batch_size, False, args.seed)
    callbacks = [
        keras.callbacks.ModelCheckpoint(
            filepath=model_path,
            monitor="val_pr_auc",
            mode="max",
            save_best_only=True,
        ),
        keras.callbacks.EarlyStopping(
            monitor="val_pr_auc",
            mode="max",
            patience=3,
            restore_best_weights=True,
        ),
    ]
    history = model.fit(
        train_data,
        validation_data=validation_data,
        epochs=args.epochs,
        class_weight={0: 1.0, 1: positive_weight},
        callbacks=callbacks,
        verbose=1,
    )
    model.save(model_path)
    metrics = evaluate(model, test_data, test_records, positive_weight)

    report: dict[str, Any] = {
        "dataset": "NIH ChestX-ray14",
        "target": "Pneumonia",
        "images": len(records),
        "positive_images": positives,
        "negative_images": negatives,
        "patient_disjoint_split": {
            "train_images": len(train_records),
            "validation_images": len(validation_records),
            "test_images": len(test_records),
        },
        "positive_class_weight": positive_weight,
        "probability_correction": "weighted_binary_cross_entropy_prior_adjustment",
        "model_threshold": 0.5,
        "best_validation_pr_auc": float(max(history.history["val_pr_auc"])),
        "test_metrics": metrics,
        "model_file": model_path.name,
    }
    (args.output_dir / "pneumonia_training_report.json").write_text(
        json.dumps(report, indent=2), encoding="utf-8"
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
