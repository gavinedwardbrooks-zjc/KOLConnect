from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
if str(APP) not in sys.path:
    sys.path.insert(0, str(APP))

from storage.account_analysis_store import decode_analysis_json
from storage.schema import CURRENT_SCHEMA_VERSION, apply_schema_migrations, schema_version
from storage.sqlite_creator_repository import SQLiteCreatorRepository
from storage.sqlite_workbook_store import SQLiteWorkbookStore
from test_support.runtime_sandbox import test_runtime_sandbox

YT_UID = "youtube|https://www.youtube.com/@creator"
TT_UID = "tiktok|https://www.tiktok.com/@creator"


def analysis_payload(task: str, account_uid: str, platform: str, videos: list[dict], **metrics) -> dict:
    return {
        "schema_version": "1.0",
        "analysis_id": f"analysis_{task}",
        "task_id": task,
        "account_uid": account_uid,
        "imported_at": "2026-12-01T00:00:00Z",
        "source": "chrome_extension",
        "creator": {"creator_name": "Creator", "platform": platform, "profile_url": account_uid.split("|", 1)[1]},
        "video_analysis": metrics,
        "videos": videos,
    }


class PerAccountContentAnalysisTests(unittest.TestCase):
    def setUp(self):
        self.sandbox = test_runtime_sandbox("per_account_content_analysis")
        runtime = self.sandbox.__enter__()
        self.db = runtime.root / "per_account.db"
        self.store = SQLiteWorkbookStore.initialize_empty(self.db)
        self.repo = SQLiteCreatorRepository(self.store)

    def tearDown(self):
        self.sandbox.__exit__(None, None, None)

    def _seed_creator(self, *, accounts=(("YouTube", YT_UID), ("TikTok", TT_UID))):
        with self.store.factory.write_transaction() as connection:
            connection.execute(
                "INSERT INTO creators(creator_id,name,platform,profile_url) VALUES ('creator_1','Creator','YouTube',?)",
                (YT_UID.split("|", 1)[1],),
            )
            for platform, uid in accounts:
                connection.execute(
                    "INSERT INTO creator_accounts(account_uid,account_id,creator_id,platform,profile_url,created_at) "
                    "VALUES (?,?,?,?,?,?)",
                    (uid, f"account_{platform.lower()}", "creator_1", platform, uid.split("|", 1)[1], "2026-01-01"),
                )

    def _rows(self):
        with self.store.factory.read_connection() as connection:
            return {
                row[0]: json.loads(row[1])
                for row in connection.execute("SELECT account_uid, analysis_json FROM account_analysis_data")
            }

    def test_schema_is_version_13_with_account_analysis_table(self):
        with self.store.factory.read_connection() as connection:
            self.assertEqual(13, CURRENT_SCHEMA_VERSION)
            self.assertEqual(13, schema_version(connection))
            self.assertIsNotNone(connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='account_analysis_data'"
            ).fetchone())

    def test_importing_one_account_does_not_overwrite_another_accounts_analysis(self):
        self._seed_creator()
        youtube = analysis_payload(
            "task_20261201T000000Z_aaaaaaaa", YT_UID, "YouTube",
            [{"video_url": "https://www.youtube.com/shorts/a", "views": 100},
             {"video_url": "https://www.youtube.com/shorts/b", "views": 300}],
            valid_views_count=2,
        )
        self.repo._store_account_analysis("creator_1", YT_UID, youtube)
        tiktok = analysis_payload(
            "task_20261202T000000Z_bbbbbbbb", TT_UID, "TikTok",
            [{"video_url": "https://www.tiktok.com/@creator/video/1", "views": 5}],
            valid_views_count=1,
        )
        self.repo._store_account_analysis("creator_1", TT_UID, tiktok)
        rows = self._rows()
        self.assertEqual({YT_UID, TT_UID}, set(rows))
        self.assertEqual(2, len(rows[YT_UID]["videos"]))
        self.assertEqual(1, len(rows[TT_UID]["videos"]))

        # Refresh YouTube only.
        refreshed = analysis_payload(
            "task_20261203T000000Z_cccccccc", YT_UID, "YouTube",
            [{"video_url": "https://www.youtube.com/shorts/c", "views": 900}],
            valid_views_count=1,
        )
        self.repo._store_account_analysis("creator_1", YT_UID, refreshed)
        rows = self._rows()
        self.assertEqual(["https://www.youtube.com/shorts/c"], [v["video_url"] for v in rows[YT_UID]["videos"]])
        self.assertEqual(["https://www.tiktok.com/@creator/video/1"], [v["video_url"] for v in rows[TT_UID]["videos"]])

    def test_profile_only_refresh_does_not_erase_account_content(self):
        self._seed_creator()
        self.repo._store_account_analysis("creator_1", YT_UID, analysis_payload(
            "task_20261201T000000Z_aaaaaaaa", YT_UID, "YouTube",
            [{"video_url": "https://www.youtube.com/shorts/a", "views": 100}],
        ))
        self.repo._store_account_analysis("creator_1", YT_UID, analysis_payload(
            "task_20261202T000000Z_bbbbbbbb", YT_UID, "YouTube", [],
        ))
        self.assertEqual(1, len(self._rows()[YT_UID]["videos"]))

    def test_account_of_another_creator_is_not_written(self):
        self._seed_creator()
        with self.store.factory.write_transaction() as connection:
            connection.execute("INSERT INTO creators(creator_id,name) VALUES ('creator_2','Other')")
        self.repo._store_account_analysis("creator_2", YT_UID, analysis_payload(
            "task_20261201T000000Z_aaaaaaaa", YT_UID, "YouTube", [{"video_url": "x", "views": 1}],
        ))
        self.assertEqual({}, self._rows())

    def test_detail_scopes_analysis_to_each_account(self):
        self._seed_creator()
        self.repo._store_account_analysis("creator_1", YT_UID, analysis_payload(
            "task_20261201T000000Z_aaaaaaaa", YT_UID, "YouTube",
            [{"video_url": "https://www.youtube.com/shorts/a", "views": 100}],
        ))
        detail = self.repo.getCreatorDetail("creator_1")
        self.assertIn(YT_UID, detail["account_analyses"])
        self.assertNotIn(TT_UID, detail["account_analyses"])

    def _downgrade_to_v12(self, legacy_json: str, legacy_uid: str | None):
        with self.store.factory.write_transaction() as connection:
            connection.execute("DROP TABLE account_analysis_data")
            connection.execute("UPDATE storage_metadata SET value='12' WHERE key='schema_version'")
            connection.execute(
                "INSERT INTO analysis_data(creator_id,task_id,account_uid,analysis_json,source) VALUES (?,?,?,?,?)",
                ("creator_1", "task_legacy", legacy_uid, legacy_json, "chrome_extension"),
            )

    def test_migration_attaches_legacy_row_to_recorded_account_and_recovers_truncation(self):
        self._seed_creator()
        full = analysis_payload(
            "task_20261201T000000Z_aaaaaaaa", YT_UID, "YouTube",
            [{"video_url": f"https://www.youtube.com/shorts/{i}", "views": 100 * (i + 1)} for i in range(30)],
            valid_views_count=30,
            summary_validation={"maximum_views": 3000, "minimum_views": 100},
        )
        text = json.dumps(full, ensure_ascii=False)
        cut = text.index('"videos"') + 400
        truncated = text[:cut]
        with self.assertRaises(json.JSONDecodeError):
            json.loads(truncated)
        with self.store.factory.write_transaction() as connection:
            connection.execute(
                "INSERT INTO creator_snapshots(snapshot_id,creator_id,platform,account_uid,captured_at) "
                "VALUES ('snapshot_yt','creator_1','YouTube',?,'2026-12-01T00:00:00Z')",
                (YT_UID,),
            )
            for i in range(30):
                connection.execute(
                    "INSERT INTO video_snapshots(video_snapshot_id,snapshot_id,creator_id,video_url,views) "
                    "VALUES (?,?,?,?,?)",
                    (f"snapshot_yt:{i}", "snapshot_yt", "creator_1", f"https://www.youtube.com/shorts/{i}", 100 * (i + 1)),
                )
        self._downgrade_to_v12(truncated, YT_UID)
        with self.store.factory.read_connection() as connection:
            self.assertEqual(13, apply_schema_migrations(connection))
        rows = self._rows()
        self.assertEqual({YT_UID}, set(rows))
        recovered = rows[YT_UID]
        self.assertEqual(30, recovered["video_analysis"]["valid_views_count"])
        self.assertEqual(30, len(recovered["videos"]))
        detail = self.repo.getCreatorDetail("creator_1")
        self.assertIn(YT_UID, detail["account_analyses"])
        self.assertNotIn(TT_UID, detail["account_analyses"])

    def test_migration_does_not_invent_account_for_unassigned_legacy_row(self):
        self._seed_creator()
        self._downgrade_to_v12(json.dumps({"videos": [{"video_url": "u", "views": 1}]}), None)
        with self.store.factory.read_connection() as connection:
            apply_schema_migrations(connection)
        self.assertEqual({}, self._rows())
        detail = self.repo.getCreatorDetail("creator_1")
        # Multi-account creator with an unassigned legacy analysis: no account
        # receives it.
        self.assertEqual({}, detail["account_analyses"])

    def test_single_account_creator_keeps_legacy_analysis(self):
        self._seed_creator(accounts=(("YouTube", YT_UID),))
        self._downgrade_to_v12(json.dumps({"videos": [{"video_url": "u", "views": 1}]}), None)
        with self.store.factory.read_connection() as connection:
            apply_schema_migrations(connection)
        detail = self.repo.getCreatorDetail("creator_1")
        self.assertIn(YT_UID, detail["account_analyses"])
        self.assertEqual(1, len(detail["account_analyses"][YT_UID]["videos"]))

    def test_truncated_decoder_recovers_complete_members(self):
        text = '{"a": {"x": 1}, "videos": [{"v": 1}, {"v": 2}, {"v":'
        data, truncated = decode_analysis_json(text)
        self.assertTrue(truncated)
        self.assertEqual({"x": 1}, data["a"])
        self.assertEqual([{"v": 1}, {"v": 2}], data["videos"])
        data, truncated = decode_analysis_json('{"a": 1}')
        self.assertFalse(truncated)
        self.assertEqual({"a": 1}, data)


