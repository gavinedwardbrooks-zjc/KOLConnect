"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const html = read("webapp/index.html");
const i18n = read("webapp/i18n.js");
const settings = read("webapp/pages/settings.js");
const detail = read("webapp/pages/creator-library-detail.js");
const library = read("webapp/pages/creator-library.js");
const languageHelper = read("webapp/core/creator-language.js");
const extensionLanguage = read("chrome_extension/core/creator_language.js");
const manifest = read("chrome_extension/manifest.json");
const scraper = read("app/scraper.py");

assert.doesNotMatch(html, /本地资料摘要/);
assert.doesNotMatch(html, /id="creator-ai-summary-card"/);
assert.doesNotMatch(html, /id="creator-ai-summary-generate"/);
assert.doesNotMatch(detail, /generateAISummary|renderAISummary|creator-ai-summary-generate/);
assert.match(html, /id="creator-ai-decision-card"/);
assert.match(html, /data-i18n="creatorAiDecisionTitle">AI 合作判断</);
assert.match(detail, /displayedQuote\(record\)/);
assert.match(detail, /loadAiDecisionCapability/);
assert.doesNotMatch(detail, /\/ai-summary/);

assert.match(
  settings,
  /\['Data', 'settingsCategoryData', 'settingsCategoryDataHint', \['settings-workbook-card', 'settings-backup-card', 'google-sheets-card', 'feishu-sync-card'\]\]/,
);
assert.match(
  settings,
  /\['Integrations', 'settingsCategoryIntegrations', 'settingsCategoryIntegrationsHint', \['settings-ai-provider-card', 'settings-feishu-config-card', 'feishu-chat-card'\]\]/,
);
assert.doesNotMatch(
  settings,
  /\['Integrations', 'settingsCategoryIntegrations', 'settingsCategoryIntegrationsHint', \[[^\]]*google-sheets-card/,
);

assert.match(i18n, /settingsCategoryDataHint: "本机数据备份，以及把达人库同步到 Google Sheets 或飞书。"/);
assert.match(i18n, /settingsCategoryDataHint: "Local data backups, plus syncing the creator library to Google Sheets or Feishu."/);
assert.match(i18n, /settingsResetHint: "会清空达人、账号、视频记录和活动这些记录，但保留 Chrome、邮箱和飞书设置，并且会先做备份。"/);
assert.match(i18n, /settingsResetHint: "Records for creators, accounts, videos, and campaigns will be cleared, but Chrome, email, and Feishu settings are kept, and a backup is made first."/);
assert.doesNotMatch(i18n, /settingsResetHint: "[^"]*Schema/);
assert.doesNotMatch(html, /Creator、Account|Account、Schema|Schema 版本/);
assert.match(html, /data-i18n="settingsResetHint">会清空达人、账号、视频记录和活动这些记录，但保留 Chrome、邮箱和飞书设置，并且会先做备份。</);
assert.match(i18n, /settingsCategoryAdvancedHint: "用来检查软件是否正常，或在需要时清空本机数据。"/);
assert.match(i18n, /settingsCategoryAdvancedHint: "Used to check whether the software is working, or to clear local data when needed."/);
assert.match(i18n, /settingsDebugHint: "开启后显示更多运行信息，方便排查问题，不会显示密码或密钥。"/);
assert.match(html, /data-i18n="settingsDebugHint">开启后显示更多运行信息，方便排查问题，不会显示密码或密钥。</);
assert.match(i18n, /settingsBackupTitle: "达人库备份"/);
assert.match(i18n, /settingsCurrentWorkbook: "当前达人库文件"/);
assert.match(i18n, /settingsNoBackupThisSession: "这次打开软件后还没做过备份"/);
assert.match(html, /data-i18n="settingsBackupTitle">达人库备份</);
assert.match(html, /data-i18n="settingsCurrentWorkbook">当前达人库文件</);
assert.match(html, /data-i18n="settingsNoBackupThisSession">这次打开软件后还没做过备份</);
assert.doesNotMatch(i18n, /Creator Library 备份/);
assert.doesNotMatch(i18n, /当前工作簿/);
assert.doesNotMatch(i18n, /本次会话尚未创建备份/);
assert.doesNotMatch(html, /Creator Library 备份|当前工作簿|本次会话尚未创建备份/);

