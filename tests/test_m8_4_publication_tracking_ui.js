"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "webapp", "index.html"), "utf8");
const page = fs.readFileSync(path.join(root, "webapp", "pages", "campaign-detail.js"), "utf8");

assert.match(html, /id="campaign-publication-performance-list"/);
assert.match(html, /id="campaign-publications-refresh-all"/);
assert.match(html, /发布内容表现/);
assert.match(page, /hydrateLatestPublicationObservations/);
assert.match(page, /campaignPerformance\?\.publications/);
assert.match(page, /publications\/\$\{encodeURIComponent\(publicationId\)\}\/refresh/);
assert.match(page, /campaigns\/\$\{encodeURIComponent\(campaignId\)\}\/publication-capture-batches/);
assert.match(page, /X-KOLConnect-Publication-Capture-CSRF/);
assert.match(page, /schedulePublicationBatchPoll/);
assert.match(page, /value === null \|\| value === undefined \|\| value === ""\) return "—"/);
assert.match(page, /result\.status === "SUCCESS"/);
assert.match(html, /用 Chrome 插件批量采集/);
assert.doesNotMatch(html, /一键更新全部视频/);
assert.doesNotMatch(page, /暂不可刷新：\{reason\}/);
assert.match(page, /refreshUnavailableMessage/);
assert.match(page, /campaignDetailTikTokRefreshUnavailable/);
assert.doesNotMatch(page, /TIKTOK_DEFERRED.{0,40}campaignDetailRefreshUnavailable|campaignDetailRefreshUnavailable[^\n]{0,80}TIKTOK_DEFERRED/);
assert.doesNotMatch(html, /TIKTOK_DEFERRED/);
assert.doesNotMatch(html, /publication-performance-chart/);
assert.doesNotMatch(page, /setInterval\s*\(/);

console.log("M8.4 publication tracking UI tests passed");
