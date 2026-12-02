"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const html = read("webapp/index.html");
const i18n = read("webapp/i18n.js");
const workspace = read("webapp/pages/mail-workspace.js");
const followUp = read("webapp/pages/mail-follow-up.js");
const app = read("webapp/app.js");
const languageHelper = read("webapp/core/creator-language.js");
const extensionLanguage = read("chrome_extension/core/creator_language.js");
const detail = read("webapp/pages/creator-library-detail.js");

assert.doesNotMatch(html, /id="mail-workspace-editor-tone"/);
assert.doesNotMatch(html, /id="mail-workspace-tone"/);
assert.doesNotMatch(html + workspace, /模板语气|AI 草稿语气/);
assert.match(html, /id="mail-workspace-ai-language"/);
assert.match(html, /data-i18n="mailWorkspaceAILanguage">语言</);
assert.match(html, /id="mail-workspace-return-compose"/);
assert.match(html, /data-i18n="mailWorkspaceReturnCompose">返回写信</);
assert.match(html, /id="mail-workspace-open-manage-templates"/);
assert.doesNotMatch(html, /id="mail-workspace-apply-template"/);
assert.doesNotMatch(workspace, /mail-workspace-apply-template/);
assert.match(workspace, /function returnToCompose\(/);
assert.match(workspace, /openManageTemplates\(/);
assert.doesNotMatch(workspace, /tone: \$\("mail-workspace-editor-tone"\)/);
assert.doesNotMatch(workspace, /mail-workspace-tone"\)\.value/);

assert.doesNotMatch(html, /data-i18n="navMailFollowUp"/);
assert.doesNotMatch(html, /data-page="mail"/);
assert.match(html, /data-page="mail-follow-up"/);
assert.match(html, /data-i18n="mailTitle">邮件</);
const followUpPage = html.slice(html.indexOf('data-page="mail-follow-up"'));
const checklistAt = followUpPage.indexOf('id="mail-assist-checklist-card"');
const draftsAt = followUpPage.indexOf('id="mail-assist-drafts-card"');
const listAt = followUpPage.indexOf('id="mail-followup-list"');
const inboundAt = followUpPage.indexOf('id="mail-inbox-messages"');
assert.ok(listAt >= 0 && inboundAt > listAt, "follow-up status comes first, then the inbound switcher");
assert.ok(checklistAt > inboundAt && draftsAt > checklistAt, "checklist and campaign drafts come after the inbound switcher");

assert.match(html, /id="mail-assist-needs-reply"/);
assert.match(html, /id="mail-assist-long-waiting"/);
assert.match(html, /id="mail-assist-can-advance"/);
assert.match(html, /id="mail-assist-generate-drafts"/);
assert.match(html, /id="mail-extract-quote"/);
assert.match(html, /id="mail-extract-deliverables"/);
assert.match(html, /id="mail-extract-schedule"/);
assert.match(followUp, /\/api\/mail\/assist\/checklist/);
assert.match(followUp, /auto_send: false/);
assert.match(app, /\/api\/mail\/assist\/classify-possible/);
assert.match(app, /\/api\/mail\/assist\/extract\/confirm/);
assert.doesNotMatch(app + followUp + workspace, /auto_send:\s*true/);

assert.match(i18n, /mailWorkspaceCurrentTemplate: "当前模板：\{name\} · \{language\}"/);
assert.match(languageHelper, /function preservedLanguageTag\(/);
assert.match(extensionLanguage, /function preservedLanguageTag\(/);

const sandbox = { window: {}, module: { exports: {} } };
sandbox.global = sandbox.window;
sandbox.globalThis = sandbox.window;
vm.runInNewContext(languageHelper, sandbox);
const language = sandbox.module.exports;
assert.equal(language.format("en", "zh"), "英文（en）");
assert.equal(language.format("zh", "zh"), "中文（zh）");
assert.equal(language.format("pt", "zh"), "葡萄牙语（pt）");
assert.equal(language.format("pt-BR", "zh"), "葡萄牙语（pt-BR）");
assert.equal(language.format("zh-CN", "zh"), "中文（zh-CN）");
assert.equal(language.preserved("pt-BR"), "pt-BR");
assert.equal(language.preserved("zh-CN"), "zh-CN");
assert.equal(language.normalize("pt-BR"), "pt");
assert.equal(language.normalize("zh-CN"), "zh");

assert.match(detail, /creator-ai-decision-insights/);
assert.doesNotMatch(detail, /creator-ai-decision-summary/);
console.log("Batch 22 UI contracts: OK");