if __name__ == "__main__":
    unittest.main()


class PerAccountAnalysisLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.sandbox = test_runtime_sandbox("per_account_analysis_lifecycle")
        runtime = self.sandbox.__enter__()
        self.store = SQLiteWorkbookStore.initialize_empty(runtime.root / "lifecycle.db")
        self.repo = SQLiteCreatorRepository(self.store)
        with self.store.factory.write_transaction() as connection:
            connection.execute("INSERT INTO creators(creator_id,name) VALUES ('creator_1','One')")
            connection.execute("INSERT INTO creators(creator_id,name) VALUES ('creator_2','Two')")
            connection.execute(
                "INSERT INTO creator_accounts(account_uid,account_id,creator_id,platform) VALUES (?,?,'creator_1','YouTube')",
                (YT_UID, "account_youtube"),
            )
            connection.execute(
                "INSERT INTO creator_accounts(account_uid,account_id,creator_id,platform) VALUES (?,?,'creator_2','TikTok')",
                (TT_UID, "account_tiktok"),
            )
        self.repo._store_account_analysis("creator_2", TT_UID, analysis_payload(
            "task_20261201T000000Z_aaaaaaaa", TT_UID, "TikTok", [{"video_url": "t", "views": 3}],
        ))

    def tearDown(self):
        self.sandbox.__exit__(None, None, None)

    def test_reparenting_account_moves_its_analysis_owner(self):
        with self.store.factory.write_transaction() as connection:
            connection.execute("UPDATE creator_accounts SET creator_id='creator_1' WHERE account_uid=?", (TT_UID,))
            connection.execute("DELETE FROM creators WHERE creator_id='creator_2'")
            owner = connection.execute(
                "SELECT creator_id FROM account_analysis_data WHERE account_uid=?", (TT_UID,)
            ).fetchone()[0]
        self.assertEqual("creator_1", owner)
        detail = self.repo.getCreatorDetail("creator_1")
        self.assertIn(TT_UID, detail["account_analyses"])

    def test_removing_account_cascades_its_analysis(self):
        with self.store.factory.write_transaction() as connection:
            connection.execute("DELETE FROM creator_accounts WHERE account_uid=?", (TT_UID,))
            count = connection.execute("SELECT COUNT(*) FROM account_analysis_data").fetchone()[0]
        self.assertEqual(0, count)

    def test_workbook_save_does_not_drop_per_account_analysis(self):
        workbook = self.store.open()
        self.store.save(workbook)
        with self.store.factory.read_connection() as connection:
            count = connection.execute("SELECT COUNT(*) FROM account_analysis_data").fetchone()[0]
        self.assertEqual(1, count)


