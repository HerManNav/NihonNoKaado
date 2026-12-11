"""Rank Spanish candidate disagreements for local review."""

import argparse
from hashlib import file_digest
import json
import os
from pathlib import Path
import runpy
from tempfile import NamedTemporaryFile
from time import perf_counter


ROOT = Path(__file__).resolve().parents[1]
MODEL_FILES = {
    "model_quint8_avx2.onnx": "98a01d88b7de996cdea58c32ca71208c09968d143798814b2ea09d3439dc334f",
    "tokenizer.json": "2c3387be76557bd40970cec13153b3bbf80407865484b209e655e5e4729076b8",
}


def read_queue(path):
    with path.open(encoding="utf-8") as source:
        for line in source:
            row = json.loads(line)
            if len(row) == 6 and all(row[:3]) and any(row[3:5]):
                yield row


def load_published(queue):
    import gzip

    pending = {(row[0], row[2]) for row in queue}
    found = {}
    decks = ROOT / "decks"
    manifest = json.loads((decks / "example-suggestions.json").read_bytes())
    for part in manifest["parts"]:
        records = json.loads((decks / part["file"]).read_bytes())["records"]
        if not any((row.get("sourceExampleId"), row["example"]["english"]) in pending for row in records):
            continue
        with gzip.open(decks / part["spanish"]["file"], "rb") as source:
            translations = json.load(source)["rows"]
        for index, _, translation, _, _, _ in translations:
            row = records[index]
            key = row.get("sourceExampleId"), row["example"]["english"]
            if key in pending:
                found[key] = translation
                pending.remove(key)
    return found


class AlignmentModel:
    def __init__(self, directory, threads):
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer

        self.np = np
        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=128)
        self.tokenizer.enable_padding()
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        self.session = ort.InferenceSession(str(directory / "model_quint8_avx2.onnx"), options,
                                            providers=["CPUExecutionProvider"])
        self.inputs = {item.name for item in self.session.get_inputs()}

    def encode(self, texts, batch_size):
        np = self.np
        ordered = sorted(set(texts), key=lambda text: (len(text), text))
        vectors = np.empty((len(ordered), 384), dtype=np.float32)
        for start in range(0, len(ordered), batch_size):
            encoded = self.tokenizer.encode_batch(ordered[start:start + batch_size])
            mask = np.array([item.attention_mask for item in encoded], dtype=np.int64)
            inputs = {"input_ids": np.array([item.ids for item in encoded], dtype=np.int64),
                      "attention_mask": mask}
            if "token_type_ids" in self.inputs:
                inputs["token_type_ids"] = np.array([item.type_ids for item in encoded], dtype=np.int64)
            hidden = self.session.run(None, inputs)[0]
            pooled = (hidden * mask[:, :, None]).sum(axis=1) / mask.sum(axis=1, keepdims=True)
            vectors[start:start + len(encoded)] = pooled / np.linalg.norm(pooled, axis=1, keepdims=True).clip(1e-9)
            processed = start + len(encoded)
            if start // 10_000 != processed // 10_000:
                print(f"Encoded {processed}/{len(ordered)} distinct texts", flush=True)
        return {text: vectors[index] for index, text in enumerate(ordered)}


def prepare(queue, published):
    assembler = runpy.run_path(str(ROOT / "scripts" / "assemble-spanish-corpus.py"))
    select = assembler["select_sentence"]
    for source_id, japanese, english, direct, pivot, status in queue:
        if status == "calibration":
            yield source_id, japanese, english, direct, pivot, status
            continue
        current = published.get((source_id, english))
        if not current:
            continue
        choices = [select(english, text or "", "") for text in (direct, pivot)]
        alternate = next((text for text, reason in choices
                          if text and text != current and reason != "different-numbers-or-negation"), None)
        yield source_id, japanese, english, current, alternate, status


def rank(rows, model, batch_size):
    texts = (text for _, japanese, english, current, alternate, _ in rows
             for text in (japanese, english, current, alternate) if text)
    vectors = model.encode(texts, batch_size)
    for source_id, japanese, english, current, alternate, status in rows:
        ja, en = vectors[japanese], vectors[english]
        current_score = [float(ja @ vectors[current]), float(en @ vectors[current])]
        alternate_score = [float(ja @ vectors[alternate]), float(en @ vectors[alternate])] if alternate else None
        margin = min(right - left for left, right in zip(current_score, alternate_score)) if alternate_score else None
        yield {"id": source_id, "japanese": japanese, "english": english, "current": current,
               "alternate": alternate, "currentScores": current_score, "alternateScores": alternate_score,
               "margin": margin, "status": status}


def cached_scores(path):
    if not path:
        return {}
    with path.open(encoding="utf-8") as source:
        rows = (json.loads(line) for line in source)
        return {tuple(row[field] for field in ("id", "japanese", "english", "current", "alternate")): row for row in rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--queue", type=Path, required=True, help="JSONL review queue written by the Spanish assembler")
    parser.add_argument("--model", type=Path, required=True, help="Local tokenizer and quantized MiniLM model directory")
    parser.add_argument("--output", type=Path, required=True, help="Write scored Japanese and Spanish candidates here")
    parser.add_argument("--calibration", type=Path, help="Optional rows with accepted Spanish before the comparison text")
    parser.add_argument("--limit", type=int, help="Limit the production queue for a timing or quality sample")
    parser.add_argument("--reuse-scores", type=Path, help="Reuse scores for rows whose four texts and source ID are unchanged")
    parser.add_argument("--threads", type=int, default=min(8, os.cpu_count() or 1))
    parser.add_argument("--batch-size", type=int, default=128)
    args = parser.parse_args()
    started = perf_counter()
    if min(args.threads, args.batch_size, args.limit if args.limit is not None else 1) < 1:
        parser.error("The thread count, batch size, and optional limit must be positive.")
    for name, expected in MODEL_FILES.items():
        with (args.model / name).open("rb") as source:
            if file_digest(source, "sha256").hexdigest() != expected:
                parser.error(f"The alignment file {name} differs from the pinned model.")
    queue = list(read_queue(args.queue))
    if args.limit:
        queue = queue[::max(1, len(queue) // args.limit)][:args.limit]
    published = load_published(queue)
    if args.calibration:
        queue += list(read_queue(args.calibration))
    rows = list(prepare(queue, published))
    if not rows:
        parser.error("No published examples or calibration rows matched the review queue.")
    cache = cached_scores(args.reuse_scores)
    result, pending = [], []
    for row in rows:
        if previous := cache.get(row[:-1]):
            result.append({**previous, "status": row[-1]})
        else:
            pending.append(row)
    if pending:
        model = AlignmentModel(args.model, args.threads)
        result.extend(rank(pending, model, args.batch_size))
    result.sort(key=lambda row: (row["status"] == "calibration", min(row["currentScores"])))
    with NamedTemporaryFile("w", encoding="utf-8", dir=args.output.parent, delete=False) as target:
        target.writelines(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n" for row in result)
    os.replace(target.name, args.output)
    calibration = [row for row in result if row["status"] == "calibration" and row["alternateScores"]]
    print(json.dumps({"examples": len(result) - len(calibration), "scored": len(pending),
                      "reused": len(result) - len(pending), "calibration": len(calibration),
                      "acceptedAboveAlternateInBoth": sum(
                          all(a > b for a, b in zip(row["currentScores"], row["alternateScores"])) for row in calibration),
                      "seconds": round(perf_counter() - started, 1)}))


if __name__ == "__main__":
    main()
