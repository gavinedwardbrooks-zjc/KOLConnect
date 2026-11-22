import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  finalizeContentAnalysis,
  inferSourceOrderNewestFirst,
  normalizeContentRange,
} from "../chrome_extension/core/content_analysis.js";

const root = new URL("../", import.meta.url);
const assistantDataSource = readFileSync(new URL("chrome_extension/core/assistant_data.js", root), "utf8");
const context = { globalThis: {}, Date, Number, Set };
const vm = await import("node:vm");
vm.createContext(context);
vm.runInContext(assistantDataSource, context);
const { selectContents } = context.globalThis.KOLConnectAssistantData;

const now = Date.parse("2026-11-08T00:00:00Z");
const metric = (value) => ({ value });
const contents = Array.from({ length: 32 }, (_, index) => ({
  video_id: `video-${index}`,
  is_pinned: index === 0,
  published_at: metric(new Date(now - index * 86_400_000).toISOString()),
  views: metric(index === 2 ? 0 : 100 + index),
  likes: metric(10 + index),
  comments: metric(1),
}));

const sevenItems = selectContents(contents, { range: "items:7", excludePinned: true, now });
const thirtyItems = selectContents(contents, { range: "items:30", excludePinned: true, now });
const sevenDays = selectContents(contents, { range: "days:7", excludePinned: true, now });
const thirtyDays = selectContents(contents, { range: "days:30", excludePinned: true, now });
assert.equal(sevenItems.items.length, 7);
assert.equal(thirtyItems.items.length, 30);
assert.equal(sevenDays.items.length, 7);
assert.equal(thirtyDays.items.length, 30);
assert.notEqual(sevenItems.metrics.averageViews, thirtyItems.metrics.averageViews);
assert.notEqual(sevenDays.metrics.averageViews, thirtyDays.metrics.averageViews);
assert.equal(sevenItems.items.find((item) => item.video_id === "video-2").views.value, 0);
assert.equal(sevenDays.items.find((item) => item.video_id === "video-2").views.value, 0, "real zero must remain a measured value");
assert.equal(normalizeContentRange("items:7").key, "items:7");
assert.equal(normalizeContentRange("days:30").key, "days:30");

const newestFirst = Array.from({ length: 8 }, (_, index) => ({
  video_id: `ordered-${index}`,
  published_at: new Date(now - index * 86_400_000).toISOString(),
  views: 1000 + index,
  likes: 10,
  comments: 1,
}));
assert.equal(inferSourceOrderNewestFirst(newestFirst), true);
assert.equal(inferSourceOrderNewestFirst([...newestFirst].reverse()), false);
assert.equal(inferSourceOrderNewestFirst([
  { video_id: "pin", is_pinned: true, published_at: new Date(now - 40 * 86_400_000).toISOString() },
  ...newestFirst,
]), true);

const inWindow = Array.from({ length: 40 }, (_, index) => ({
  video_id: `window-${index}`,
  video_url: `https://example.test/window/${index}`,
  published_at: new Date(now - index * 12 * 60 * 60 * 1000).toISOString(),
  views: 500 + index,
  likes: 5,
  comments: 1,
}));
const withBoundary = inWindow.concat([{
  video_id: "window-old",
  video_url: "https://example.test/window/old",
  published_at: new Date(now - 40 * 86_400_000).toISOString(),
  views: 100,
  likes: 5,
  comments: 1,
}]);
const uncappedDays = finalizeContentAnalysis(withBoundary, {
  range: "days:30",
  maximumCount: 30,
  excludePinned: true,
  sourceOrderNewestFirst: true,
  now,
  sourceExhausted: false,
});
assert.equal(uncappedDays.returned_count, 40, "day windows must keep all in-window items, not cap at 30");
assert.equal(uncappedDays.range_coverage.complete, true);
assert.equal(uncappedDays.range_coverage.date_boundary_reached, true);
assert.equal(uncappedDays.average_views, inWindow.reduce((sum, item) => sum + item.views, 0) / inWindow.length);

