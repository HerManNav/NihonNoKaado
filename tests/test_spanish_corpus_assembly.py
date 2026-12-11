import runpy
import unittest
from decimal import Decimal
import json
from pathlib import Path
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]
assembly = runpy.run_path(str(ROOT / "scripts" / "assemble-spanish-corpus.py"))
alignment = runpy.run_path(str(ROOT / "scripts" / "audit-spanish-corpus-alignment.py"))


class SpanishCorpusAssemblyTest(unittest.TestCase):
    def test_numeric_literals_keep_decimal_values(self):
        examples = (
            ("above 6.75 meters", "en", {Decimal("6.75")}),
            ("a más de 6,75 metros", "es", {Decimal("6.75")}),
            ("alcanzó el 99.9 %", "es", {Decimal("99.9")}),
            ("−2.5 degrees", "en", {Decimal("-2.5")}),
            ("I use 0.5mm lead.", "en", {Decimal("0.5")}),
            ("Uso minas de 0,5mm.", "es", {Decimal("0.5")}),
            ("Music from the 1990s", "en", set()),
        )
        for text, language, expected in examples:
            with self.subTest(text=text):
                self.assertEqual(assembly["numbers_in"](text, language), expected)

    def test_grouped_digits_are_one_value(self):
        for text, language in (
            ("1,234,567 yen", "en"),
            ("1.234.567 yenes", "es"),
            ("1 234 567 yenes", "es"),
        ):
            with self.subTest(text=text):
                self.assertEqual(assembly["numbers_in"](text, language), {1_234_567})

    def test_selection_rejects_split_pieces_of_a_decimal_as_a_match(self):
        sentence, _ = assembly["select_sentence"](
            "The platform is 6.75 meters high.",
            "La plataforma mide 6,75 metros de alto.",
            "Las plataformas miden 6 y 75 metros de alto.",
        )
        self.assertEqual(sentence, "La plataforma mide 6,75 metros de alto.")

    def test_alignment_cache_keys_include_both_sources_and_both_candidates(self):
        row = dict(id="training-example", japanese="水を飲む。", english="I drink water.",
                   current="Bebo agua.", alternate="Tomo agua.", currentScores=[0.8, 0.9])
        key = ("training-example", "水を飲む。", "I drink water.", "Bebo agua.", "Tomo agua.")
        with TemporaryDirectory() as directory:
            path = Path(directory) / "scores.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            scores = alignment["cached_scores"](path)
            self.assertEqual(scores[key], row)
            self.assertNotIn((*key[:-1], "Bebo té."), scores)

    def test_alignment_keeps_examples_with_only_one_translation_candidate(self):
        source = ["single", "水を飲む。", "I drink water.", "Bebo agua.", "", "candidate-disagreement"]
        with TemporaryDirectory() as directory:
            path = Path(directory) / "review.jsonl"
            path.write_text(json.dumps(source) + "\n", encoding="utf-8")
            queue = list(alignment["read_queue"](path))
            self.assertEqual(queue, [source])
            self.assertEqual(list(alignment["prepare"](queue, {("single", "I drink water."): "Bebo agua."})),
                             [("single", "水を飲む。", "I drink water.", "Bebo agua.", None, "candidate-disagreement")])