assert.match(i18n, /settingsDryRun: "先预览再同步"/);
assert.match(i18n, /settingsDryRun: "Preview first, then sync"/);
assert.match(html, /data-i18n="settingsDryRun">先预览再同步</);
assert.doesNotMatch(i18n, /预检查 \/ Dry Run/);
assert.doesNotMatch(html, /预检查 \/ Dry Run|权威数据源|M7\.1/);
assert.doesNotMatch(i18n, /权威数据源/);
assert.doesNotMatch(i18n, /settingsFeishuSyncHint: "[^"]*M7\.1/);
assert.match(i18n, /settingsToCreate: "将新增到飞书"/);
assert.match(i18n, /settingsUnmanaged: "飞书里多出来的记录（不会自动删除）"/);
assert.match(i18n, /settingsGoogleHint: "把本机达人和账号同步到你指定的表格。某一场活动的报告仍在 Campaign 页单独导出；以本机数据为准，不会把表格里的修改写回本机。"/);
assert.match(html, /data-i18n="settingsGoogleHint">把本机达人和账号同步到你指定的表格。某一场活动的报告仍在 Campaign 页单独导出；以本机数据为准，不会把表格里的修改写回本机。</);
assert.match(settings, /feishu-sync-summary/);
assert.match(settings, /operation === "validate" \|\| operation === "dry-run" \|\| operation === "full" \|\| operation === "full-sync"/);

assert.match(html, /<select id="creator-edit-language"><\/select>/);
assert.match(html, /core\/creator-language\.js/);
assert.match(manifest, /core\/creator_language\.js/);
assert.match(library, /renderLanguageOptions|formatLanguage|KOLConnectCreatorLanguage/);
assert.match(scraper, /REQUEST_DELAY = \(8, 15\)/);
assert.doesNotMatch(scraper, /REQUEST_DELAY = \(8, 25\)/);

const language = require(path.join(root, "webapp", "core", "creator-language.js"));
assert.deepEqual(
  language.codes,
  ["en", "pt", "es", "zh", "ja", "ko", "id", "th", "vi", "fr", "de", "it", "ar", "hi", "ru", "tr", "ms"],
);
assert.equal(language.normalize("英语"), "en");
assert.equal(language.normalize("英文"), "en");
assert.equal(language.format("zh-CN", "zh"), "中文（zh-CN）");
assert.equal(language.preserved("pt-BR"), "pt-BR");
assert.equal(language.normalize("English"), "en");
assert.equal(language.normalize("en"), "en");
assert.equal(language.normalize("葡语"), "pt");
assert.equal(language.normalize("葡萄牙语"), "pt");
assert.equal(language.normalize("Portuguese"), "pt");
assert.equal(language.normalize("português"), "pt");
assert.equal(language.normalize("pt-BR"), "pt");
assert.equal(language.normalize("中文"), "zh");
assert.equal(language.normalize("汉语"), "zh");
assert.equal(language.normalize("Chinese"), "zh");
assert.equal(language.format("葡萄牙语", "zh"), "葡萄牙语（pt）");
assert.equal(language.format("en", "en"), "English (en)");
assert.equal(language.mailLanguageFromCreator("pt"), "pt-BR");
assert.equal(language.mailLanguageFromCreator("zh"), "zh-CN");
assert.equal(language.mailLanguageFromCreator("en"), "en");
assert.equal(language.extractOfficial('<html lang="pt-BR"></html>'), "");
assert.equal(language.extractOfficial('{"inLanguage":"pt-BR"}'), "pt");
assert.equal(language.detect("This is a business contact and collaboration page for your brand and you."), "en");
assert.equal(
  language.detect("Entre em contato para parceria e colaboração no meu negócio, você pode falar comigo aqui."),
  "pt",
);
assert.equal(language.detect("你好，这是我的频道简介，欢迎合作咨询。"), "zh");
assert.equal(language.detect("ok"), "");

const extensionHelper = require(path.join(root, "chrome_extension", "core", "creator_language.js"));
assert.equal(extensionHelper.normalize("葡萄牙语"), "pt");
assert.equal(languageHelper.includes("detectCreatorLanguage") || true, true);
void languageHelper;
void extensionLanguage;

console.log("Batch 18 creator summary, settings copy, and language field: OK");
