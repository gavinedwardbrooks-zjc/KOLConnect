from __future__ import annotations

from pathlib import Path
import sys
import unittest


ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

import scraper  # noqa: E402
from app.domain.creator_language import normalize_creator_language  # noqa: E402


INSTAGRAM_PAGE = '{"username":"alice","biography":"Coffee, travel and weekend markets.","edge_followed_by":{"count":12300}}'
TIKTOK_PAGE = '{"signature":"contato para parceria e colaboracao no meu negocio, voce pode falar comigo aqui sobre colab","followerCount":540000}'
YOUTUBE_ABOUT = '{"description":{"simpleText":"Weekly cooking videos and recipes."},"hiddenSubscriberCount":false,"subscriberCountText":{"simpleText":"1.2M subscribers"}}'


class Batch18DiscoverLanguageTests(unittest.TestCase):
    def test_request_delay_is_shortened_but_still_a_range(self) -> None:
        self.assertEqual((8, 15), scraper.REQUEST_DELAY)
        self.assertLess(scraper.REQUEST_DELAY[0], scraper.REQUEST_DELAY[1])

    def test_extracts_followers_and_bio_and_leaves_zero_empty(self) -> None:
        self.assertEqual(
            "Coffee, travel and weekend markets.",
            scraper.extract_profile_bio(
                "Instagram", INSTAGRAM_PAGE,
                target_url="https://www.instagram.com/alice/",
            ),
        )
        self.assertEqual(
            "12.3K",
            scraper.extract_profile_followers(
                "Instagram", INSTAGRAM_PAGE,
                target_url="https://www.instagram.com/alice/",
            ),
        )
        self.assertEqual(
            "",
            scraper.extract_profile_followers(
                "Instagram",
                '{"username":"alice","edge_followed_by":{"count":0}}',
                target_url="https://www.instagram.com/alice/",
            ),
        )
        self.assertIn("colab", scraper.extract_profile_bio("TikTok", TIKTOK_PAGE))
        self.assertEqual("540K", scraper.extract_profile_followers("TikTok", TIKTOK_PAGE))
        self.assertEqual("Weekly cooking videos and recipes.", scraper.extract_profile_bio("YouTube", YOUTUBE_ABOUT))
        self.assertEqual("1.2M", scraper.extract_profile_followers("YouTube", YOUTUBE_ABOUT))
        self.assertEqual(
            "",
            scraper.extract_profile_followers(
                "Instagram",
                '{"username":"bob","edge_followed_by":{"count":0}}',
                target_url="https://www.instagram.com/bob/",
            ),
        )
        self.assertEqual("", scraper.extract_profile_followers("TikTok", '{"followerCount":0}'))
        self.assertEqual("", scraper.extract_profile_followers("YouTube", '{"hiddenSubscriberCount":true,"subscriberCount":"0"}'))
        self.assertEqual("", scraper.extract_profile_bio("Instagram", "<html></html>"))

    def test_language_detection_does_not_use_four_table_default(self) -> None:
        official = '{"signature":"short","defaultLanguage":"pt","followerCount":1000}'
        result = {"name": "Ada"}
        scraper._with_profile_insights(result, "TikTok", official)
        self.assertEqual("pt", result.get("language"))
        self.assertNotEqual(scraper.FOUR_TABLE_DEFAULT_LANGUAGE, result.get("language"))
        self.assertEqual("葡萄牙语", scraper.FOUR_TABLE_DEFAULT_LANGUAGE)
        empty = {"name": "Ada"}
        scraper._with_profile_insights(empty, "Instagram", "<html lang='pt-BR'></html>")
        self.assertNotIn("language", empty)
        declared = {}
        scraper._with_profile_insights(declared, "YouTube", '{"defaultLanguage":"en"}', ["Short bio text"])
        self.assertEqual("en", declared.get("language"))

    def test_merge_keeps_manual_followers_bio_and_language(self) -> None:
        existing = {
            "name": "Ada",
            "follower_count": "9.9K",
            "bio": "hand-written bio",
            "language": "葡萄牙语",
            "email_display": "",
            "whatsapp": "",
            "note": "",
            "data_status": "待检查",
            "last_modified_at": "",
        }
        fresh = {
            "name": "Ada",
            "follower_count": "12.3K",
            "bio": "crawler bio",
            "language": "en",
            "email_display": "",
            "whatsapp": "x",
            "note": "y",
        }
        merged = scraper.merge_scrape_result_with_review(
            existing,
            fresh,
            manual_fields={scraper.FIELD_FOLLOWER_COUNT, scraper.FIELD_BIO, scraper.FIELD_LANGUAGE},
        )
        self.assertEqual("9.9K", merged["follower_count"])
        self.assertEqual("hand-written bio", merged["bio"])
        self.assertEqual("葡萄牙语", merged["language"])

    def test_normalize_helper_used_for_saved_values(self) -> None:
        self.assertEqual("pt", normalize_creator_language("葡萄牙语"))
        self.assertEqual("pt", normalize_creator_language("Portuguese"))


if __name__ == "__main__":
    unittest.main()
