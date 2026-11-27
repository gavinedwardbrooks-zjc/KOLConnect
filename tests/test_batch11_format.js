"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");

function loadCompact(filePath) {
  const context = { globalThis: {} };
  context.globalThis.KOLConnectI18n = { getLocale: () => "zh" };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(filePath, "utf8"), context);
  return context.globalThis.KOLConnectCompactNumber;
}

const web = loadCompact(path.join(root, "webapp", "core", "compact-number.js"));
const ext = loadCompact(path.join(root, "chrome_extension", "core", "compact_number.js"));

const cases = [
  [0, "0"],
  [999, "999"],
  [1000, "1K"],
  [1200, "1.2K"],
  [14000, "14K"],
  [1000000, "1M"],
  [1400000, "1.4M"],
  [1405694, "1.41M"],
  [1140000, "1.14M"],
  [1200000000, "1.2B"],
  [999999, "1M"],
];

for (const [value, expected] of cases) {
  assert.equal(web.formatCompactCount(value), expected, `web ${value}`);
  assert.equal(ext.formatCompactCount(value), expected, `ext ${value}`);
}

assert.equal(web.formatCompactCount(null), "--");
assert.equal(web.formatCompactCount("", "—"), "—");
assert.equal(web.formatExactCount(28, "—"), "28");
const exactLikes = web.formatExactCount(6491, "—");
assert.equal(Number(String(exactLikes).replace(/[^\d.-]/g, "")), 6491);
assert.doesNotMatch(String(exactLikes), /[KMB]$/);
assert.doesNotMatch(String(web.formatExactCount(1405694, "—")), /M$/);

const normalize = fs.readFileSync(path.join(root, "chrome_extension", "core", "normalize.js"), "utf8");
assert.match(normalize, /千\|仟/);

console.log("batch 11 format: OK");
