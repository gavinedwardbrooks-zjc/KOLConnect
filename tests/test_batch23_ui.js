"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const html = read("webapp/index.html");
const i18n = read("webapp/i18n.js");
const followUp = read("webapp/pages/mail-follow-up.js");
const app = read("webapp/app.js");
const detail = read("webapp/pages/creator-library-detail.js");
const apiClient = read("webapp/services/api-client.js");
const styles = read("webapp/styles.css");

const followUpPage = html.slice(html.indexOf('data-page="mail-follow-up"'));
const listAt = followUpPage.indexOf('id="mail-followup-list"');
const inboundAt = followUpPage.indexOf('id="mail-inbox-messages"');
const checklistAt = followUpPage.indexOf('id="mail-assist-checklist-card"');
const draftsAt = followUpPage.indexOf('id="mail-assist-drafts-card"');
assert.ok(listAt >= 0 && inboundAt > listAt, "follow-up status comes first");
assert.ok(inboundAt >= 0 && checklistAt > inboundAt, "switchable inbox comes before the checklist");
assert.ok(draftsAt > checklistAt, "campaign drafts follow the checklist");
assert.match(html, /data-mail-inbox-view="inbox"/);
assert.match(html, /data-mail-inbox-view="possible"/);
assert.match(html, /id="mail-inbox-switcher-card"/);
assert.equal((html.match(/id="mail-inbox-messages"/g) || []).length, 1, "one replaceable message list, not two stacked lists");
assert.doesNotMatch(html, /同步 30 天全部邮件/);

assert.match(html, /data-i18n="mailAssistNeedsReply">待你回复</);
assert.match(html, /data-i18n="mailAssistLongWaiting">对方较久没回</);
assert.match(html, /data-i18n="mailAssistCanAdvance">可以继续推进</);
assert.match(i18n, /mailAssistNeedsReply: "待你回复"/);
assert.match(followUp, /dataset.followupCreatorId/);
assert.match(followUp, /creator-library-detail/);

const manage = html.slice(html.indexOf('id="mail-workspace-manage-panel"'), html.indexOf('id="mail-workspace-read-body"'));
const filterAt = manage.indexOf('id="mail-workspace-language"');
const listFilterWrap = manage.indexOf("mail-workspace-manage-list");
const editorWrap = manage.indexOf("mail-workspace-manage-editor");
const templateLangAt = manage.indexOf('id="mail-workspace-template-language"');
assert.ok(listFilterWrap >= 0 && filterAt > listFilterWrap, "language filter stays on the list side");
assert.ok(editorWrap > listFilterWrap && templateLangAt > editorWrap, "template language stays in the editor");
assert.match(styles, /mail-workspace-manage-editor/);
assert.match(styles, /border-top/);

assert.match(html, /id="creator-ai-decision-insights"/);
assert.match(html, /id="creator-ai-decision-actions-wrap"/);
assert.doesNotMatch(html, /id="creator-ai-decision-summary"/);
assert.doesNotMatch(html, /id="creator-ai-decision-reasons"/);
assert.match(detail, /decision.insights/);
assert.match(detail, /actionsWrap.hidden = actions.length === 0/);
assert.match(i18n, /creatorAiInsights: "要点"/);

assert.match(apiClient, /topLevelMessage/);
assert.match(apiClient, /data\?\.message/);
assert.match(app, /function setMailInboxView/);
assert.match(app, /inbox_messages/);
assert.match(app, /possible_messages/);
assert.doesNotMatch(app, /同步 30 天全部邮件/);

async function main() {
  const sandbox = {
    window: {
      setTimeout(callback) { callback(); },
      KOLConnectI18n: { t() { return ""; } },
      fetch: async () => ({
        ok: false,
        status: 400,
        async json() {
          return {
            ok: false,
            error: "MAIL_ACCOUNT_REQUIRED",
            message: "请先在设置里添加并选择发件邮箱，再生成初稿。",
          };
        },
      }),
    },
    console,
  };
  vm.runInNewContext(apiClient, sandbox);
  await assert.rejects(
    () => sandbox.window.KOLConnectAPI.post("/api/campaigns/c1/assist/initial-drafts", { auto_send: false }),
    error => {
      assert.match(String(error.message), /请先在设置里添加并选择发件邮箱，再生成初稿。/);
      assert.doesNotMatch(String(error.message), /^MAIL_ACCOUNT_REQUIRED/);
      return true;
    },
  );
  console.log("Batch 23 UI contracts: OK");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
