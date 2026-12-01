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
const followup = read("webapp/pages/mail-follow-up.js");
const assistant = read("chrome_extension/content/floating_assistant.js");
const background = read("chrome_extension/background.js");
const localApi = read("chrome_extension/services/local_api.js");
const security = read("app/local_request_security.py");
const handler = read("app/http_handlers/mail_draft_ai_handler.py");
const extensionHandler = read("app/http_handlers/extension_workspace_handler.py");

assert.match(localApi, /export function openDesktopMailWorkspace/);
assert.match(localApi, /\/api\/extension\/workspace\/open-mail/);
assert.match(background, /openDesktopMailWorkspace\(handoffContext\)/);
const mailStart = background.indexOf("message?.type === MESSAGE.OPEN_MAIL_WORKSPACE");
const mailEnd = background.indexOf("message?.type === MESSAGE.CONSUME_MAIL_HANDOFF");
const mailHandler = background.slice(mailStart, mailEnd > mailStart ? mailEnd : undefined);
assert.ok(!mailHandler.includes("chrome.tabs.create"));
assert.ok(!mailHandler.includes("#mail-handoff"));
assert.match(assistant, /请先打开 KOLConnect 桌面软件/);
assert.match(assistant, /换个模板/);
assert.match(assistant, /tierField\.hidden = true/);
assert.match(assistant, /templateField\.hidden = true/);
assert.match(security, /"\/api\/extension\/workspace\/open-mail"/);
assert.match(extensionHandler, /\/api\/extension\/workspace\/open-mail/);
assert.doesNotMatch(assistant + background + localApi + html + workspace, /在 Gmail 中打开/);
assert.doesNotMatch(assistant + background + localApi + workspace, /mailto:/);

assert.match(handler, /template_read = method == "GET"/);
assert.match(workspace, /KOLConnectAPI\.get\(`\/api\/mail\/templates\?/);
assert.doesNotMatch(workspace, /secure\("GET", `\/api\/mail\/templates/);
assert.match(workspace, /function autoSelectTemplate\(/);
assert.match(workspace, /mail-workspace-switch-template/);
assert.match(html, /id="mail-workspace-switch-template"/);
assert.match(html, /id="mail-workspace-manage-panel"/);
assert.match(html, /id="mail-workspace-result"/);
assert.match(i18n, /mailWorkspaceSendSuccess: "邮件已发送给 \{recipient\}"/);
assert.match(i18n, /mailWorkspaceSendFailed: "邮件发送失败"/);
assert.doesNotMatch(workspace, /SMTP已接件|SMTP 已接受|请等待 Sent 同步对照/);
assert.match(workspace, /setSendResult\("success", t\("mailWorkspaceSendSuccess"/);

assert.match(app, /matched_creator_name \|\| message\.from_name \|\| message\.from_email \|\| "--"/);
assert.match(app, /matched_platform \|\| "--"/);
assert.match(html, /id="mail-inbox-detail"/);
assert.match(html, /id="mail-inbox-reply"/);
assert.match(app, /KOLConnectMailWorkspace\?\.open\(/);
assert.match(app, /draftType: "reply"/);
assert.match(app, /formatBeijingDisplayTime/);
assert.match(followup, /formatBeijingTime/);
assert.match(i18n, /mailFollowupWaitingUnknown: "暂无跟进状态"/);
assert.match(i18n, /mailFollowupHistoryUnknown: "暂无记录"/);
assert.doesNotMatch(i18n, /mailFollowupWaitingUnknown: "状态未知"/);
assert.doesNotMatch(i18n, /mailFollowupHistoryUnknown: "历史范围未知"/);
assert.match(followup, /button\.hidden = !hasUnknownStatus\(\)/);
assert.doesNotMatch(html + i18n + followup, /北京时间/);

const selectSource = read("webapp/services/mail-template-select.js");
const bodySource = read("webapp/services/mail-body-display.js");
const sandbox = { window: {}, console };
sandbox.window = sandbox;
vm.runInNewContext(`${selectSource}\n${bodySource}`, sandbox);
const select = sandbox.window.KOLConnectMailTemplateSelect;
const body = sandbox.window.KOLConnectMailBodyDisplay;
const templates = [
  { template_id: "en-all", name: "English all", language: "en", audience_type: "all" },
  { template_id: "en-kol", name: "English KOL", language: "en", audience_type: "kol" },
  { template_id: "pt-all", name: "Portuguese all", language: "pt-BR", audience_type: "all" },
  { template_id: "pt-br-named", name: "Brasil outreach", language: "pt-BR", audience_type: "kol" },
];
assert.equal(select.selectMailTemplate(templates, { language: "en", audienceType: "kol" }).template_id, "en-kol");
assert.equal(select.selectMailTemplate(templates, { language: "pt", audienceType: "kol", country: "Brazil" }).template_id, "pt-br-named");
assert.equal(select.cycleMailTemplates(templates, "en-kol", { language: "en", audienceType: "kol" }).template_id, "en-all");
const parts = body.splitQuotedBody("Hello\n\nOn Mon, Dec 1, 2026, someone wrote:\n> quoted");
assert.match(parts.main, /Hello/);
assert.match(parts.quoted, /quoted/);

console.log("Batch 19 UI and template-select contract passed");
