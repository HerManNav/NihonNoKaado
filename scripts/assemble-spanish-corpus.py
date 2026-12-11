"""Select, validate, and pack Spanish text for the shared example corpus."""

import argparse
from collections import Counter
from decimal import Decimal
from functools import lru_cache
import gzip
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import sys
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
DECKS = ROOT / "decks"
SOURCE = DECKS / "source-data"
ARCHIVE_MANIFEST = SOURCE / "tkg-suggestion-entries-32c267cb-manifest.json"
SPANISH_CACHE = SOURCE / "spanish-corpus-localized.json.gz"
REVIEWED = ROOT / "scripts" / "spanish-translation-overrides.json"
EDITORIAL = ROOT / "scripts" / "spanish-corpus-editorial.json"
VERB_FORMS = ROOT / "scripts" / "corpus-verb-forms.json"

SMALL_NUMBERS = {
    "en": "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(),
    "es": "cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte".split(),
}
TENS = {
    "en": "twenty thirty forty fifty sixty seventy eighty ninety".split(),
    "es": "veinte treinta cuarenta cincuenta sesenta setenta ochenta noventa".split(),
}


@lru_cache(maxsize=2)
def number_pattern(language):
    words = {word: i for i, word in enumerate(SMALL_NUMBERS[language]) if word not in {"one", "uno"}}
    for i, tens in enumerate(TENS[language], 2):
        words[tens] = i * 10
        for unit in range(1, 10):
            words[tens + (" y " if language == "es" else " ") + SMALL_NUMBERS[language][unit]] = i * 10 + unit
    if language == "en":
        words.update({"twentieth": 20, "fifteenth": 15, "twenty fifth": 25, "sub zero": 0})
    else:
        words.update({"veintiuno": 21, "veintidós": 22, "veintitrés": 23, "veinticuatro": 24, "veinticinco": 25,
                      "veintiséis": 26, "veintisiete": 27, "veintiocho": 28, "veintinueve": 29,
                      "ambos": 2, "ambas": 2, "bidimensional": 2, "bidimensionales": 2,
                      "tridimensional": 3, "tridimensionales": 3, "subcero": 0})
    words_pattern = "|".join(re.escape(word) for word in sorted(words, key=len, reverse=True))
    digits = r"[+-]?[0-9]+(?:[.,][0-9]+|[ \u00a0\u202f][0-9]{3}\b)*"
    boundary = r"(?=\b|(?:mm|cm|km|mg|kg|ml|hz|m|g|l|h)\b)"
    return re.compile(rf"(?<!\w)({digits})(?:st|nd|rd|th|º|ª)?{boundary}|\b({words_pattern})\b"), words


@lru_cache(maxsize=2)
def digit_formats(language):
    styles = [(".", ",")] if language == "en" else [(",", "."), (".", ",")]
    formats = []
    for decimal, grouping in styles:
        fraction, thousands = re.escape(decimal), re.escape(grouping)
        integer = rf"(?:[0-9]+|[0-9]{{1,3}}(?:{thousands}[0-9]{{3}})+)"
        formats.append((re.compile(rf"[+-]?{integer}(?:{fraction}[0-9]+)?"), decimal, grouping))
    return formats


def numbers_in(text, language):
    pattern, words = number_pattern(language)
    text = re.sub(r"\b([0-9]+):00\b", r"\1", text.lower().replace("−", "-"))
    if language == "es":
        for value, roman in [(18, "xviii"), (19, "xix"), (20, "xx"), (21, "xxi")]:
            text = re.sub(rf"\bsiglo {roman}\b", f"siglo {value}", text)
    text = re.sub(r"(?<=[^\W\d_])-(?=[^\W\d_])", " ", text)
    numbers = set()
    for digits, word in pattern.findall(text):
        if word:
            numbers.add(words[word])
            continue
        compact_digits = re.sub(r"[ \u00a0\u202f]", "", digits)
        for notation, decimal, grouping in digit_formats(language):
            if notation.fullmatch(compact_digits):
                numbers.add(Decimal(compact_digits.replace(grouping, "").replace(decimal, ".")))
    return numbers


def read(path):
    with path.open(encoding="utf8") as source:
        return json.load(source)


def read_candidates(path):
    with path.open(encoding="utf8") as source:
        return {original: (translation, score) for original, translation, score in map(json.loads, source)}


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def identity(row):
    example = row["example"]
    fields = [row["japanese"], row["meaning"], example["romaji"], example["hiragana"], example["english"],
              [[word["romaji"], word["meaning"], word.get("entryId"), word.get("senseNumber")]
               for word in example["wordMeanings"]], row.get("meaningAliases", [])]
    return sha256(compact(fields).encode()).hexdigest()


