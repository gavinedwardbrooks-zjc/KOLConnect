from __future__ import annotations

from pathlib import Path
import sys
import unittest


ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.domain.creator_language import (  # noqa: E402
    CREATOR_LANGUAGE_CODES,
    creator_language_label,
    creator_language_options,
    detect_creator_language,
    detect_from_profile_page,
    extract_official_language,
    normalize_creator_language,
    preserved_language_tag,
)


class CreatorLanguageTests(unittest.TestCase):
    def test_catalog_includes_required_codes(self) -> None:
        for code in ("en", "pt", "es", "zh", "ja", "ko", "id", "th", "vi", "fr", "de", "it", "ar", "hi", "ru", "tr", "ms"):
            self.assertIn(code, CREATOR_LANGUAGE_CODES)

    def test_normalizes_aliases_to_iso_codes(self) -> None:
        cases = {
            "英语": "en",
            "English": "en",
            "en": "en",
            "EN-US": "en",
            "葡语": "pt",
            "葡萄牙语": "pt",
            "Portuguese": "pt",
            "português": "pt",
            "pt-BR": "pt",
            "中文": "zh",
            "汉语": "zh",
            "Chinese": "zh",
            "日语": "ja",
            "Español": "es",
        }
        for raw, expected in cases.items():
            self.assertEqual(expected, normalize_creator_language(raw), raw)

    def test_unknown_or_empty_values_are_blank(self) -> None:
        self.assertIsNone(normalize_creator_language(""))
        self.assertIsNone(normalize_creator_language("unknown"))
        self.assertIsNone(normalize_creator_language("Klingon"))

    def test_labels_are_consistent_in_chinese_and_english(self) -> None:
        self.assertEqual("英文（en）", creator_language_label("English", "zh"))
        self.assertEqual("English (en)", creator_language_label("英语", "en"))
        self.assertEqual("葡萄牙语（pt）", creator_language_label("葡萄牙语", "zh"))
        self.assertEqual("Portuguese (pt-BR)", creator_language_label("pt-BR", "en"))
        self.assertEqual("中文（zh-CN）", creator_language_label("zh-CN", "zh"))
        self.assertEqual("pt-BR", preserved_language_tag("pt-BR"))
        self.assertEqual("zh-CN", preserved_language_tag("zh-CN"))
        values = [item["value"] for item in creator_language_options("zh")]
        self.assertEqual(list(CREATOR_LANGUAGE_CODES), values)

    def test_official_declaration_beats_viewer_html_lang(self) -> None:
        html = '<html lang="en"><script>{"inLanguage":"pt-BR"}</script></html>'
        self.assertEqual("pt", extract_official_language(html))
        self.assertIsNone(extract_official_language('<html lang="pt-BR"><meta property="og:locale" content="pt_BR">'))

    def test_detects_only_when_one_language_dominates(self) -> None:
        self.assertEqual(
            "en",
            detect_creator_language("This is a business contact and collaboration page for your brand and you."),
        )
        self.assertEqual(
            "pt",
            detect_creator_language("Entre em contato para parceria e colaboração no meu negócio, você pode falar comigo aqui."),
        )
        self.assertEqual("zh", detect_creator_language("你好，这是我的频道简介，欢迎合作咨询。"))
        self.assertIsNone(detect_creator_language("ok"))
        self.assertIsNone(detect_creator_language("the and"))

    def test_profile_page_uses_official_language_first(self) -> None:
        html = '{"channelLanguage":"ja"}'
        self.assertEqual("ja", detect_from_profile_page(html, "This is a business contact and collaboration page for your brand and you."))
        self.assertEqual(
            "pt",
            detect_from_profile_page("<html></html>", "Entre em contato para parceria e colaboração no meu negócio, você pode falar comigo aqui."),
        )


if __name__ == "__main__":
    unittest.main()
