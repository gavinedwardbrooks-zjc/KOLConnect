from __future__ import annotations

"""Versioned SQLite schema matching the current workbook business contract."""

from datetime import datetime, timezone

from storage.errors import SQLiteSchemaUnsupportedError


CURRENT_SCHEMA_VERSION = 13


SCHEMA_V1_SQL = r"""
CREATE TABLE storage_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE creators (
    creator_id TEXT PRIMARY KEY,
    name TEXT,
    platform TEXT,
    profile_url TEXT,
    country TEXT,
    language TEXT,
    content_category TEXT,
    followers INTEGER,
    insight_level TEXT,
    status TEXT,
    created_at TEXT,
    updated_at TEXT,
    email TEXT,
    whatsapp TEXT,
    cooperation_stage TEXT,
    recent_product TEXT,
    quote REAL,
    owner TEXT,
    last_contact_time TEXT,
    next_follow_up_time TEXT,
    note TEXT,
    agency_id TEXT,
    current_contact_id TEXT,
    source_contact_id TEXT,
    bio TEXT,
    archived_at TEXT
);

CREATE TABLE creator_tags (
    creator_id TEXT NOT NULL REFERENCES creators(creator_id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (creator_id, position),
    UNIQUE (creator_id, tag)
);

CREATE TABLE creator_accounts (
    account_uid TEXT PRIMARY KEY,
    account_id TEXT,
    creator_id TEXT NOT NULL REFERENCES creators(creator_id) ON DELETE RESTRICT,
    platform TEXT,
    username TEXT,
    profile_url TEXT,
    followers INTEGER,
    account_email TEXT,
    latest_post_date TEXT,
    last_scrape_time TEXT,
    data_source TEXT,
    scrape_status TEXT,
    platform_account_id TEXT,
    attribution_status TEXT,
    note TEXT,
    source_task_id TEXT,
    created_at TEXT,
    updated_at TEXT
);

CREATE TABLE videos (
    creator_id TEXT NOT NULL REFERENCES creators(creator_id) ON DELETE RESTRICT,
    video_url TEXT NOT NULL,
    views INTEGER,
    likes INTEGER,
    comments INTEGER,
    captured_at TEXT,
    PRIMARY KEY (creator_id, video_url)
);

CREATE TABLE insights (
    creator_id TEXT PRIMARY KEY REFERENCES creators(creator_id) ON DELETE RESTRICT,
    average_views REAL,
    median_views REAL,
    stability REAL,
    risks TEXT,
    recommendation TEXT
);

CREATE TABLE creator_snapshots (
    snapshot_id TEXT PRIMARY KEY,
    creator_id TEXT NOT NULL REFERENCES creators(creator_id) ON DELETE RESTRICT,
    platform TEXT,
    account_uid TEXT REFERENCES creator_accounts(account_uid) ON DELETE RESTRICT,
    followers INTEGER,
    average_views REAL,
    median_views REAL,
    video_count INTEGER,
    creator_score REAL,
    insight_level TEXT,
    captured_at TEXT,
    source TEXT
);

CREATE TABLE video_snapshots (
    video_snapshot_id TEXT PRIMARY KEY,
    snapshot_id TEXT NOT NULL REFERENCES creator_snapshots(snapshot_id) ON DELETE RESTRICT,
    creator_id TEXT NOT NULL REFERENCES creators(creator_id) ON DELETE RESTRICT,
    video_id TEXT,
    video_url TEXT,
    platform TEXT,
    views INTEGER,
    likes INTEGER,
    comments INTEGER,
    captured_at TEXT
);

CREATE TABLE cooperations (
    cooperation_id TEXT PRIMARY KEY,
    creator_id TEXT NOT NULL REFERENCES creators(creator_id) ON DELETE RESTRICT,
    campaign TEXT,
    platform TEXT,
    contact_date TEXT,
    price REAL,
    published_count INTEGER,
    total_views INTEGER,
    average_views REAL,
    roi REAL,
    result TEXT,
    note TEXT,
    created_at TEXT
);

CREATE TABLE agencies (
    agency_id TEXT PRIMARY KEY,
    name TEXT,
    country TEXT,
    website TEXT,
    public_email TEXT,
    whatsapp TEXT,
    cooperation_stage TEXT,
    tags TEXT,
    last_contact_time TEXT,
    next_follow_up_time TEXT,
    owner TEXT,
    note TEXT,
    resource_files TEXT,
    created_at TEXT,
    updated_at TEXT
);

CREATE TABLE agency_contacts (
    contact_id TEXT PRIMARY KEY,
    name TEXT,
    agency_id TEXT REFERENCES agencies(agency_id) ON DELETE RESTRICT,
    position TEXT,
    email TEXT,
    whatsapp TEXT,
    language TEXT,
    status TEXT,
    last_contact_time TEXT,
    next_follow_up_time TEXT,
    owner TEXT,
    note TEXT,
    external_record_id TEXT,
    source TEXT,
    created_at TEXT,
    updated_at TEXT
);

CREATE TABLE follow_up_logs (
    follow_up_id TEXT PRIMARY KEY,
    object_type TEXT,
    object_id TEXT,
    contact_method TEXT,
    content TEXT,
    stage_before TEXT,
    stage_after TEXT,
    contacted_at TEXT,
    next_follow_up_time TEXT,
    owner TEXT,
    created_at TEXT
);

CREATE TABLE products (
    product_id TEXT PRIMARY KEY,
    name TEXT,
    company_name TEXT,
    note TEXT,
    created_at TEXT,
    updated_at TEXT,
    archived_at TEXT
);

CREATE TABLE campaigns (
    campaign_id TEXT PRIMARY KEY,
    product_id TEXT REFERENCES products(product_id) ON DELETE RESTRICT,
    name TEXT,
    country TEXT,
    platform TEXT,
    start_date TEXT,
    end_date TEXT,
    owner TEXT,
    status TEXT,
    budget REAL,
    goal TEXT,
    note TEXT,
    created_at TEXT,
    updated_at TEXT,
    archived_at TEXT
);

CREATE TABLE campaign_platforms (
    campaign_id TEXT NOT NULL REFERENCES campaigns(campaign_id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    platform TEXT NOT NULL,
    PRIMARY KEY (campaign_id, position),
    UNIQUE (campaign_id, platform)
);

CREATE TABLE campaign_creators (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL REFERENCES campaigns(campaign_id) ON DELETE RESTRICT,
    creator_id TEXT NOT NULL REFERENCES creators(creator_id) ON DELETE RESTRICT,
    account_id TEXT,
    stage TEXT,
    owner TEXT,
    quote_currency TEXT,
    quote_unit_amount REAL,
    quote_quantity INTEGER,
    quote_unit TEXT,
    creator_quote REAL,
    cost REAL,
    cost_currency TEXT,
    publish_date TEXT,
    views INTEGER,
    likes INTEGER,
    comments INTEGER,
    roi REAL,
    performance_note TEXT,
    created_at TEXT,
    updated_at TEXT,
    archived_at TEXT
);

CREATE TABLE campaign_creator_accounts (
    campaign_creator_id TEXT NOT NULL REFERENCES campaign_creators(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    account_uid TEXT NOT NULL REFERENCES creator_accounts(account_uid) ON DELETE RESTRICT,
    PRIMARY KEY (campaign_creator_id, position),
    UNIQUE (campaign_creator_id, account_uid)
);

CREATE TABLE campaign_creator_planned_dates (
    campaign_creator_id TEXT NOT NULL REFERENCES campaign_creators(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    planned_date TEXT NOT NULL,
    PRIMARY KEY (campaign_creator_id, position),
    UNIQUE (campaign_creator_id, planned_date)
);

CREATE TABLE campaign_creator_publish_links (
    campaign_creator_id TEXT NOT NULL REFERENCES campaign_creators(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    publish_link TEXT NOT NULL,
    PRIMARY KEY (campaign_creator_id, position),
    UNIQUE (campaign_creator_id, publish_link)
);

CREATE TABLE analysis_data (
    creator_id TEXT PRIMARY KEY REFERENCES creators(creator_id) ON DELETE RESTRICT,
    task_id TEXT,
    account_uid TEXT REFERENCES creator_accounts(account_uid) ON DELETE RESTRICT,
    status_updated_at TEXT,
    analysis_json TEXT,
    source TEXT
);

CREATE INDEX idx_creators_archive_status ON creators(archived_at, status);
CREATE INDEX idx_creators_created_at ON creators(created_at);
CREATE INDEX idx_creator_accounts_creator ON creator_accounts(creator_id);
CREATE INDEX idx_creator_accounts_platform ON creator_accounts(platform);
CREATE INDEX idx_videos_creator_captured ON videos(creator_id, captured_at DESC);
CREATE INDEX idx_creator_snapshots_creator_time ON creator_snapshots(creator_id, captured_at DESC);
CREATE INDEX idx_creator_snapshots_account_time ON creator_snapshots(account_uid, captured_at DESC);
CREATE INDEX idx_video_snapshots_video_time ON video_snapshots(video_id, captured_at DESC);
CREATE INDEX idx_video_snapshots_creator_time ON video_snapshots(creator_id, captured_at DESC);
CREATE INDEX idx_campaigns_status_archive ON campaigns(status, archived_at);
CREATE INDEX idx_campaigns_created_at ON campaigns(created_at);
CREATE INDEX idx_campaign_creators_campaign ON campaign_creators(campaign_id);
CREATE INDEX idx_campaign_creators_creator ON campaign_creators(creator_id);
CREATE INDEX idx_campaign_creators_stage_archive ON campaign_creators(stage, archived_at);
CREATE INDEX idx_follow_up_object ON follow_up_logs(object_type, object_id, created_at DESC);
"""