def clean(value):
    value = unicodedata.normalize("NFC", value).strip()
    return re.sub(r"\s+([,.!?;:])", r"\1", re.sub(r"([¿¡])\s+", r"\1", value))


@lru_cache(maxsize=131_072)
def usable(value):
    if not value or not re.search(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]", value) or re.search(r"<unk>|�|[\x00-\x1f]", value, re.I):
        return False
    words = re.findall(r"[^\W\d_]+", value.casefold())
    if len(words) > 28 and len(set(words)) * 3 <= len(words):
        return False
    return not any(words[start:start + size] * 5 == words[start:start + size * 5]
                   for size in range(1, min(len(words) // 5, 4) + 1)
                   for start in range(len(words) - size * 5 + 1))


def usable_gloss(value):
    return usable(value) or bool(re.fullmatch(r"[+−-]?[0-9]+(?:[.,: ][0-9]+)*(?:\s*%)?", value))


def content_words(value):
    value = "".join(c for c in unicodedata.normalize("NFD", value.lower()) if not unicodedata.combining(c))
    return {word for word in re.findall(r"[a-z]+", value) if len(word) >= 3
            and word not in {"que", "del", "los", "las", "una", "para", "por", "con", "sus", "como"}}


def agreement(direct, pivot):
    if not direct or not pivot:
        return None
    a, b = content_words(direct), content_words(pivot)
    return len(a & b) / max(1, min(len(a), len(b)))


def select_sentence(english, direct, pivot):
    question = english.endswith("?")
    numbers = numbers_in(english, "en")
    polarity_text = re.sub(r",\s*(?:is|are|do|does|did|was|were|can)n['’]t\s+\w+\?$", "", english, flags=re.I)
    polarity_text = re.sub(r"\bnot guilty\b", "innocent", polarity_text, flags=re.I)
    negative = bool(re.search(r"\b(?:not|never|neither|cannot)\b|n['’]t\b", polarity_text, re.I))
    choices = []
    for candidate in (pivot, direct):
        candidate = clean(candidate)
        if not usable(candidate):
            continue
        if re.search(r"[ぁ-ヿ一-龯]", candidate):
            continue
        if len(english.split()) >= 5 and re.findall(r"\w+", english.lower()) == re.findall(r"\w+", candidate.lower()):
            continue
        if len(english.split()) >= 5 and len(candidate.split()) < len(english.split()) * 0.4:
            continue
        if english.startswith("To ") and candidate.lower().startswith("para "):
            candidate = candidate[5:]
            candidate = candidate[:1].upper() + candidate[1:]
        if question and not candidate.endswith("?"):
            candidate = "¿" + candidate.lstrip("¿").rstrip(".?!") + "?"
        elif english.endswith(".") and candidate[-1:] not in ".?!…\"”'":
            candidate += "."
        kept_numbers = numbers_in(candidate, "es")
        keeps_negative = re.search(r"\b(?:no|nunca|ni|sin|jamás|tampoco|imposible|nadie|ning\w*|nada)\b", candidate, re.I)
        choices.append((candidate, numbers.issubset(kept_numbers) + (not negative or bool(keeps_negative))))
    if not choices:
        return None, "no-usable-sentence"
    best, evidence = max(choices, key=lambda item: item[1])
    similarity = agreement(direct, pivot)
    flag = "different-numbers-or-negation" if evidence < 2 else "candidate-disagreement" if similarity is None or similarity < 0.45 else "candidate-agreement"
    return best, flag


def starter_reviews():
    english = read(DECKS / "english/most-common-2000.json")["cards"]
    spanish = read(DECKS / "spanish/most-common-2000-es.json")["cards"]
    editorial = {row["rank"]: row for row in read(ROOT / "scripts/default-spanish-editorial.json")}
    sentences, notes = {}, {}
    for rank, (source, localized) in enumerate(zip(english, spanish, strict=True), 1):
        edit = editorial.get(rank, {})
        for original, translation in zip(source["examples"], localized["examples"], strict=True):
            context = original["romaji"], original["hiragana"]
            if context != (translation["romaji"], translation["hiragana"]):
                raise ValueError(f"Starter review has different Japanese at rank {rank}")
            if rank <= 100 or edit.get("translation"):
                sentences.setdefault((*context, original["english"]), set()).add(translation["english"])
            for position, (word, localized_word) in enumerate(zip(
                    original["wordMeanings"], translation["wordMeanings"], strict=True)):
                if rank <= 100 or str(position) in edit.get("annotations", {}):
                    if word["romaji"] != localized_word["romaji"]:
                        raise ValueError(f"Starter review has different tokens at rank {rank}, position {position}")
                    key = *context, position, word["romaji"], word["meaning"]
                    notes.setdefault(key, set()).add(localized_word["meaning"])
    # Reuse an approved value only when every matching review agrees.
    return tuple({key: next(iter(values)) for key, values in group.items() if len(values) == 1}
                 for group in (sentences, notes))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--japanese-candidates", type=Path, required=True)
    parser.add_argument("--english-candidates", type=Path, required=True)
    parser.add_argument("--review-queue", type=Path, required=True)
    parser.add_argument("--manifest-stdin", action="store_true", help="Read the new base part list from stdin")
    parser.add_argument("--archive-review-queue", action="store_true", help="Save the compressed source review queue")
    args = parser.parse_args()
    direct = read_candidates(args.japanese_candidates)
    pivot = read_candidates(args.english_candidates)
    editorial = read(EDITORIAL)
    verb_forms = read(VERB_FORMS)
    starter_sentences, starter_notes = starter_reviews()
    annotation_suffixes = editorial["annotationSuffixes"]
    original_labels = {label: original for original, label in verb_forms["continuingFormLabels"].items()}
    reviewed_forms = {
        f"{form} of {lemma} ({english})": f"{label} de {lemma} ({spanish})"
        for form, label in editorial["reviewedFormLabels"].items()
        for lemma, senses in editorial["reviewedFormGlosses"].items()
        for english, spanish in senses.items()
    }
    overrides = {**reviewed_forms, **read(REVIEWED), **editorial["glosses"], **annotation_suffixes}
    lexeme_edits = editorial["lexemes"]
    parts = runpy.run_path(str(ROOT / "scripts" / "translate-spanish-decks.py"))["parts"]

    preparation = runpy.run_path(str(ROOT / "scripts" / "translate-corpus-candidates.py"))
    plain_japanese = preparation["plain_japanese"]
    sentence_clauses = preparation["sentence_clauses"]
    japanese = {}
    for part in read(ARCHIVE_MANIFEST)["archives"]:
        with gzip.open(SOURCE / part["file"], "rt", encoding="utf8") as stream:
            for entry in json.load(stream)["entries"]:
                for example in json.loads(entry["content"])["examples"]:
                    japanese[example["id"]] = plain_japanese(example["japanese"])

    def lookup(text):
        if re.fullmatch(r"[0-9]+(?::[0-5][0-9])?", text):
            return text
        localized = clean(overrides.get(text) or pivot.get(text, ("", 0))[0])
        if text.startswith("to "):
            localized = re.sub(r"(^|[;,]\s*)(?:para|a)\s+(?=[a-záéíóúñ]+[aei]r\b)", r"\1", localized, flags=re.I)
        return localized

    def lexical_edit(item, text):
        key = f"{item.get('entryId')}:{item.get('senseNumber')}"
        senses = lexeme_edits.get(key, {})
        return senses.get(text) or senses.get(original_form_note(text))

    def original_form_note(text):
        prefix, separator, body = text.partition(" of ")
        return f"{original_labels[prefix]}{separator}{body}" if separator and prefix in original_labels else text

    @lru_cache(maxsize=None)
    def translate_annotation(text, romaji):
        text = text.split(" Base compound: ")[0]
        original = original_form_note(text)
        contextual = (editorial["annotations"].get(text, {}).get(romaji)
                      or editorial["annotations"].get(original, {}).get(romaji))
        if contextual:
            return contextual
        if text in overrides:
            return clean(overrides[text])
        if original != text and original in overrides:
            return clean(overrides[original])
        prefix, separator, suffix = text.rpartition("; ")
        if separator and suffix in annotation_suffixes:
            localized = translate_annotation(prefix, romaji)
            return f"{localized}; {annotation_suffixes[suffix]}" if usable_gloss(localized) else ""
        if form := verb_forms["suruForms"].get(romaji):
            english, spanish = form
            if text == english:
                return spanish
            prefix = f"{english}; combined with "
            if text.startswith(prefix) and re.fullmatch(r"[a-z']+", stem := text[len(prefix):]):
                return f"{spanish}; se combina con {stem}"
        if (ending := verb_forms["splitEndings"].get(romaji)) and text == ending[0]:
            return ending[1]
        if (result := verb_forms["resultStateForms"].get(romaji)) and text == result[1]:
            return result[2]
        if original != text:
            localized = translate_annotation(original, romaji)
            label, _, rest = original.partition(" of ")
            lemma, separator, _ = rest.partition(" (")
            if separator and (match := re.fullmatch(r".+ de " + re.escape(lemma) + r"\s*\((.+)\)", localized)):
                return f"{editorial['reviewedFormLabels'][label]} de {lemma} ({match[1]})"
            return localized
        output = []
        for protected, segment in parts(text, True):
            if protected:
                output.append(segment)
                continue
            original = segment.strip()
            localized = lookup(original)
            if not usable_gloss(localized):
                return ""
            if original.startswith("to ") and localized.lower().startswith("para "):
                localized = localized[5:]
            output.append(segment.replace(original, localized, 1))
        return clean("".join(output))

    manifest = json.load(sys.stdin) if args.manifest_stdin else read(DECKS / "example-suggestions.json")
    localized = {}
    counts = Counter()
    lexical_counts = Counter()
    missing_notes = Counter()
    seen_editorial = set()
    with args.review_queue.open("w", encoding="utf8") as queue:
        for part in manifest["parts"]:
            rows = read(DECKS / part["file"])["records"]
            reviewed = {(row["japanese"], row["example"]["romaji"], row["example"]["hiragana"]): row for row in rows
                        if row["language"] == "es" and row.get("reviewed")}
            for row in rows:
                if row["language"] != "en":
                    continue
                counts["englishRecords"] += 1
                example = row["example"]
                key = identity(row)
                known = reviewed.get((row["japanese"], example["romaji"], example["hiragana"]))
                if known and (known.get("sourceExampleId") is None or known.get("sourceExampleId") == row.get("sourceExampleId")):
                    counts["pairedReview"] += 1
                    continue
                source = japanese.get(row.get("sourceExampleId"), "")
                direct_text = direct.get(source, ("", 0))[0]
                pivot_text = pivot.get(example["english"], ("", 0))[0]
                clauses = sentence_clauses(example["english"])
                if len(sentence_clauses(pivot_text)) < len(clauses):
                    available = [clean(pivot.get(clause, ("", 0))[0]) for clause in clauses]
                    if all(usable(item) for item in available):
                        pivot_text = " ".join(available)
                sentence, status = select_sentence(example["english"], direct_text, pivot_text)
                context = example["romaji"], example["hiragana"]
                sentence_edit = editorial["sentences"].get(row.get("sourceExampleId"))
                if sentence_edit:
                    romaji, sentence = sentence_edit[:2]
                    if romaji != example["romaji"]:
                        raise ValueError(f"Spanish sentence editorial alignment mismatch: {row.get('sourceExampleId')}")
                    seen_editorial.add(row["sourceExampleId"])
                    status = "editorial-sentence"
                elif approved := starter_sentences.get((*context, example["english"])):
                    sentence = approved
                    status = "starter-sentence"
                edited_meaning = lexical_edit(row, row["meaning"])
                lexical_counts["headwordRows"] += bool(edited_meaning)
                meaning = edited_meaning or lookup(row["meaning"])
                annotations = []
                for position, word in enumerate(example["wordMeanings"]):
                    edited_annotation = lexical_edit(word, word["meaning"])
                    lexical_counts["annotationPositions"] += bool(edited_annotation)
                    annotation = edited_annotation or translate_annotation(word["meaning"], word["romaji"])
                    if not usable_gloss(annotation):
                        approved = starter_notes.get((*context, position, word["romaji"], word["meaning"]))
                        if approved and usable_gloss(approved):
                            annotation = approved
                            counts["starterNoteFallbacks"] += 1
                    annotations.append(annotation)
                if not sentence or not usable_gloss(meaning) or not all(usable_gloss(item) for item in annotations):
                    status = "missingLocalizedText"
                    if not usable_gloss(meaning):
                        missing_notes[row["meaning"]] += 1
                    for word, annotation in zip(example["wordMeanings"], annotations, strict=True):
                        if not usable_gloss(annotation):
                            missing_notes[word["meaning"]] += 1
                else:
                    aliases = list(dict.fromkeys(alias for source_alias in row.get("meaningAliases", [])
                                                 if usable(alias := lexical_edit(row, source_alias) or lookup(source_alias))
                                                 and alias != meaning))
                    localized[key] = [meaning, sentence, annotations, aliases,
                                      status in {"candidate-agreement", "editorial-sentence", "starter-sentence"}]
                counts[status] += 1
                if status not in {"candidate-agreement", "editorial-sentence", "starter-sentence"}:
                    queue.write(compact([row.get("sourceExampleId"), source, example["english"], direct_text, pivot_text, status]) + "\n")

    if editorial["sentences"].keys() - seen_editorial:
        raise ValueError(f"Unmatched Spanish editorial entries: {editorial['sentences'].keys() - seen_editorial}")
    data = compact({"format": 1, "records": localized}).encode()
    SPANISH_CACHE.write_bytes(gzip.compress(data, compresslevel=9, mtime=0))
    if args.archive_review_queue:
        (SOURCE / "spanish-corpus-review.jsonl.gz").write_bytes(gzip.compress(args.review_queue.read_bytes(), compresslevel=9, mtime=0))
    report = {**counts, "editorialLexemeEdits": dict(lexical_counts),
              "localizedTextSets": len(localized), "cacheBytes": SPANISH_CACHE.stat().st_size,
              "mostFrequentMissingGlosses": missing_notes.most_common(30)}
    (SOURCE / "spanish-corpus-build-report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
