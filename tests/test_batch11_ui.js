"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "webapp", "index.html"), "utf8");
const campaign = fs.readFileSync(path.join(root, "webapp", "pages", "campaign-detail.js"), "utf8");
const library = fs.readFileSync(path.join(root, "webapp", "pages", "creator-library.js"), "utf8");
const detail = fs.readFileSync(path.join(root, "webapp", "pages", "creator-library-detail.js"), "utf8");
const dashboard = fs.readFileSync(path.join(root, "webapp", "pages", "dashboard.js"), "utf8");
const i18n = fs.readFileSync(path.join(root, "webapp", "i18n.js"), "utf8");
const assistant = fs.readFileSync(path.join(root, "chrome_extension", "content", "floating_assistant.js"), "utf8");
const capture = fs.readFileSync(path.join(root, "chrome_extension", "content", "publication_capture.js"), "utf8");
const manifest = fs.readFileSync(path.join(root, "chrome_extension", "manifest.json"), "utf8");

assert.match(html, /src="core\/compact-number.js"/);
assert.match(campaign, /startEditPublicationMetric/);
assert.match(campaign, /performance\/\$\{metric\}/);
assert.match(campaign, /metricName === "views" \|\| metricName === "shares"/);
assert.match(campaign, /openCampaignAttachment/);
assert.match(campaign, /campaign-assets\/\$\{encodeURIComponent\(attachmentId\)\}\/open/);
assert.match(campaign, /formatCompactCount\(value, "—"\)/);
assert.match(campaign, /formatExactCount\(value, "—"\)/);
assert.match(i18n, /campaignDetailEditViewsHint/);
assert.match(i18n, /campaignDetailOpenAttachment/);
assert.match(library, /formatCompactCount\(record.followers\)/);
assert.match(library, /formatCompactCount\(record.average_views\)/);
assert.match(detail, /formatCompactCount\(presentMetric\(account\?\.followers\) \?\? ""\)/);
assert.match(dashboard, /formatCompactCount\(cooperation.total_views\)/);
assert.match(dashboard, /formatExactCount\(row.likes_total\)/);
assert.doesNotMatch(dashboard, /formatCompactCount\(row.cpm/);
assert.match(manifest, /core\/compact_number.js/);
assert.match(assistant, /formatCompactCount\(state.profile\?\.followers/);
assert.match(assistant, /formatExactCount\(item.likes\?\.value\)/);
assert.match(capture, /name === "views"/);
assert.doesNotMatch(campaign, /万\/亿作为默认/);

console.log("batch 11 UI: OK");
