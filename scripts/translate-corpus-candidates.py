"""Generate resumable Spanish candidates from the pinned Japanese and English corpus.

Run with the original OPUS-MT ja-es SentencePiece files and converted CTranslate2
weights. This produces review input, separate from the published dictionaries.
"""

import argparse
import gzip
import json
import re
import runpy
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DECKS = ROOT / "decks"
SOURCE = DECKS / "source-data"
ARCHIVE_MANIFEST = SOURCE / "tkg-suggestion-entries-32c267cb-manifest.json"


def read_json(path):
    with path.open(encoding="utf8") as source:
        return json.load(source)


def plain_japanese(markup):
    surface = re.sub(r"⟦([^⟦⟧]*)⟧", lambda m: m[1].split("→", 1)[0], markup)
    return re.sub(r"\{([^{}|]+)\|[^{}]+\}", r"\1", surface).strip()


def sentence_clauses(text):
    start = 0
    result = []
    for boundary in re.finditer(r"[.!?]\s+(?=[A-Z¿¡—\"])", text):
        prefix = text[start:boundary.start() + 1]
        if re.search(r"\b(?:[A-Z]|Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|e\.g|i\.e|a\.m|p\.m)\.$", prefix):
            continue
        result.append(prefix)
        start = boundary.end()
    result.append(text[start:])
    return result


def source_sentences():
    manifest = read_json(DECKS / "example-suggestions.json")
    wanted = set()
    for part in manifest["parts"]:
        rows = read_json(DECKS / part["file"])["records"]
        wanted.update(row["sourceExampleId"] for row in rows if row.get("sourceExampleId"))
    found = {}
    for part in read_json(ARCHIVE_MANIFEST)["archives"]:
        with gzip.open(SOURCE / part["file"], "rt", encoding="utf8") as archive:
            for record in json.load(archive)["entries"]:
                for example in json.loads(record["content"])["examples"]:
                    if example["id"] in wanted:
                        found[example["id"]] = plain_japanese(example["japanese"])
    if wanted != found.keys():
        raise ValueError(f"Missing Japanese source for {len(wanted - found.keys())} bundled examples")
    return found


def english_segments():
    parts = runpy.run_path(str(ROOT / "scripts" / "translate-spanish-decks.py"))["parts"]
    sentences, annotations = set(), set()
    for part in read_json(DECKS / "example-suggestions.json")["parts"]:
        for row in read_json(DECKS / part["file"])["records"]:
            if row["language"] != "en":
                continue
            example = row["example"]
            sentences.update([row["meaning"], example["english"], *row.get("meaningAliases", [])])
            sentences.update(sentence_clauses(example["english"]))
            annotations.update(word["meaning"].split(" Base compound: ")[0] for word in example["wordMeanings"])
    for annotation in annotations:
        sentences.update(value.strip() for protected, value in parts(annotation, True) if not protected and value.strip())
    return sentences


def tokenizers(model, source_language):
    if source_language == "ja" or (model / "source.spm").is_file():
        import sentencepiece

        source_sp = sentencepiece.SentencePieceProcessor(model_file=str(model / "source.spm"))
        target_sp = sentencepiece.SentencePieceProcessor(model_file=str(model / "target.spm"))
        punctuation = str.maketrans({"—": "-", "–": "-", "’": "'", "“": '"', "”": '"'})
        return lambda text: source_sp.encode(text.translate(punctuation), out_type=str), target_sp.decode

    from sacremoses import MosesDetokenizer, MosesPunctNormalizer, MosesTokenizer
    from subword_nmt.apply_bpe import BPE

    with (model / "source.bpe").open(encoding="utf8") as source:
        bpe = BPE(source)
    normalize = MosesPunctNormalizer(lang="en").normalize
    tokenize = MosesTokenizer(lang="en").tokenize
    detokenize = MosesDetokenizer(lang="es").detokenize

    def encode(text):
        words = tokenize(normalize(text), aggressive_dash_splits=True, return_str=True)
        return bpe.process_line(words).split()

    def decode(tokens):
        words = " ".join(tokens).replace("@@ ", "").removesuffix("@@").replace(" @-@ ", "-")
        return detokenize(words.split())

    return encode, decode


def model_output_ok(text):
    compact = re.sub(r"\s+", "", text)
    return bool(compact and not re.search(r"<unk>|�|⁇", text, re.I)
                and not re.fullmatch(r"(.{2,24}?)\1{12,}", compact))


def main():
    import ctranslate2

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--source-language", default="ja", choices=("ja", "en"))
    parser.add_argument("--device", default="cpu", choices=("cpu", "cuda"))
    parser.add_argument("--threads", default=6, type=int)
    parser.add_argument("--limit", type=int, help="Run a small pilot before processing the entire corpus")
    args = parser.parse_args()
    remaining = set(source_sentences().values()) if args.source_language == "ja" else english_segments()
    total = len(remaining)
    if args.output.exists():
        with args.output.open(encoding="utf8") as previous:
            for line in previous:
                remaining.discard(json.loads(line)[0])
    encode, decode = tokenizers(args.model, args.source_language)
    translator = ctranslate2.Translator(str(args.model / "ct2"), device=args.device,
                                       compute_type="int8_float16" if args.device == "cuda" else "int8",
                                       intra_threads=args.threads)
    pending = sorted(remaining, key=lambda sentence: (len(sentence), sentence))[:args.limit]
    start = time.monotonic()
    rejected = 0
    print(f"{total:,} unique {args.source_language} strings, {len(pending):,} to translate", flush=True)
    with args.output.open("a", encoding="utf8") as output:
        for offset in range(0, len(pending), 128):
            batch = pending[offset:offset + 128]
            tokens = [encode(line) + ["</s>"] for line in batch]
            results = translator.translate_batch(tokens, beam_size=2, return_scores=True, max_decoding_length=128)
            written = 0
            for original, result in zip(batch, results, strict=True):
                translated = decode(result.hypotheses[0])
                if not model_output_ok(translated):
                    rejected += 1
                    continue
                output.write(json.dumps([original, translated, result.scores[0]], ensure_ascii=False) + "\n")
                written += 1
            output.flush()
            if not written:
                raise ValueError(f"No usable translations in the {args.source_language} batch at offset {offset}")
            if offset % 1024 == 0 or offset + len(batch) == len(pending):
                print(f"{offset + len(batch):,}/{len(pending):,} in {time.monotonic() - start:.1f}s", flush=True)
    if rejected:
        print(f"Skipped {rejected:,} malformed model outputs.", flush=True)


if __name__ == "__main__":
    main()
