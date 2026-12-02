import json
import os
import pickle

import numpy as np

from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.model_selection import train_test_split


INPUT_FILE = "server/ai/training-data.json"
MODEL_FILE = "server/ai/question-policy.pkl"


QUESTION_ATTRIBUTES = [
    "human",
    "fictional",
    "animal",
    "athlete",
    "footballer",
    "actor",
    "musician",
    "politician",
    "argentine",
    "portuguese",
    "superhero",
    "marvel",
    "dc",
]


def load_dataset():
    with open(
        INPUT_FILE,
        "r",
        encoding="utf-8",
    ) as file:
        return json.load(file)


def question_features(state, question):
    attribute = question["attribute"]

    top_probabilities = (
        state.get("topCandidateProbabilities", [])
    )

    top_probabilities = (
        top_probabilities[:10]
        + [0.0] * 10
    )[:10]

    features = [
        state.get("questionsAsked", 0),
        state.get("candidateCount", 0),
        state.get("confidence", 0.0),
        state.get("topGap", 0.0),
        state.get("entropy", 0.0),
        state.get("knownAttributeCount", 0),

        question.get("score", 0.0),
        question.get("coverage", 0.0),
        question.get("balance", 0.0),
        question.get("informationGain", 0.0),
    ]

    features.extend(top_probabilities)

    for known_attribute in QUESTION_ATTRIBUTES:
        features.append(
            1.0
            if known_attribute == attribute
            else 0.0
        )

    return features


def build_training_matrix(dataset):
    X = []
    y = []

    for example in dataset["examples"]:
        state = example["state"]

        for question in example["availableQuestions"]:
            X.append(
                question_features(
                    state,
                    question,
                )
            )

            y.append(
                question.get(
                    "oracleInformationGain",
                    0.0,
                )
            )

    return (
        np.asarray(X, dtype=np.float32),
        np.asarray(y, dtype=np.float32),
    )


def main():
    print("Loading dataset...")

    dataset = load_dataset()

    print(
        f"Games: {dataset['games']}"
    )

    print(
        f"Training states: {len(dataset['examples'])}"
    )

    X, y = build_training_matrix(
        dataset
    )

    print(
        f"Candidate/question rows: {len(X)}"
    )

    print(
        f"Feature count: {X.shape[1]}"
    )

    print("")
    print("Splitting dataset...")

    X_train, X_test, y_train, y_test = (
        train_test_split(
            X,
            y,
            test_size=0.20,
            random_state=42,
        )
    )

    print(
        f"Train rows: {len(X_train)}"
    )

    print(
        f"Test rows: {len(X_test)}"
    )

    print("")
    print("Training Random Forest...")

    model = RandomForestRegressor(
        n_estimators=150,
        max_depth=14,
        min_samples_leaf=3,
        n_jobs=-1,
        random_state=42,
    )

    model.fit(
        X_train,
        y_train,
    )

    print("Training complete.")

    predictions = model.predict(
        X_test
    )

    mae = mean_absolute_error(
        y_test,
        predictions,
    )

    r2 = r2_score(
        y_test,
        predictions,
    )

    print("")
    print("Model evaluation:")
    print(
        f"MAE: {mae:.6f}"
    )

    print(
        f"R²: {r2:.6f}"
    )

    print("")
    print("Saving model...")

    with open(
        MODEL_FILE,
        "wb",
    ) as file:
        pickle.dump(
            {
                "model": model,
                "feature_count": X.shape[1],
                "question_attributes":
                    QUESTION_ATTRIBUTES,
            },
            file,
        )

    print(
        f"Saved: {MODEL_FILE}"
    )

    print("")
    print("Feature importance:")

    importance = model.feature_importances_

    ranked = sorted(
        enumerate(importance),
        key=lambda item: item[1],
        reverse=True,
    )

    feature_names = [
        "questionsAsked",
        "candidateCount",
        "confidence",
        "topGap",
        "entropy",
        "knownAttributeCount",
        "questionScore",
        "coverage",
        "balance",
        "informationGain",
    ]

    feature_names.extend(
        [
            f"topProbability{i + 1}"
            for i in range(10)
        ]
    )

    feature_names.extend(
        [
            f"attribute:{attribute}"
            for attribute
            in QUESTION_ATTRIBUTES
        ]
    )

    for index, value in ranked[:15]:
        print(
            f"{feature_names[index]:35} {value:.6f}"
        )


if __name__ == "__main__":
    main()