SCHEMA_V2_COLUMNS = (
    ("quote_currency", "TEXT"),
    ("quote_unit_amount", "REAL"),
    ("quote_quantity", "INTEGER"),
    ("quote_unit", "TEXT"),
    ("cost_currency", "TEXT"),
)

SCHEMA_V3_PUBLICATION_COLUMNS = (
    ("publication_id", "TEXT"),
    ("actual_account_uid", "TEXT REFERENCES creator_accounts(account_uid) ON DELETE RESTRICT"),
    ("platform", "TEXT"),
    ("published_at", "TEXT"),
    ("observed_at", "TEXT"),
    ("video_id", "TEXT"),
    ("source", "TEXT"),
)


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _metadata_exists(connection) -> bool:
    row = connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='storage_metadata'"
    ).fetchone()
    return row is not None


def schema_version(connection) -> int:
    if not _metadata_exists(connection):
        return 0
    row = connection.execute(
        "SELECT value FROM storage_metadata WHERE key='schema_version'"
    ).fetchone()
    if row is None:
        return 0
    try:
        return int(row[0])
    except (TypeError, ValueError) as exc:
        raise SQLiteSchemaUnsupportedError("SQLite schema metadata is invalid.") from exc


def apply_schema_migrations(connection, *, migration_reference: str = "") -> int:
    current = schema_version(connection)
    if current > CURRENT_SCHEMA_VERSION:
        raise SQLiteSchemaUnsupportedError(
            "This data store was created by a newer KOLConnect version."
        )
    if current == CURRENT_SCHEMA_VERSION:
        return current
    if current == 0:
        created_at = utc_now()
        try:
            connection.executescript("BEGIN IMMEDIATE;\n" + SCHEMA_V1_SQL)
            connection.executemany(
                "INSERT INTO storage_metadata(key, value) VALUES (?, ?)",
                (
                    ("schema_version", "1"),
                    ("created_at", created_at),
                    ("migration_version", "excel-to-sqlite-v1"),
                    ("migration_reference", migration_reference),
                    ("application_compatibility", "pre-m8-c0-c3"),
                    ("business_revision", "0"),
                ),
            )
            connection.commit()
            current = 1
        except Exception:
            connection.rollback()
            raise
    if current == 1:
        try:
            connection.execute("BEGIN IMMEDIATE")
            existing = {
                str(row[1]) for row in connection.execute("PRAGMA table_info(campaign_creators)")
            }
            for column, data_type in SCHEMA_V2_COLUMNS:
                if column not in existing:
                    connection.execute(
                        f"ALTER TABLE campaign_creators ADD COLUMN {column} {data_type}"
                    )
            connection.execute(
                "UPDATE storage_metadata SET value=? WHERE key='schema_version'", ("2",)
            )
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key, value) VALUES (?, ?)",
                ("application_compatibility", "pre-m8-item-7-multicurrency"),
            )
            connection.commit()
            current = 2
        except Exception:
            connection.rollback()
            raise
    if current == 2:
        try:
            connection.execute("BEGIN IMMEDIATE")
            existing = {
                str(row[1])
                for row in connection.execute("PRAGMA table_info(campaign_creator_publish_links)")
            }
            for column, data_type in SCHEMA_V3_PUBLICATION_COLUMNS:
                if column not in existing:
                    connection.execute(
                        f"ALTER TABLE campaign_creator_publish_links ADD COLUMN {column} {data_type}"
                    )
            rows = connection.execute(
                "SELECT campaign_creator_id, position, publish_link FROM campaign_creator_publish_links"
            ).fetchall()
            import hashlib
            for campaign_creator_id, position, publish_link in rows:
                identity = hashlib.sha256(
                    f"{campaign_creator_id}|{publish_link}".encode("utf-8")
                ).hexdigest()[:24]
                connection.execute(
                    "UPDATE campaign_creator_publish_links SET publication_id=?, source='legacy' "
                    "WHERE campaign_creator_id=? AND position=?",
                    (f"publication_legacy_{identity}", campaign_creator_id, position),
                )
            connection.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_campaign_publication_identity "
                "ON campaign_creator_publish_links(publication_id)"
            )
            connection.execute(
                "UPDATE storage_metadata SET value=? WHERE key='schema_version'", ("3",)
            )
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key, value) VALUES (?, ?)",
                ("application_compatibility", "pre-m8-item-12-publications"),
            )
            connection.commit()
            current = 3
        except Exception:
            connection.rollback()
            raise
    if current == 3:
        try:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                "CREATE TABLE IF NOT EXISTS publication_performance_observations ("
                "observation_id TEXT PRIMARY KEY, publication_id TEXT NOT NULL, "
                "refresh_operation_id TEXT NOT NULL, observed_at TEXT NOT NULL, "
                "views INTEGER, likes INTEGER, comments INTEGER, shares INTEGER, "
                "engagement_rate REAL, source TEXT NOT NULL, confidence TEXT NOT NULL, "
                "UNIQUE (publication_id, refresh_operation_id))"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_publication_observations_latest "
                "ON publication_performance_observations("
                "publication_id, observed_at DESC, observation_id DESC)"
            )
            connection.execute(
                "UPDATE storage_metadata SET value=? WHERE key='schema_version'", ("4",)
            )
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key, value) VALUES (?, ?)",
                ("application_compatibility", "m8-4-publication-observations"),
            )
            connection.commit()
            current = 4
        except Exception:
            connection.rollback()
            raise
    if current == 4:
        try:
            connection.execute("BEGIN IMMEDIATE")
            existing = {
                str(row[1]) for row in connection.execute("PRAGMA table_info(campaign_creators)")
            }
            for column, data_type in (
                ("next_action", "TEXT"),
                ("due_date", "TEXT"),
                ("waiting_on", "TEXT"),
                ("last_progress_at", "TEXT"),
                ("need_my_decision", "INTEGER"),
            ):
                if column not in existing:
                    connection.execute(
                        f"ALTER TABLE campaign_creators ADD COLUMN {column} {data_type}"
                    )
            connection.execute(
                "CREATE TABLE IF NOT EXISTS campaign_briefs ("
                "campaign_id TEXT PRIMARY KEY REFERENCES campaigns(campaign_id) ON DELETE CASCADE, "
                "title TEXT, core_selling_points TEXT, must_include TEXT, must_avoid TEXT, "
                "brand_requirements TEXT, content_requirements TEXT, publishing_requirements TEXT, "
                "reference_notes TEXT, platform_guidance TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"
            )
            connection.execute(
                "CREATE TABLE IF NOT EXISTS content_submissions ("
                "submission_id TEXT PRIMARY KEY, campaign_creator_id TEXT NOT NULL "
                "REFERENCES campaign_creators(id) ON DELETE CASCADE, account_uid TEXT "
                "REFERENCES creator_accounts(account_uid) ON DELETE SET NULL, content_type TEXT NOT NULL, "
                "content_reference TEXT, submitted_at TEXT, submitted_by TEXT, source TEXT, "
                "review_status TEXT NOT NULL DEFAULT 'pending', review_note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"
            )
            connection.execute(
                "CREATE TABLE IF NOT EXISTS content_submission_ai_findings ("
                "finding_id TEXT PRIMARY KEY, submission_id TEXT NOT NULL "
                "REFERENCES content_submissions(submission_id) ON DELETE CASCADE, location TEXT, "
                "finding_type TEXT, brief_requirement TEXT, risk_level TEXT, description TEXT, "
                "suggestion TEXT, needs_human_confirmation INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_campaign_creators_execution_due "
                "ON campaign_creators(due_date, last_progress_at)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_content_submissions_relation "
                "ON content_submissions(campaign_creator_id, created_at DESC)"
            )
            connection.execute(
                "UPDATE storage_metadata SET value=? WHERE key='schema_version'", ("5",)
            )
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key, value) VALUES (?, ?)",
                ("application_compatibility", "m8-campaign-execution"),
            )
            connection.commit()
            current = 5
        except Exception:
            connection.rollback()
            raise
    if current == 5:
        try:
            connection.execute("BEGIN IMMEDIATE")
            for statement in (
                "CREATE TABLE mail_accounts (mail_account_id TEXT PRIMARY KEY, identity_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL)",
                "CREATE TABLE mailbox_sync_states (mailbox_id TEXT PRIMARY KEY, mail_account_id TEXT NOT NULL REFERENCES mail_accounts(mail_account_id), folder_name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('inbox','sent')), uidvalidity TEXT, high_water_uid INTEGER, first_sync_completed_at TEXT, history_coverage TEXT NOT NULL DEFAULT 'unknown' CHECK(history_coverage IN ('unknown','bounded','partial')), last_sync_at TEXT, UNIQUE(mail_account_id,folder_name))",
                "CREATE TABLE mail_messages (mail_message_id TEXT PRIMARY KEY, mail_account_id TEXT NOT NULL REFERENCES mail_accounts(mail_account_id), direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound','unknown')), rfc_message_id TEXT, in_reply_to TEXT, reference_ids TEXT, subject TEXT, message_at TEXT, observed_at TEXT NOT NULL, correspondent_email TEXT, match_status TEXT NOT NULL, matched_creator_id TEXT, matched_account_uid TEXT)",
                "CREATE TABLE mail_message_observations (observation_id TEXT PRIMARY KEY, mail_message_id TEXT NOT NULL REFERENCES mail_messages(mail_message_id), mailbox_id TEXT NOT NULL REFERENCES mailbox_sync_states(mailbox_id), uidvalidity TEXT NOT NULL, imap_uid TEXT NOT NULL, observed_at TEXT NOT NULL, UNIQUE(mailbox_id,uidvalidity,imap_uid))",
                "CREATE TABLE mail_message_addresses (mail_message_id TEXT NOT NULL REFERENCES mail_messages(mail_message_id), role TEXT NOT NULL CHECK(role IN ('from','to','cc')), position INTEGER NOT NULL, original_address TEXT NOT NULL, normalized_address TEXT NOT NULL, match_status TEXT NOT NULL, matched_creator_id TEXT, matched_account_uid TEXT, PRIMARY KEY(mail_message_id,role,position))",
                "CREATE TABLE mail_follow_up_preferences (creator_id TEXT NOT NULL, correspondent_email_normalized TEXT NOT NULL, snooze_until TEXT, stopped_at TEXT, export_queue_added_at TEXT, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(creator_id,correspondent_email_normalized))",
                "CREATE INDEX idx_mail_messages_account_time ON mail_messages(mail_account_id,message_at DESC)",
                "CREATE INDEX idx_mail_messages_rfc_id ON mail_messages(mail_account_id,rfc_message_id)",
                "CREATE INDEX idx_mail_addresses_email ON mail_message_addresses(normalized_address)",
                "CREATE INDEX idx_mail_addresses_creator ON mail_message_addresses(matched_creator_id,match_status)",
            ):
                connection.execute(statement)
            connection.execute("UPDATE storage_metadata SET value='6' WHERE key='schema_version'")
            connection.commit()
            current = 6
        except Exception:
            connection.rollback()
            raise
    if current == 6:
        try:
            connection.execute("BEGIN IMMEDIATE")
            for statement in (
                "CREATE TABLE mail_drafts ("
                "draft_id TEXT PRIMARY KEY, context_type TEXT NOT NULL "
                "CHECK(context_type IN ('initial','reply')), reply_mail_message_id TEXT "
                "REFERENCES mail_messages(mail_message_id) ON DELETE SET NULL, "
                "mail_account_id TEXT NOT NULL REFERENCES mail_accounts(mail_account_id), "
                "from_address TEXT NOT NULL, to_addresses TEXT NOT NULL, cc_addresses TEXT NOT NULL, "
                "reply_to_address TEXT, subject TEXT NOT NULL, body_text TEXT NOT NULL, "
                "in_reply_to TEXT, reference_ids TEXT NOT NULL, version INTEGER NOT NULL, "
                "created_at TEXT NOT NULL, updated_at TEXT NOT NULL, content_deleted_at TEXT)",
                "CREATE TABLE mail_send_previews ("
                "preview_id TEXT PRIMARY KEY, draft_id TEXT NOT NULL REFERENCES mail_drafts(draft_id) ON DELETE CASCADE, "
                "draft_version INTEGER NOT NULL, mail_account_id TEXT NOT NULL REFERENCES mail_accounts(mail_account_id), "
                "from_address TEXT NOT NULL, to_addresses TEXT NOT NULL, cc_addresses TEXT NOT NULL, "
                "reply_to_address TEXT, subject TEXT NOT NULL, body_text TEXT NOT NULL, "
                "in_reply_to TEXT, reference_ids TEXT NOT NULL, content_hash TEXT NOT NULL, "
                "expires_at TEXT NOT NULL, invalidated_at TEXT, created_at TEXT NOT NULL, content_deleted_at TEXT, "
                "UNIQUE(draft_id,draft_version,content_hash))",
                "CREATE TABLE mail_send_authorizations ("
                "authorization_id TEXT PRIMARY KEY, preview_id TEXT NOT NULL "
                "REFERENCES mail_send_previews(preview_id) ON DELETE CASCADE, "
                "token_hash TEXT NOT NULL UNIQUE, session_hash TEXT NOT NULL, "
                "authorization_source TEXT NOT NULL CHECK(authorization_source IN "
                "('human_direct','human_approved_ai_proposal','future_scoped_ai_authorization')), "
                "mail_account_id TEXT NOT NULL REFERENCES mail_accounts(mail_account_id), "
                "draft_id TEXT NOT NULL REFERENCES mail_drafts(draft_id), draft_version INTEGER NOT NULL, "
                "preview_hash TEXT NOT NULL, envelope_hash TEXT NOT NULL, expires_at TEXT NOT NULL, "
                "consumed_at TEXT, created_at TEXT NOT NULL)",
                "CREATE TABLE mail_send_attempts ("
                "attempt_id TEXT PRIMARY KEY, preview_id TEXT NOT NULL REFERENCES mail_send_previews(preview_id), "
                "authorization_id TEXT NOT NULL REFERENCES mail_send_authorizations(authorization_id), "
                "idempotency_key TEXT NOT NULL UNIQUE, rfc_message_id TEXT NOT NULL UNIQUE, "
                "draft_id TEXT NOT NULL REFERENCES mail_drafts(draft_id), draft_version INTEGER NOT NULL, "
                "mail_account_id TEXT NOT NULL REFERENCES mail_accounts(mail_account_id), "
                "authorization_source TEXT NOT NULL, outcome TEXT NOT NULL "
                "CHECK(outcome IN ('started','accepted','failed','unknown')), smtp_stage TEXT NOT NULL, "
                "safe_error_code TEXT, started_at TEXT NOT NULL, completed_at TEXT, updated_at TEXT NOT NULL, "
                "reconciliation_status TEXT NOT NULL DEFAULT 'pending' "
                "CHECK(reconciliation_status IN ('pending','observed','reconciled','ambiguous','unmatched')), "
                "sent_observation_id TEXT REFERENCES mail_message_observations(observation_id))",
                "CREATE TABLE mail_send_recipient_results ("
                "attempt_id TEXT NOT NULL REFERENCES mail_send_attempts(attempt_id) ON DELETE CASCADE, "
                "position INTEGER NOT NULL, recipient_type TEXT NOT NULL CHECK(recipient_type IN ('to','cc')), "
                "recipient_address TEXT NOT NULL, outcome TEXT NOT NULL "
                "CHECK(outcome IN ('pending','accepted','rejected','unknown')), smtp_code INTEGER, "
                "safe_error_code TEXT, PRIMARY KEY(attempt_id,recipient_type,position))",
                "CREATE INDEX idx_mail_drafts_account_updated ON mail_drafts(mail_account_id,updated_at DESC)",
                "CREATE INDEX idx_mail_previews_draft ON mail_send_previews(draft_id,draft_version)",
                "CREATE INDEX idx_mail_attempts_draft ON mail_send_attempts(draft_id,started_at DESC)",
                "CREATE INDEX idx_mail_attempts_reconciliation ON mail_send_attempts(reconciliation_status,updated_at)",
            ):
                connection.execute(statement)
            connection.execute("UPDATE storage_metadata SET value='7' WHERE key='schema_version'")
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key,value) VALUES (?,?)",
                ("application_compatibility", "m9-2-native-smtp"),
            )
            connection.commit()
            current = 7
        except Exception:
            connection.rollback()
            raise
    if current == 7:
        try:
            connection.execute("BEGIN IMMEDIATE")
            for statement in (
                "CREATE TABLE mail_templates ("
                "template_id TEXT PRIMARY KEY, template_group_id TEXT NOT NULL, template_version INTEGER NOT NULL, "
                "template_source TEXT NOT NULL CHECK(template_source IN ('user')), "
                "draft_type TEXT NOT NULL CHECK(draft_type IN ('initial_outreach','reply','follow_up')), "
                "language TEXT NOT NULL, name TEXT NOT NULL, tone TEXT NOT NULL, "
                "subject_template TEXT NOT NULL, body_template TEXT NOT NULL, required_variables TEXT NOT NULL, "
                "active INTEGER NOT NULL CHECK(active IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, "
                "UNIQUE(template_group_id,language,template_version))",
                "CREATE TABLE mail_ai_draft_candidates ("
                "candidate_id TEXT PRIMARY KEY, draft_id TEXT NOT NULL REFERENCES mail_drafts(draft_id) ON DELETE CASCADE, "
                "base_draft_version INTEGER NOT NULL, operation TEXT NOT NULL "
                "CHECK(operation IN ('generate','rewrite','translate','localize','adjust_tone')), "
                "draft_type TEXT NOT NULL CHECK(draft_type IN ('initial_outreach','reply','follow_up')), "
                "target_language TEXT NOT NULL, subject TEXT NOT NULL, body_text TEXT NOT NULL, tone TEXT NOT NULL, "
                "limitations TEXT NOT NULL, missing_information TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, "
                "trace_id TEXT NOT NULL, input_fingerprint TEXT NOT NULL, "
                "status TEXT NOT NULL CHECK(status IN ('ready','needs_human_revision','adopted')), "
                "commercial_fact_status TEXT NOT NULL CHECK(commercial_fact_status IN ('pass','fail','not_applicable')), "
                "created_at TEXT NOT NULL, adopted_at TEXT, content_deleted_at TEXT)",
                "CREATE INDEX idx_mail_templates_active ON mail_templates(draft_type,language,active,template_group_id)",
                "CREATE INDEX idx_mail_candidates_draft ON mail_ai_draft_candidates(draft_id,created_at DESC)",
            ):
                connection.execute(statement)
            connection.execute("UPDATE storage_metadata SET value='8' WHERE key='schema_version'")
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key,value) VALUES (?,?)",
                ("application_compatibility", "m9-2-multilingual-mail-drafts"),
            )
            connection.commit()
            current = 8
        except Exception:
            connection.rollback()
            raise
    if current == 8:
        try:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                "CREATE TABLE IF NOT EXISTS publication_capture_attempts ("
                "request_id TEXT PRIMARY KEY, publication_id TEXT NOT NULL, "
                "campaign_creator_id TEXT NOT NULL, refresh_operation_id TEXT NOT NULL, "
                "platform TEXT NOT NULL, video_id TEXT NOT NULL, canonical_url TEXT NOT NULL, "
                "capability_hash TEXT NOT NULL UNIQUE, started_at TEXT NOT NULL, expires_at TEXT NOT NULL, "
                "completed_at TEXT, capture_status TEXT NOT NULL "
                "CHECK(capture_status IN ('pending','success','partial','insufficient','failed','expired')), "
                "collector_version TEXT, contract_version TEXT NOT NULL, safe_error_code TEXT, "
                "completeness TEXT NOT NULL CHECK(completeness IN ('none','partial','complete')), "
                "field_provenance TEXT NOT NULL, observation_id TEXT, submission_count INTEGER NOT NULL DEFAULT 0, "
                "UNIQUE(publication_id,refresh_operation_id), "
                "FOREIGN KEY(publication_id) REFERENCES campaign_creator_publish_links(publication_id) ON DELETE CASCADE)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_publication_capture_expiry "
                "ON publication_capture_attempts(capture_status,expires_at)"
            )
            connection.execute(
                "UPDATE storage_metadata SET value='9' WHERE key='schema_version'"
            )
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key,value) VALUES (?,?)",
                ("application_compatibility", "campaign-publication-capture-v1"),
            )
            connection.commit()
            current = 9
        except Exception:
            connection.rollback()
            raise
    if current == 9:
        try:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                "CREATE TABLE IF NOT EXISTS publication_capture_batch_runs ("
                "batch_run_id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(campaign_id) ON DELETE CASCADE, "
                "status TEXT NOT NULL CHECK(status IN ('pending_claim','running','paused','completed','cancelled','interrupted')), "
                "claim_token_hash TEXT NOT NULL UNIQUE, claim_consumed_at TEXT, executor_origin_hash TEXT, "
                "executor_token_hash TEXT, executor_expires_at TEXT, manifest_hash TEXT NOT NULL, "
                "created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, safe_error_code TEXT)"
            )
            connection.execute(
                "CREATE TABLE IF NOT EXISTS publication_capture_batch_items ("
                "item_id TEXT PRIMARY KEY, batch_run_id TEXT NOT NULL REFERENCES publication_capture_batch_runs(batch_run_id) ON DELETE CASCADE, "
                "publication_id TEXT NOT NULL REFERENCES campaign_creator_publish_links(publication_id) ON DELETE CASCADE, "
                "campaign_creator_id TEXT NOT NULL, position INTEGER NOT NULL, platform TEXT, video_id TEXT, canonical_url TEXT, "
                "status TEXT NOT NULL CHECK(status IN ('pending','opening','collecting','success','partial','insufficient','failed','skipped','cancelled','interrupted')), "
                "safe_error_code TEXT, request_id TEXT REFERENCES publication_capture_attempts(request_id) ON DELETE SET NULL, "
                "attempt_count INTEGER NOT NULL DEFAULT 0, lease_expires_at TEXT, opened_at TEXT, completed_at TEXT, "
                "duplicate_of_item_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, "
                "UNIQUE(batch_run_id,publication_id))"
            )
            connection.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_capture_active_campaign "
                "ON publication_capture_batch_runs(campaign_id) "
                "WHERE status IN ('pending_claim','running','paused','interrupted')"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_publication_capture_batch_queue "
                "ON publication_capture_batch_items(batch_run_id,status,position)"
            )
            connection.execute("UPDATE storage_metadata SET value='10' WHERE key='schema_version'")
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key,value) VALUES (?,?)",
                ("application_compatibility", "campaign-publication-batch-capture-v1"),
            )
            connection.commit()
            current = 10
        except Exception:
            connection.rollback()
            raise
    if current == 10:
        try:
            connection.execute("BEGIN IMMEDIATE")
            mail_template_columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(mail_templates)")}
            if "audience_type" not in mail_template_columns:
                connection.execute(
                    "ALTER TABLE mail_templates ADD COLUMN audience_type TEXT NOT NULL DEFAULT 'all' "
                    "CHECK(audience_type IN ('all','kol','koc'))"
                )
            connection.execute(
                "CREATE TABLE IF NOT EXISTS mail_extension_draft_requests ("
                "idempotency_key TEXT PRIMARY KEY, request_fingerprint TEXT NOT NULL, "
                "status TEXT NOT NULL CHECK(status IN ('pending','completed')), "
                "draft_id TEXT REFERENCES mail_drafts(draft_id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"
            )
            connection.execute("UPDATE storage_metadata SET value='11' WHERE key='schema_version'")
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key,value) VALUES (?,?)",
                ("application_compatibility", "extension-ui-v2-3-mail-drafts"),
            )
            connection.commit()
            current = 11
        except Exception:
            connection.rollback()
            raise
    if current == 11:
        try:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                "CREATE TABLE IF NOT EXISTS campaign_brief_blocks ("
                "block_id TEXT PRIMARY KEY, "
                "campaign_id TEXT NOT NULL REFERENCES campaigns(campaign_id) ON DELETE CASCADE, "
                "title TEXT, body TEXT, position INTEGER NOT NULL, "
                "created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_campaign_brief_blocks_campaign "
                "ON campaign_brief_blocks(campaign_id, position)"
            )
            connection.execute(
                "CREATE TABLE IF NOT EXISTS campaign_brief_attachments ("
                "attachment_id TEXT PRIMARY KEY, "
                "campaign_id TEXT NOT NULL REFERENCES campaigns(campaign_id) ON DELETE CASCADE, "
                "block_id TEXT REFERENCES campaign_brief_blocks(block_id) ON DELETE CASCADE, "
                "kind TEXT NOT NULL CHECK(kind IN ('file','image','link')), "
                "filename TEXT, mime_type TEXT, link_url TEXT, storage_key TEXT, "
                "created_at TEXT NOT NULL)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_campaign_brief_attachments_campaign "
                "ON campaign_brief_attachments(campaign_id, block_id)"
            )
            connection.execute(
                "CREATE TABLE IF NOT EXISTS content_submission_attachments ("
                "attachment_id TEXT PRIMARY KEY, "
                "submission_id TEXT NOT NULL REFERENCES content_submissions(submission_id) ON DELETE CASCADE, "
                "kind TEXT NOT NULL CHECK(kind IN ('file','image','link')), "
                "filename TEXT, mime_type TEXT, link_url TEXT, storage_key TEXT, "
                "created_at TEXT NOT NULL)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_content_submission_attachments_submission "
                "ON content_submission_attachments(submission_id)"
            )
            # Copy non-empty legacy brief fields into custom blocks. Leave original columns unchanged.
            now = utc_now()
            field_titles = (
                ("title", "Brief 标题"),
                ("core_selling_points", "核心卖点"),
                ("must_include", "必须包含"),
                ("must_avoid", "禁止表达"),
                ("brand_requirements", "品牌要求"),
                ("content_requirements", "内容要求"),
                ("publishing_requirements", "发布要求"),
                ("reference_notes", "参考 / 备注"),
            )
            briefs = connection.execute("SELECT * FROM campaign_briefs").fetchall()
            for brief in briefs:
                existing = connection.execute(
                    "SELECT 1 FROM campaign_brief_blocks WHERE campaign_id=?",
                    (brief["campaign_id"],),
                ).fetchone()
                if existing:
                    continue
                position = 0
                for field, title in field_titles:
                    raw = brief[field] if field in brief.keys() else ""
                    body = str(raw or "").strip()
                    if not body:
                        continue
                    position += 1
                    connection.execute(
                        "INSERT INTO campaign_brief_blocks(block_id,campaign_id,title,body,position,created_at,updated_at) "
                        "VALUES (?,?,?,?,?,?,?)",
                        (f"brief_block_m12_{brief['campaign_id']}_{field}", brief["campaign_id"], title, body, position, now, now),
                    )
                guidance_raw = brief["platform_guidance"] if "platform_guidance" in brief.keys() else ""
                guidance = str(guidance_raw or "").strip()
                if guidance:
                    is_link = guidance.startswith("http://") or guidance.startswith("https://")
                    if is_link:
                        connection.execute(
                            "INSERT INTO campaign_brief_attachments(attachment_id,campaign_id,block_id,kind,filename,mime_type,link_url,storage_key,created_at) "
                            "VALUES (?,?,?,?,?,?,?,?,?)",
                            (f"brief_att_m12_{brief['campaign_id']}_guidance", brief["campaign_id"], None, "link", None, None, guidance, None, now),
                        )
                    else:
                        position += 1
                        connection.execute(
                            "INSERT INTO campaign_brief_blocks(block_id,campaign_id,title,body,position,created_at,updated_at) "
                            "VALUES (?,?,?,?,?,?,?)",
                            (f"brief_block_m12_{brief['campaign_id']}_platform_guidance", brief["campaign_id"], "平台指引", guidance, position, now, now),
                        )
            connection.execute("UPDATE storage_metadata SET value='12' WHERE key='schema_version'")
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key,value) VALUES (?,?)",
                ("application_compatibility", "campaign-brief-blocks-attachments-v1"),
            )
            connection.commit()
            current = 12
        except Exception:
            connection.rollback()
            raise
    if current == 12:
        try:
            connection.execute("BEGIN IMMEDIATE")
            from storage.account_analysis_store import (
                ACCOUNT_ANALYSIS_INDEX_SQL,
                ACCOUNT_ANALYSIS_TABLE_SQL,
                ACCOUNT_ANALYSIS_TRIGGER_SQL,
                backfill_account_analysis_from_legacy,
                table_exists,
            )

            connection.execute(ACCOUNT_ANALYSIS_TABLE_SQL)
            connection.execute(ACCOUNT_ANALYSIS_INDEX_SQL)
            if table_exists(connection, "creator_accounts"):
                connection.execute(ACCOUNT_ANALYSIS_TRIGGER_SQL)
            # Attach each existing creator-level analysis to the account_uid it
            # already records.  Rows without a matching account stay creator-level.
            backfill_account_analysis_from_legacy(connection)
            connection.execute("UPDATE storage_metadata SET value='13' WHERE key='schema_version'")
            connection.execute(
                "INSERT OR REPLACE INTO storage_metadata(key,value) VALUES (?,?)",
                ("application_compatibility", "per-account-content-analysis-v1"),
            )
            connection.commit()
            current = 13
        except Exception:
            connection.rollback()
            raise
    return CURRENT_SCHEMA_VERSION


def validate_schema(connection) -> dict[str, object]:
    version = schema_version(connection)
    if version != CURRENT_SCHEMA_VERSION:
        raise SQLiteSchemaUnsupportedError("SQLite schema version is unsupported.")
    quick_check = str(connection.execute("PRAGMA quick_check").fetchone()[0])
    foreign_keys = [tuple(row) for row in connection.execute("PRAGMA foreign_key_check")]
    if quick_check != "ok" or foreign_keys:
        from storage.errors import SQLiteIntegrityError

        raise SQLiteIntegrityError("SQLite integrity validation failed.")
    table_count = connection.execute(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    ).fetchone()[0]
    return {
        "schema_version": version,
        "quick_check": quick_check,
        "foreign_key_issues": foreign_keys,
        "table_count": table_count,
    }
