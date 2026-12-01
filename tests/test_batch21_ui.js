"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const html = read("webapp/index.html");
const i18n = read("webapp/i18n.js");
const app = read("webapp/app.js");
const workspace = read("webapp/pages/mail-workspace.js");
const followUp = read("webapp/pages/mail-follow-up.js");
const settings = read("webapp/pages/settings.js");
const templateSelect = read("webapp/services/mail-template-select.js");
const extensionSelect = read("chrome_extension/core/mail_template_select.js");

assert.doesNotMatch(i18n + html, /settingsAiHint\s*:/);
assert.doesNotMatch(i18n + html, /settingsAiPresetEndpointHint/);
assert.match(i18n, /settingsAiCustomEndpointHint/);
assert.match(i18n, /settingsAiNetworkHint: ".*自动模式不会使用自定义代理地址/);
assert.match(settings, /function syncAiProxyFieldVisibility\(/);
assert.match(settings, /field\.hidden = \(mode\?\.value \|\| "auto"\) !== "custom"/);
assert.match(html, /id="ai-proxy-field"/);

assert.doesNotMatch(html, /id="mail-workspace-template-tone"/);
assert.doesNotMatch(workspace, /mail-workspace-template-tone/);
assert.match(html, /id="mail-workspace-manage-panel"/);
assert.match(html, /id="mail-workspace-template"/);
assert.match(html, /id="mail-workspace-template-name"/);
assert.match(html, /id="mail-workspace-template-language"/);
assert.match(html, /id="mail-workspace-editor-tone"/);
assert.match(workspace, /isManageMode\(\)/);
assert.match(workspace, /\["mail-workspace-account", "mail-workspace-recipient"\][\s\S]*field\.hidden = manage/);
assert.match(workspace, /if \(ai\) ai\.hidden = manage/);

assert.match(templateSelect, /const MAIL_LANGUAGES = \["en", "pt", "es", "zh"/);
assert.match(templateSelect, /function languagesMatch\(/);
assert.match(templateSelect, /if \(\["pt", "pt-br", "pt-pt"/);
assert.match(extensionSelect, /function languagesMatch\(/);
assert.match(workspace, /languagesMatch|KOLConnectMailTemplateSelect/);

assert.match(html, /data-page="mail-follow-up"[\s\S]*检查新的合作来信/);
assert.match(html, /id="mail-inbox-sync"[^>]*>检查新的合作来信</);
assert.doesNotMatch(html + i18n + app, /默认每个账户最近 20 封/);
assert.doesNotMatch(app, /limit_per_account:\s*20/);
assert.match(app, /apiPost\("\/api\/mail\/inbox\/sync", \{\}\)/);
assert.match(html, /可能的合作来信/);
assert.match(html, /id="mail-inbox-confirm"/);
assert.match(html, /id="mail-inbox-not-collab"/);
assert.match(followUp, /creator_groups/);
assert.match(followUp, /\/api\/mail\/follow-up\/history/);
assert.match(html, /id="mail-followup-history-panel"/);
assert.match(html, /data-page="mail-follow-up"[\s\S]*id="mail-followup-refresh"/);
assert.match(html, /data-primary="mail"[^>]*data-i18n="navMail">邮件</);
assert.match(html, /data-page="mail-follow-up"[^>]*data-i18n="navMailFollowUp" hidden>邮件跟进</);

const sandbox = { window: { KOLConnectCreatorLanguage: null } };
sandbox.global = sandbox.window;
sandbox.globalThis = sandbox.window;
vm.runInNewContext(templateSelect, sandbox);
const api = sandbox.window.KOLConnectMailTemplateSelect;
assert.ok(api, "template select API must export");
assert.equal(api.canonicalMailLanguage("pt-BR"), "pt");
assert.equal(api.canonicalMailLanguage("zh-CN"), "zh");
assert.equal(api.languagesMatch("pt", "pt-BR"), true);
const picked = api.selectMailTemplate([
  { template_id: "en", language: "en", name: "English", audience_type: "all" },
  { template_id: "pt-legacy", language: "pt-BR", name: "Portuguese", audience_type: "all" },
], { language: "pt" });
assert.equal(picked.template_id, "pt-legacy");

assert.match(html, /id="ai-proxy-field"[\s\S]*id="ai-proxy-address"/);
assert.match(i18n, /settingsAiCustomEndpointHint/);

console.log("Batch 21 UI contracts: OK");
