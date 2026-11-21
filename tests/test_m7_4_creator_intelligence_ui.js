"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "webapp", "index.html"), "utf8");
const detail = fs.readFileSync(path.join(root, "webapp", "pages", "creator-library-detail.js"), "utf8");
const app = fs.readFileSync(path.join(root, "webapp", "app.js"), "utf8");

for (const id of [
  "creator-intelligence-audience",
  "creator-intelligence-follower-band",
  "creator-intelligence-engagement-band",
  "creator-intelligence-price-band",
  "creator-intelligence-confidence",
]) {
  assert.doesNotMatch(html, new RegExp(`id=["']${id}["']`), `${id} must not be shown in the local summary`);
}
for (const id of [
  "creator-intelligence-ai-tags",
  "creator-intelligence-categories",
  "creator-intelligence-content-signals",
]) {
  assert.doesNotMatch(html, new RegExp(`id=["']${id}["']`), `${id} must not be shown twice`);
}
assert.match(html, /本地资料摘要/);
assert.match(html, /待补资料/);
assert.match(detail, /unrecordedLabel\(/);
assert.doesNotMatch(detail, /\|\| "unavailable"/);
assert.doesNotMatch(html, /recorded_metrics_available/);
assert.doesNotMatch(html, /id="creator-intelligence-confidence"/);
assert.doesNotMatch(detail, /renderIntelligence\(/);
assert.match(detail, /data\?\.intelligence/, "legacy summary must tolerate additive intelligence");
assert.match(detail, /creatorFieldQuote/, "recorded quotes must be shown as amounts");
assert.match(app, /mailSaveSuccess[^\n]*配置保存成功/, "save success must be explicit");
assert.doesNotMatch(app, /Outlook \/ Microsoft 365/);
assert.doesNotMatch(app, /outlook\.office365\.com/);
assert.match(app, /mailProviderCustom/);
assert.doesNotMatch(app, /Basic authentication is disabled/, "raw server bytes must not enter UI copy");

console.log("M7.4 Creator Intelligence UI: foundations PASS");
