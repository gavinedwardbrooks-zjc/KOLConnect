"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "webapp", "index.html"), "utf8");
const campaign = fs.readFileSync(path.join(root, "webapp", "pages", "campaign-detail.js"), "utf8");
const dashboard = fs.readFileSync(path.join(root, "webapp", "pages", "dashboard.js"), "utf8");
const i18n = fs.readFileSync(path.join(root, "webapp", "i18n.js"), "utf8");

for (const id of [
  "campaign-performance-total-views",
  "campaign-performance-total-likes",
  "campaign-performance-total-comments",
  "campaign-performance-average-er",
  "campaign-performance-top-video",
  "campaign-performance-highest-er",
  "campaign-performance-cost",
  "campaign-performance-cpm-card",
  "campaign-brief-attachment-add-file",
  "content-submission-add-file",
]) {
  assert.match(html, new RegExp(`id="${id}"`));
}

assert.match(html, /id="campaign-performance-totals"/);
assert.doesNotMatch(html, /id="campaign-performance-views-coverage"/);
assert.doesNotMatch(html, /data-i18n="campaignDetailInitialCoverage"/);
assert.doesNotMatch(html, /data-dashboard-v2-module="cpm"/);
assert.doesNotMatch(html, />CPM \/ Performance</);

assert.match(html, /id="campaign-brief-attachment-file"[^>]*hidden/);
assert.match(html, /id="content-submission-file"[^>]*hidden/);
assert.doesNotMatch(html, /<label class="field"><span data-i18n="campaignDetailUploadFile">[\s\S]*type="file"/);

assert.match(campaign, /campaign-performance-total-\$\{metric\}/);
assert.match(campaign, /campaignPerformance\?\.publication_count/);
assert.doesNotMatch(campaign, /campaign-performance-\$\{metric\}-coverage/);
assert.match(campaign, /campaign-brief-attachment-add-file/);
assert.match(campaign, /content-submission-add-file/);

assert.match(dashboard, /formatCpmValue\(campaign\.cpm_windows, "3d"\)/);
assert.doesNotMatch(dashboard, /id: "cpm"/);
assert.doesNotMatch(dashboard, /loadRecordedRoiTrend\(\),/);
assert.match(i18n, /已发布 \{published\} · CPM \{cpm\}/);
assert.match(html, /id="campaign-publication-performance-count"/);
assert.doesNotMatch(html, /id="campaign-publication-performance-count"[^>]*data-i18n=/);

console.log("batch 10 UI: OK");
