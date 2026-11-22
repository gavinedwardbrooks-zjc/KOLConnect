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
assert.equal(time.KOLConnectDateTime.formatBeijingTime("2026-11-22T08:21:32Z"), "2026-11-22 16:21:32");
assert.doesNotMatch(time.KOLConnectDateTime.formatBeijingTime("2026-11-22T08:21:32Z"), /北京时间/);
assert.doesNotMatch(time.KOLConnectDateTime.formatBeijingTime("2026-11-22T08:21:32Z"), /Z/);
const stored = "2026-11-22T08:21:32Z";
time.KOLConnectDateTime.formatBeijingTime(stored);
assert.equal(stored, "2026-11-22T08:21:32Z");

const i18n = fs.readFileSync(path.join(root, "webapp/i18n.js"), "utf8");
assert.match(i18n, /observationWindow24h: "近 24 小时（\{count\}）"/);
assert.match(i18n, /observationWindow3d: "近 3 天（\{count\}）"/);
assert.doesNotMatch(i18n, /近 12–24 小时/);
assert.doesNotMatch(i18n, /近 24–72 小时/);
assert.match(i18n, /creatorSummaryPerformancePending: "已根据本地资料整理，表现数据仍待补充。"/);
assert.doesNotMatch(i18n, /北京时间/);

const campaign = fs.readFileSync(path.join(root, "webapp/pages/campaign-detail.js"), "utf8");
assert.match(campaign, /formatBeijingDisplayTime\(latestCompletedRaw/);
assert.match(campaign, /selectedObservationWindow/);
assert.match(fs.readFileSync(path.join(root, "webapp/core/observation-history.js"), "utf8"), /observationWindow3d/);
  assert.match(fs.readFileSync(path.join(root, "webapp/core/observation-history.js"), "utf8"), /countObservationsByWindow/);
assert.doesNotMatch(campaign, /北京时间/);

console.log("batch8 display time and observation windows: OK");
