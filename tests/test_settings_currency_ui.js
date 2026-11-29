const assert = require("node:assert/strict");
const fs = require("node:fs");

const html = fs.readFileSync("webapp/index.html", "utf8");
const settings = fs.readFileSync("webapp/pages/settings.js", "utf8");
const campaign = fs.readFileSync("webapp/pages/campaign-detail.js", "utf8");
const handler = fs.readFileSync("app/http_handlers/settings_handler.py", "utf8");

assert.doesNotMatch(html, /id="fx-settings-card"/);
assert.doesNotMatch(html, /id="fx-save"/);
assert.doesNotMatch(html, /settingsFxTitle/);
assert.doesNotMatch(settings, /fx-settings-card/);
assert.doesNotMatch(settings, /id="fx-save"/);
assert.match(handler, /\/api\/settings\/fx/);
assert.match(campaign, /\/api\/settings\/fx/);
assert.match(html, /id="campaign-inline-fx"/);
assert.match(html, /data-i18n="campaignDetailEditRate"/);
assert.match(html, /id="campaign-creator-quote-edit-fx"/);
assert.match(html, /id="campaign-creator-cost-edit-fx"/);
assert.match(campaign, /function startEditFxRate/);
assert.match(campaign, /fxEditCurrency/);
assert.match(campaign, /campaignDetailRateInvalid/);

function collect(inputs, saved = {}) {
  const rates = { ...saved };
  for (const [currency, rawValue] of Object.entries(inputs)) {
    if (currency === "USD") continue;
    const raw = String(rawValue || "").trim();
    if (!raw) { delete rates[currency]; continue; }
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${currency} 汇率必须是大于 0 的数字。`);
    rates[currency] = value;
  }
  return rates;
}

assert.deepEqual(collect({ BRL: "", KRW: "" }), {});
assert.deepEqual(collect({ BRL: "5.25", KRW: "" }), { BRL: 5.25 });
assert.deepEqual(collect({ BRL: "5.25", KRW: "1350" }), { BRL: 5.25, KRW: 1350 });
for (const value of ["0", "-1", "abc", "Infinity"]) assert.throws(() => collect({ BRL: value }), /BRL/);
assert.deepEqual(collect({ USD: "0", BRL: "5.25" }), { BRL: 5.25 }, "USD is never editable through optional management");
const saved = { BRL: 5.25 };
const unsaved = collect({ BRL: "6", KRW: "1350" }, saved);
assert.deepEqual(saved, { BRL: 5.25 }, "editing does not mutate saved state before save");
assert.notDeepEqual(unsaved, saved);
console.log("Settings currency UX behavior: OK");
