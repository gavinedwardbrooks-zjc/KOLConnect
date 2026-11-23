"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");

function loadScript(rel) {
  const context = { console, Date, Intl, URL, Set, Map, WeakMap, Array, Object, Number, String, Boolean, Math, JSON, RegExp };
  context.globalThis = context;
  context.window = context;
  context.global = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, rel), "utf8"), context, { filename: rel });
  return context;
}

const time = loadScript("webapp/core/datetime.js");
const stored = "2026-11-21T16:00:00Z";
const formatted = time.KOLConnectDateTime.formatBeijingTime(stored);
assert.equal(formatted, "2026-11-22 00:00:00");
assert.doesNotMatch(formatted, /北京时间/);
assert.doesNotMatch(formatted, /Z/);
assert.equal(stored, "2026-11-21T16:00:00Z");
assert.equal(time.KOLConnectDateTime.formatBeijingTime("2026-11-22"), "2026-11-22");
assert.equal(time.KOLConnectDateTime.formatBeijingTime(""), "");

const history = loadScript("webapp/core/observation-history.js");
const now = Date.parse("2026-11-22T08:00:00+08:00");
const series = [
  { observation_id: "a1", observed_at: "2026-11-22T07:50:00+08:00", views: 10 },
  { observation_id: "a2", observed_at: "2026-11-22T07:40:00+08:00", views: 9 },
  { observation_id: "a3", observed_at: "2026-11-22T07:30:00+08:00", views: 8 },
  { observation_id: "a4", observed_at: "2026-11-22T07:00:00+08:00", views: 7 },
  { observation_id: "b1", observed_at: "2026-11-21T20:00:00+08:00", views: 6 },
  { observation_id: "c1", observed_at: "2026-11-20T10:00:00+08:00", views: 5 },
  { observation_id: "d1", observed_at: "2026-11-10T10:00:00+08:00", views: 4 },
];
const grouped = history.KOLConnectObservationHistory.groupObservationsByRecency(series, now);
const byId = Object.fromEntries(grouped.windows.map((bucket) => [bucket.id, bucket]));
assert.equal(byId["12h"].items.length, 4);
assert.equal(byId["12h"].expanded.length, 3);
assert.equal(byId["12h"].collapsed.length, 1);
assert.deepEqual(byId["24h"].items.map((item) => item.observation_id), ["a1", "a2", "a3", "a4", "b1"]);
assert.equal(byId["24h"].expanded.length, 3);
assert.equal(byId["24h"].collapsed.length, 2);
assert.deepEqual(byId["3d"].items.map((item) => item.observation_id), ["a1", "a2", "a3", "a4", "b1", "c1"]);
assert.equal(history.KOLConnectObservationHistory.countObservationsByWindow(series, now)["12h"], 4);
assert.equal(history.KOLConnectObservationHistory.countObservationsByWindow(series, now)["24h"], 5);
assert.equal(history.KOLConnectObservationHistory.countObservationsByWindow(series, now)["3d"], 6);
assert.ok(!byId.older);
assert.equal(grouped.total, 7);
assert.equal(history.KOLConnectObservationHistory.observationsInWindow(series, "12h", now).items.length, 4);

const app = fs.readFileSync(path.join(root, "webapp/app.js"), "utf8");
const css = fs.readFileSync(path.join(root, "webapp/styles.css"), "utf8");
assert.match(app, /function bindTaskCardMoreHover/);
assert.match(app, /pointerenter/);
assert.match(app, /pointerleave/);
assert.match(app, /bindTaskCardMoreHover\(more\)/);
assert.match(css, /top:\s*calc\(100%\s*-\s*1px\)/);
assert.match(css, /margin-top:\s*0/);
assert.match(css, /\.task-card-more-actions::before/);
assert.doesNotMatch(css, /\.task-card-more-actions\s*\{[^}]*margin-top:\s*6px/);

const campaign = fs.readFileSync(path.join(root, "webapp/pages/campaign-detail.js"), "utf8");
assert.match(campaign, /formatBeijingDisplayTime/);
assert.match(campaign, /renderPublicationObservationRows/);
assert.match(campaign, /selectedObservationWindow/);
assert.match(campaign, /countObservationsByWindow/);
assert.match(campaign, /latestCompletedRaw/);
assert.match(campaign, /formatBeijingDisplayTime\(latestCompletedRaw/);
assert.doesNotMatch(campaign, /北京时间/);
assert.match(campaign, /formatCampaignCpmSummary/);
assert.doesNotMatch(campaign, /campaign-creator-roi/);
assert.doesNotMatch(campaign, /roi:\s*element/);

const html = fs.readFileSync(path.join(root, "webapp/index.html"), "utf8");
assert.doesNotMatch(html, /id="campaign-creator-roi"/);
assert.doesNotMatch(html, /已录入 ROI/);
assert.match(html, /id="campaign-performance-cpm"/);
assert.doesNotMatch(html, /data-dashboard-v2-module="cpm"/);
assert.match(html, /core\/datetime\.js/);
assert.match(html, /core\/observation-history\.js/);
assert.match(css, /data-dashboard-v2-module="cpm"/);
assert.doesNotMatch(html, /Based on recorded ROI values/);
assert.doesNotMatch(html, /id="dashboard-roi-trend-chart"/);

const assistant = fs.readFileSync(path.join(root, "chrome_extension/content/floating_assistant.js"), "utf8");
assert.match(assistant, /function formatBeijingDisplayTime/);
assert.match(assistant, /timeZone:\s*"Asia\/Shanghai"/);
assert.match(assistant, /观察时间 \$\{formatBeijingDisplayTime\(item\.observed_at\)\}/);
assert.match(assistant, /首次发现 \$\{formatBeijingDisplayTime\(firstObserved, "未知"\)\}/);
assert.doesNotMatch(assistant, /观察时间 \$\{item\.observed_at/);
assert.doesNotMatch(assistant, /new Date\(firstObserved\)\.toLocaleString\(\)/);

console.log("batch7 display time, observations, and more menu: OK");
