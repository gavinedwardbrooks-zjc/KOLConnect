"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const html = read("webapp/index.html");
const i18n = read("webapp/i18n.js");
const app = read("webapp/app.js");
const settings = read("webapp/pages/settings.js");
const styles = read("webapp/styles.css");

const generalCard = html.slice(html.indexOf('id="settings-general-card"'), html.indexOf('id="settings-accounts-card"'));
const accountsCardStart = html.indexOf('id="settings-accounts-card"');
const accountsCard = html.slice(accountsCardStart, html.indexOf('id="settings-advanced-tools-card"'));

assert.match(html, /id="settings-general-card"/);
assert.match(html, /id="settings-accounts-card"/);
assert.doesNotMatch(html, /settings-general-accounts/);
assert.doesNotMatch(styles, /\.settings-general-accounts/);
assert.match(generalCard, /data-i18n="uiSettingsTitle"/);
assert.match(generalCard, /id="ui-language"/);
assert.match(generalCard, /id="default-profile"/);
assert.match(generalCard, /id="save-ui-settings"/);
assert.doesNotMatch(generalCard, /id="settings-open-chrome-accounts"/);
assert.doesNotMatch(generalCard, /id="settings-open-mail-accounts"/);
assert.match(accountsCard, /data-i18n="settingsCategoryAccounts"/);
assert.match(accountsCard, /data-i18n="settingsAccountsHint"/);
assert.match(accountsCard, /id="settings-open-chrome-accounts"/);
assert.match(accountsCard, /id="settings-open-mail-accounts"/);

assert.match(
  settings,
  /\['General', 'settingsCategoryGeneral', 'settingsCategoryGeneralHint', \['settings-general-card', 'settings-accounts-card'\]\]/,
);
assert.doesNotMatch(settings, /\['Accounts', 'settingsCategoryAccounts'/);
assert.match(settings, /settingsCategoryIntegrations/);
assert.match(settings, /settingsCategoryData/);
assert.match(settings, /settingsCategoryAdvanced/);

assert.match(html, /data-i18n="settingsSubtitle">管理界面语言、默认 Profile、账号与邮箱。</);
assert.match(app, /settingsSubtitle: "管理界面语言、默认 Profile、账号与邮箱。"/);
assert.match(app, /settingsSubtitle: "Manage UI language, default Profile, and accounts and email."/);
assert.doesNotMatch(html, /管理界面语言、默认 Profile 和飞书配置。/);
assert.doesNotMatch(app, /管理界面语言、默认 Profile 和飞书配置。/);
assert.doesNotMatch(app, /Manage language, default profile and Feishu configuration\./);

assert.match(i18n, /settingsCategoryDataHint: "本机数据备份，以及把达人库同步到 Google Sheets 或飞书。"/);
assert.match(i18n, /settingsCategoryDataHint: "Local data backups, plus syncing the creator library to Google Sheets or Feishu."/);
assert.doesNotMatch(i18n, /settingsCategoryDataHint: "本机 SQLite 数据、汇率和兼容导出设置。"/);
assert.doesNotMatch(i18n, /settingsCategoryDataHint: "Local SQLite data, exchange rates, and compatibility export settings."/);

assert.match(html, /data-i18n="creatorCampaignParticipationHint">当前达人已加入的 Campaign。</);
assert.match(i18n, /creatorCampaignParticipationHint: "当前达人已加入的 Campaign。"/);
assert.match(i18n, /creatorCampaignParticipationHint: "Campaigns the creator has joined."/);
assert.doesNotMatch(html, /不包含旧版合作记录/);
assert.doesNotMatch(i18n, /不包含旧版合作记录/);
assert.doesNotMatch(i18n, /legacy cooperation records are excluded/);

assert.doesNotMatch(html, /data-i18n="creatorAiDisclosure"/);
assert.doesNotMatch(html, /本地资料摘要/);
assert.match(i18n, /creatorAiDisclosure: "根据本地已有资料自动整理。"/);
assert.match(i18n, /creatorAiDisclosure: "Organized automatically from local records."/);
assert.doesNotMatch(html, /不连接模型/);
assert.doesNotMatch(i18n, /不连接模型/);
assert.doesNotMatch(i18n, /no model is called/);

assert.match(html, /data-i18n="creatorPerformanceHistory">合作表现历史</);
assert.doesNotMatch(html, /creatorPerformanceHistoryHint/);
assert.doesNotMatch(i18n, /creatorPerformanceHistoryHint/);
assert.doesNotMatch(settings, /creatorPerformanceHistoryHint/);
assert.doesNotMatch(app, /creatorPerformanceHistoryHint/);

console.log("Batch 17 settings general cards and leftover hint copy: OK");
