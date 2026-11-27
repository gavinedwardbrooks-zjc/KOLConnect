from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from domain.normalization import format_compact_number, parse_human_count  # noqa: E402


class Batch11FormatTests(unittest.TestCase):
    def test_compact_display_rules(self):
        cases = {
            0: "0",
            999: "999",
            1000: "1K",
            1200: "1.2K",
            14000: "14K",
            1_000_000: "1M",
            1_400_000: "1.4M",
            1_405_694: "1.41M",
            1_140_000: "1.14M",
            1_200_000_000: "1.2B",
            999_999: "1M",
        }
        for value, expected in cases.items():
            self.assertEqual(expected, format_compact_number(value), value)
        self.assertEqual("--", format_compact_number(None))
        self.assertEqual("—", format_compact_number("", empty="—"))

    def test_parse_examples_match_input_rules(self):
        self.assertEqual(159000, parse_human_count("159000"))
        self.assertEqual(159000, parse_human_count("15.9万"))
        self.assertEqual(1400000, parse_human_count("1.4M"))
        self.assertEqual(461000, parse_human_count("461 mil"))
        self.assertEqual(1500000, parse_human_count("1,5 mio"))
        self.assertEqual(0, parse_human_count("0"))
        self.assertIsNone(parse_human_count(""))
        self.assertIsNone(parse_human_count(None))


if __name__ == "__main__":
    unittest.main()
