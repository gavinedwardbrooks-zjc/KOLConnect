"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(rootDir, "webapp", "index.html"), "utf8");
const css = fs.readFileSync(path.join(rootDir, "webapp", "styles.css"), "utf8");
const campaign = fs.readFileSync(path.join(rootDir, "webapp", "pages", "campaign-detail.js"), "utf8");
const dashboard = fs.readFileSync(path.join(rootDir, "webapp", "pages", "dashboard.js"), "utf8");
const app = fs.readFileSync(path.join(rootDir, "webapp", "app.js"), "utf8");
const i18n = fs.readFileSync(path.join(rootDir, "webapp", "i18n.js"), "utf8");

assert.match(html, /data-i18n="appTitle">KOL Connect</);
assert.match(html, /<title>KOL Connect<\/title>/);
assert.doesNotMatch(html, /KOL联系助手/);
assert.doesNotMatch(html, /class="brand-subtitle"/);
assert.doesNotMatch(html, /海外达人管理与合作工具/);
assert.doesNotMatch(html, /集中查看已从 KOL Connect 插件导入的达人分析，并在本地记录合作进度。/);
assert.doesNotMatch(html, /KOLConnect v2\.0\.2/);
assert.match(html, /<span class="app-version" id="settings-app-version">v2\.0\.2<\/span>/);
assert.match(html, /data-i18n="settingsTitle">设置<\/span><span class="app-version" id="settings-app-version">/);
assert.equal((html.match(/class="app-version"/g) || []).length, 1, "version badge must appear only on the Settings title");

assert.match(app, /appTitle: "KOL Connect"/);
assert.doesNotMatch(app, /KOL联系助手/);
assert.equal((app.match(/appTitle: "KOL Connect"/g) || []).length, 2);

assert.doesNotMatch(html, /campaignDetailPerformanceReview/);
assert.doesNotMatch(html, /id="campaign-creator-views"/);
assert.doesNotMatch(html, /id="campaign-creator-performance-note"/);
assert.doesNotMatch(html, /效果复盘/);
assert.match(html, /data-i18n="campaignDetailEngagementRate">互动率/);
assert.doesNotMatch(html, /campaignDetailHumanReviewHint/);
assert.doesNotMatch(html, /规则一审/);
assert.doesNotMatch(html, /id="content-submission-reference-hint"/);
assert.match(html, /可上传图片、PDF、文本和 Word\/CSV，单个不超过 8MB。/);
assert.doesNotMatch(html, /选好后先出现在待提交列表/);
assert.match(html, /id="content-submission-pending-list"/);
assert.match(html, /id="campaign-brief-attachment-add-file"/);
assert.match(html, /id="campaign-brief-attachment-add-link"/);

assert.match(css, /\.campaign-brief-attachment-row\s*\{/);
assert.match(css, /display:\s*flex/);
assert.doesNotMatch(css, /\.campaign-brief-attachment-item\s*\{[^}]*display:\s*grid/);

assert.match(campaign, /campaign-brief-attachment-row/);
assert.doesNotMatch(campaign, /fileInput\.type = "file"/);
assert.doesNotMatch(campaign, /tools\.append\(fileInput, linkInput, addLink, remove\)/);
assert.match(campaign, /function relationTrustedPerformance\(/);
assert.match(campaign, /formatCompactCount\(performance\.views, "—"\)/);
assert.match(campaign, /engagementRate == null \? "" : `\$\{performance\.engagementRate\}%`/);
assert.doesNotMatch(campaign, /formatCompactCount\(relation\.views\)/);
assert.doesNotMatch(campaign, /campaign-creator-views/);
assert.doesNotMatch(campaign, /\/ai-review/);
assert.doesNotMatch(campaign, /campaignDetailRulesFirstPass/);
assert.match(campaign, /performance\/\$\{metric\}/);
assert.match(campaign, /metricName === "views" \|\| metricName === "shares"/);
assert.match(campaign, /record_manual_shares|campaignDetailSaveShares/);
assert.match(campaign, /renderRelations\(\);/);

assert.doesNotMatch(dashboard, /dashboardPendingDismissals/);
assert.match(dashboard, /\/api\/campaign-creators\/\$\{encodeURIComponent\(relationId\)\}\/execution/);
assert.match(dashboard, /next_action: "", due_date: "", need_my_decision: false/);
assert.match(dashboard, /due_date: "", need_my_decision: false/);
assert.match(dashboard, /record\?\.type !== "content_review"/);
assert.doesNotMatch(dashboard, /review_status/);

for (const key of [
  "campaignDetailSaveShares",
  "campaignDetailSharesSaved",
  "campaignDetailInvalidShares",
  "campaignDetailEngagementRate",
]) {
  const matches = i18n.match(new RegExp(`${key}:`, "g")) || [];
  assert.equal(matches.length, 2, `${key} should exist in zh and en`);
}
assert.match(i18n, /保存分享数/);
assert.match(i18n, /Save shares/);

console.log("batch 13 UI: OK");