const tiktokSample = Array.from({ length: 20 }, (_, index) => ({
  video_id: `tiktok-${index}`,
  video_url: `https://www.tiktok.com/@demo/video/${index}`,
  published_at: new Date(now - index * 86_400_000).toISOString(),
  views: 1000 + index,
  likes: 10,
  comments: 1,
}));
const tiktokThirty = finalizeContentAnalysis(tiktokSample, {
  range: "items:30",
  maximumCount: 30,
  excludePinned: true,
  sourceOrderNewestFirst: true,
  sourceExhausted: false,
  sourceLimitReached: true,
  now,
});
assert.equal(tiktokThirty.returned_count, 20);
assert.equal(tiktokThirty.range_coverage.complete, false);
assert.ok(tiktokThirty.range_coverage.reasons.includes("REQUESTED_POST_COUNT_NOT_REACHED"));
assert.ok(tiktokThirty.range_coverage.reasons.includes("SOURCE_LIMIT_REACHED"));

const tiktokDays = finalizeContentAnalysis(newestFirst, {
  range: "days:30",
  maximumCount: 30,
  excludePinned: true,
  sourceOrderNewestFirst: true,
  sourceExhausted: false,
  sourceLimitReached: true,
  now,
});
assert.equal(tiktokDays.range_coverage.complete, false);
assert.ok(tiktokDays.range_coverage.reasons.includes("TIME_BOUNDARY_NOT_PROVEN"));

const assistantSource = readFileSync(new URL("chrome_extension/content/floating_assistant.js", root), "utf8");
assert.match(assistantSource, /最近最多30条/);
assert.match(assistantSource, /覆盖不完整，已获取 \$\{returnedCount\} 条，尚未确认已覆盖满 \$\{days\} 天/);
assert.match(assistantSource, /不能视为已抓全 \$\{targetCount\} 条/);
assert.match(assistantSource, /覆盖不完整，实际获取 \$\{returnedCount\} 条，未达到所选 \$\{targetCount\} 条/);
assert.match(assistantSource, /TikTok 只整理当前页已观察内容，最多 30 条，不会为凑满条数或天数暴力翻页/);
assert.match(assistantSource, /platform === "TikTok"/);
assert.match(assistantSource, /platform === "Instagram"/);
assert.match(assistantSource, /platform === "YouTube"/);
assert.match(assistantSource, /Instagram 会通过已打开页面可用的公开接口分页读取 Reels，最多 50 条/);
assert.match(assistantSource, /YouTube 会从 Videos 与 Shorts 列表分别发现内容，最多整理 30 条/);
assert.match(assistantSource, /不会额外打开 30 个 Shorts 页，也不会为评论再请求评论线程/);
assert.doesNotMatch(assistantSource, /create\("p", "kol-range-hint", "[^"]*TikTok 只整理/);
assert.match(assistantSource, /platform === "TikTok" \? "最近最多30条" : "最近30条"/);
assert.doesNotMatch(assistantSource, /已抓全30条|已抓全 30 条|已覆盖满 30 天/);

const tiktokSource = readFileSync(new URL("chrome_extension/platform/tiktok.js", root), "utf8");
const youtubeSource = readFileSync(new URL("chrome_extension/platform/youtube.js", root), "utf8");
const instagramSource = readFileSync(new URL("chrome_extension/platform/instagram.js", root), "utf8");
assert.match(tiktokSource, /maximumCount: 30/);
assert.match(tiktokSource, /sourceExhausted: false/);
assert.match(tiktokSource, /inferSourceOrderNewestFirst\(state\.items\)/);
assert.doesNotMatch(tiktokSource, /scrollTo|pageDown|simulateScroll|暴力/);
assert.doesNotMatch(tiktokSource, /from "\.\/youtube\.js"/);
assert.doesNotMatch(tiktokSource, /from "\.\/instagram\.js"/);
assert.doesNotMatch(tiktokSource, /shortsLockupViewModel|contentType: "short"/);
assert.match(youtubeSource, /youtubeContentTarget/);
assert.match(youtubeSource, /contentType === "video" \? "videos" : "shorts"/);
assert.match(youtubeSource, /inferSourceOrderNewestFirst\(enriched\.videos\)/);
assert.doesNotMatch(youtubeSource, /from "\.\/tiktok\.js"/);
assert.doesNotMatch(youtubeSource, /from "\.\/instagram\.js"/);
assert.match(instagramSource, /INSTAGRAM_MAX_REELS/);
assert.doesNotMatch(instagramSource, /from "\.\/tiktok\.js"/);
assert.doesNotMatch(instagramSource, /from "\.\/youtube\.js"/);

console.log("Batch 4 content range coverage and Shorts path separation: PASS");
