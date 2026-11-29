"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const html = read("webapp/index.html");
const i18n = read("webapp/i18n.js");
const campaign = read("webapp/pages/campaign-detail.js");
const creatorDetail = read("webapp/pages/creator-library-detail.js");
const settings = read("webapp/pages/settings.js");
const observation = read("webapp/core/observation-history.js");
const schema = read("app/storage/schema.py");

assert.match(html, /id="creator-edit-email"/);
assert.match(html, /data-i18n="creatorFieldEmail"/);
assert.doesNotMatch(html, /Creator CRM/);
assert.doesNotMatch(html, /data-i18n="dashboardEyebrow"/);
assert.doesNotMatch(html, /data-i18n="productEyebrow"/);
assert.doesNotMatch(html, /data-i18n="agencyEyebrow"/);
assert.doesNotMatch(html, /id="agency-detail-eyebrow"/);
assert.doesNotMatch(html, /id="agency-edit-eyebrow"/);
assert.doesNotMatch(html, /data-i18n="campaignEyebrow"/);
assert.doesNotMatch(html, /data-i18n="campaignDetailEyebrow"/);
assert.match(html, /data-i18n="dashboardTitle"/);
assert.match(html, /data-i18n="productTitle"/);
assert.match(html, /data-i18n="agencyTitle"/);
assert.match(html, /data-i18n="campaignTitle"/);
assert.match(html, /id="campaign-detail-title"/);
assert.match(html, /data-i18n="dashboardSubtitle"/);
assert.match(html, /data-i18n="productSubtitle"/);

assert.match(html, /id="content-submission-filters"/);
assert.match(html, /id="content-submission-filter-creator"/);
assert.match(html, /id="content-submission-filter-platform"/);
assert.match(html, /id="content-submission-platform"/);
assert.match(html, /option value="tiktok">TikTok</);
assert.match(html, /option value="instagram">Instagram</);
assert.match(html, /option value="youtube">YouTube</);
assert.doesNotMatch(html, /option value="ins"/);
assert.match(html, /data-i18n="campaignDetailPlatformUnset"/);
assert.match(html, /id="campaign-performance-creator-filter"/);
assert.match(html, /id="campaign-creator-quote-edit-fx"/);
assert.match(html, /id="campaign-inline-fx"/);
assert.doesNotMatch(html, /id="settings-accounts-card"/);
assert.doesNotMatch(html, /id="fx-settings-card"/);
assert.match(html, /id="settings-general-card"/);
assert.match(html, /id="settings-open-chrome-accounts"/);
assert.match(html, /id="settings-open-mail-accounts"/);
assert.match(html, /settings-page-title/);
assert.match(html, /id="settings-app-version"/);

assert.match(i18n, /observationWindowRecent: "最近记录（\{count\}）"/);
assert.match(i18n, /campaignDetailEditRate: "修改汇率"/);
assert.match(i18n, /campaignDetailPublishPlatform: "发布平台"/);
assert.match(creatorDetail, /creator-edit-email/);
assert.match(creatorDetail, /email: valueOf\("creator-edit-email"\)\.trim\(\)/);
assert.doesNotMatch(creatorDetail, /account_email: valueOf\("creator-edit-email"\)/);
assert.match(campaign, /publish_platform: element\("content-submission-platform"\)\?\.value/);
assert.match(campaign, /content-submission-filter-platform/);
assert.match(campaign, /campaign-performance-creator-filter/);
assert.match(campaign, /campaign_creator_id=\$\{encodeURIComponent\(selectedPerformanceCreatorId\)\}/);
assert.match(campaign, /function startEditFxRate/);
assert.match(settings, /settings-general-card/);
assert.doesNotMatch(settings, /\['Accounts', 'settingsCategoryAccounts'/);
assert.doesNotMatch(settings, /fx-settings-card/);
assert.match(schema, /CURRENT_SCHEMA_VERSION = 12/);

const context = { console, Date, Number, String, Boolean, Math, JSON, Array, Object, Map, Set, TypeError };
context.globalThis = context;
vm.runInNewContext(observation, context);
const history = context.KOLConnectObservationHistory;
assert.equal(history.DEFAULT_WINDOW, "3d");
assert.ok(history.RECENT_WINDOW);
const now = Date.parse("2026-11-29T04:00:00+08:00");
const oldSeries = [
  { observed_at: "2026-11-22T12:00:00+08:00", views: 1000 },
  { observed_at: "2026-11-23T12:00:00+08:00", views: 2000 },
  { observed_at: "2026-11-23T18:00:00+08:00", views: 3000 },
  { observed_at: "2026-11-20T12:00:00+08:00", views: 400 },
];
const oldCounts = history.countObservationsByWindow(oldSeries, now);
assert.equal(oldCounts["12h"], 0);
assert.equal(oldCounts["24h"], 0);
assert.equal(oldCounts["3d"], 0);
assert.equal(history.defaultObservationWindow(oldSeries, now), "recent");
const recent = history.recentObservations(oldSeries);
assert.equal(recent.expanded.length, 3);
assert.equal(recent.collapsed.length, 1);
assert.equal(recent.expanded[0].views, 3000);
assert.equal(recent.expanded[0].observed_at, "2026-11-23T18:00:00+08:00");
const windowed = history.observationsInWindow(oldSeries, "3d", now);
assert.equal(windowed.items.length, 0, "old data must not be labeled as in the 3-day window");

const freshSeries = [
  { observed_at: "2026-11-29T02:00:00+08:00", views: 9000 },
  { observed_at: "2026-11-22T12:00:00+08:00", views: 1000 },
];
assert.equal(history.defaultObservationWindow(freshSeries, now), "3d");
assert.equal(history.observationsInWindow(freshSeries, "3d", now).items.length, 1);
assert.equal(history.recentObservations(freshSeries).items.length, 2);

console.log("Batch 16 UI, filters, and observation defaults: OK");