class SaveCreatorPerAccountTests(unittest.TestCase):
    def setUp(self):
        self.sandbox = test_runtime_sandbox("save_creator_per_account")
        runtime = self.sandbox.__enter__()
        self.store = SQLiteWorkbookStore.initialize_empty(runtime.root / "save.db")
        self.repo = SQLiteCreatorRepository(self.store)

    def tearDown(self):
        self.sandbox.__exit__(None, None, None)

    def test_extension_imports_for_two_accounts_keep_separate_analyses(self):
        youtube = analysis_payload(
            "task_20261201T000000Z_aaaaaaaa", YT_UID, "YouTube",
            [{"video_url": "https://www.youtube.com/shorts/a", "views": 100}],
            valid_views_count=1,
        )
        first = self.repo.saveCreator(youtube, extension_action="ADD")
        creator_id = first["creator_id"]
        with self.store.factory.write_transaction() as connection:
            connection.execute(
                "INSERT INTO creator_accounts(account_uid,account_id,creator_id,platform,profile_url) "
                "VALUES (?, 'account_tiktok', ?, 'TikTok', ?)",
                (TT_UID, creator_id, TT_UID.split("|", 1)[1]),
            )
        tiktok = analysis_payload(
            "task_20261202T000000Z_bbbbbbbb", TT_UID, "TikTok",
            [{"video_url": "https://www.tiktok.com/@creator/video/1", "views": 9}],
            valid_views_count=1,
        )
        second = self.repo.saveCreator(tiktok, extension_action="UPDATE")
        self.assertEqual(creator_id, second["creator_id"])
        detail = self.repo.getCreatorDetail(creator_id)
        analyses = detail["account_analyses"]
        self.assertEqual(
            ["https://www.youtube.com/shorts/a"],
            [v["video_url"] for v in analyses[YT_UID]["videos"]],
        )
        self.assertEqual(
            ["https://www.tiktok.com/@creator/video/1"],
            [v["video_url"] for v in analyses[TT_UID]["videos"]],
        )
