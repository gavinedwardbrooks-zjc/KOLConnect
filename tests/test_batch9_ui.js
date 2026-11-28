"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "webapp", "index.html"), "utf8");
const campaign = fs.readFileSync(path.join(root, "webapp", "pages", "campaign-detail.js"), "utf8");
const dashboard = fs.readFileSync(path.join(root, "webapp", "pages", "dashboard.js"), "utf8");
const assistant = fs.readFileSync(path.join(root, "chrome_extension", "content", "floating_assistant.js"), "utf8");
const i18n = fs.readFileSync(path.join(root, "webapp", "i18n.js"), "utf8");

assert.match(html, /data-page="campaigns" data-primary="mail" data-i18n="navPartnerships"/);
assert.match(html, /data-i18n="dashboardModuleToday">待处理</);
assert.match(i18n, /dashboardModuleToday: "待处理"/);
assert.match(dashboard, /writePendingCollaboration/);
assert.doesNotMatch(dashboard, /PENDING_DISMISSALS_KEY/);
assert.match(dashboard, /dashboardActionMarkDone/);
assert.match(dashboard, /dashboardActionMarkIgnored/);
assert.doesNotMatch(html, /id="campaign-performance-views-coverage"/);
assert.doesNotMatch(html, /id="campaign-performance-money"/);
assert.match(html, /id="campaign-performance-top-video"/);
assert.match(html, /id="campaign-performance-highest-er"/);
assert.match(html, /id="campaign-performance-cost"/);
assert.match(html, /id="campaign-performance-cpm-card"/);
assert.match(campaign, /cycleCampaignCpmWindow/);
assert.match(campaign, /selectedCpmWindow = "3d"/);
assert.match(campaign, /total_cost_by_currency/);
assert.doesNotMatch(campaign, /campaignDetailFastestGrowth/);
assert.doesNotMatch(campaign, /campaignDetailMetricSources/);
assert.doesNotMatch(campaign, /campaignDetailCaptureState/);
assert.match(html, /id="campaign-brief-blocks"/);
assert.match(html, /id="campaign-brief-attachment-file"/);
assert.match(html, /id="campaign-brief-ai-extract"/);
assert.match(html, /id="content-submission-file"/);
assert.match(campaign, /extractBriefWithAi/);
assert.match(campaign, /campaignDetailBriefAiAppendDraft/);
assert.match(assistant, /最近内容分析完成/);
assert.doesNotMatch(assistant, /不保证每次接口都成功或每条都能补齐发布时间/);
assert.doesNotMatch(assistant, /不会额外打开 30 个 Shorts 页/);

console.log("batch9 UI contract tests passed");
