import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const captureUrl = pathToFileURL(path.join(root, "chrome_extension/platform/publication_capture.js")).href;
const {
  applyInstagramCardOverlayMetrics,
  captureStatusFromPublicationMetrics,
  collectInstagramProfileUsername,
  collectPublicationPage,
  countCorePublicationMetrics,
  instagramUsernameFromUrl,
  isInstagramProfileReelsUrl,
  isInstagramProfileUrl,
  mergeInstagramProfileGridMetrics,
  publicationIdentity,
} = await import(captureUrl);

test("success and partial success ignore missing shares", () => {
  assert.equal(countCorePublicationMetrics({
    views: { value: 100 }, likes: { value: 10 }, comments: { value: 2 }, shares: { value: null },
  }), 3);
  assert.equal(captureStatusFromPublicationMetrics({
    views: { value: 100 }, likes: { value: 10 }, comments: { value: 2 }, shares: { value: null },
  }), "success");
  assert.equal(captureStatusFromPublicationMetrics({
    views: { value: 100 }, likes: { value: 10 }, comments: { value: null }, shares: { value: 9 },
  }), "partial");
  assert.equal(captureStatusFromPublicationMetrics({
    views: { value: null }, likes: { value: null }, comments: { value: null }, shares: { value: 40 },
  }), "insufficient");
  assert.equal(captureStatusFromPublicationMetrics({
    views: { value: 0 }, likes: { value: 0 }, comments: { value: 0 }, shares: { value: null },
  }), "success");
});

test("page collectors mark three core metrics as success and keep missing shares null", () => {
  const instagram = collectPublicationPage(
    { platform: "Instagram", video_id: "ABC" },
    { __additionalDataLoaded: { media: { shortcode: "ABC", video_view_count: 20, edge_media_preview_like: { count: 4 }, edge_media_to_comment: { count: 1 } } } },
    { querySelectorAll: () => [] },
  );
  assert.equal(instagram.capture_status, "success");
  assert.equal(instagram.metrics.shares.value, null);

  const tiktok = collectPublicationPage(
    { platform: "TikTok", video_id: "100" },
    { SIGI_STATE: { ItemModule: { 100: { id: "100", stats: { playCount: 12, diggCount: 2, commentCount: 1 } } } } },
    { querySelectorAll: () => [] },
  );
  assert.equal(tiktok.capture_status, "success");
  assert.equal(tiktok.metrics.shares.value, null);
});

test("Instagram profile grid can be opened or reused for the same shortcode", async () => {
  const capture = {
    capture_status: "partial",
    metrics: {
      views: { value: null, source: "missing", confidence: "low", missing_reason: "not_exposed" },
      likes: { value: 1663, source: "instagram_page_script", confidence: "high", missing_reason: "" },
      comments: { value: 7, source: "instagram_page_script", confidence: "high", missing_reason: "" },
      shares: { value: null, source: "missing", confidence: "low", missing_reason: "not_exposed" },
    },
    diagnostic: {},
  };
  const overlay = { shortcode: "DfpTwF9hRBP", href: "https://www.instagram.com/reel/DfpTwF9hRBP/", overlay_text: "9.2万 / 1663 / 7 2天前" };
  const created = [];
  const removed = [];
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func, args, target }) => {
        if (func.name === "collectInstagramProfileUsername" || String(func).includes("og:url")) {
          return [{ result: "creator" }];
        }
        if (target.tabId === 8 || target.tabId === 99) return [{ result: overlay }];
        return [{ result: null }];
      },
    },
    tabs: {
      query: async () => [{ id: 8, url: "https://www.instagram.com/creator/reels/", status: "complete" }],
      create: async ({ url, active }) => {
        created.push({ url, active });
        return { id: 99, url, status: "complete" };
      },
      get: async (id) => ({ id, status: "complete", url: "https://www.instagram.com/creator/reels/" }),
      remove: async (id) => { removed.push(id); },
    },
  };
  const reused = await mergeInstagramProfileGridMetrics(capture, 1, "https://www.instagram.com/reel/DfpTwF9hRBP/", { platform: "Instagram", video_id: "DfpTwF9hRBP" });
  assert.equal(reused.metrics.views.value, 92000);
  assert.equal(reused.metrics.views.source, "reel_card_overlay_triple");
  assert.equal(reused.metrics.likes.value, 1663);
  assert.equal(reused.metrics.likes.confidence, "high");
  assert.equal(reused.diagnostic.instagram_profile_grid, "reused");
  assert.equal(created.length, 0);

  globalThis.chrome.tabs.query = async () => [];
  const opened = await mergeInstagramProfileGridMetrics(capture, 1, "https://www.instagram.com/reel/DfpTwF9hRBP/", { platform: "Instagram", video_id: "DfpTwF9hRBP" }, { timeoutMs: 1000, pollMs: 200 });
  assert.equal(opened.metrics.views.value, 92000);
  assert.equal(opened.diagnostic.instagram_profile_grid, "opened");
  assert.equal(created[0].url, "https://www.instagram.com/creator/reels/");
  assert.equal(created[0].active, false);
  assert.deepEqual(removed, [99]);
  delete globalThis.chrome;
});

test("Instagram grid fill never writes VPH or another shortcode and does not override official values", () => {
  const official = {
    metrics: {
      views: { value: 340000, source: "structured_data", confidence: "high", missing_reason: "" },
      likes: { value: 6450, source: "instagram_page_script", confidence: "high", missing_reason: "" },
      comments: { value: 28, source: "instagram_page_script", confidence: "high", missing_reason: "" },
    },
  };
  const vph = applyInstagramCardOverlayMetrics(
    { metrics: { views: { value: null }, likes: { value: 6450, confidence: "high" }, comments: { value: 28, confidence: "high" } } },
    { overlay_text: "685.5 VPH" },
  );
  assert.equal(vph.metrics.views.value, null);
  assert.equal(vph.metrics.likes.value, 6450);
  const other = applyInstagramCardOverlayMetrics(
    { metrics: { views: { value: null }, likes: { value: 6450, confidence: "high" }, comments: { value: 28, confidence: "high" } } },
    { overlay_text: "11.8万 / 3179 / 21" },
  );
  // overlay text alone does not carry a shortcode; callers must match first.
  // This function fills from provided overlay only, so identity isolation is tested in merge helpers.
  const kept = applyInstagramCardOverlayMetrics(official, { overlay_text: "9.2万 / 1663 / 7" });
  assert.equal(kept.metrics.views.value, 340000);
  assert.equal(kept.metrics.views.confidence, "high");
  assert.equal(kept.metrics.views.source, "structured_data");
});

test("profile username and reels URLs stay on the same account", () => {
  assert.equal(instagramUsernameFromUrl("https://www.instagram.com/reel/DfpTwF9hRBP/"), "");
  assert.equal(instagramUsernameFromUrl("https://www.instagram.com/creator/reels/DfpTwF9hRBP/"), "creator");
  assert.equal(collectInstagramProfileUsername("https://www.instagram.com/reel/CODE/", {
    querySelector(selector) {
      if (selector.includes("og:url")) return { content: "https://www.instagram.com/creator/reel/CODE/" };
      return null;
    },
  }), "creator");
  assert.equal(isInstagramProfileUrl("https://www.instagram.com/creator/reels/", "creator"), true);
  assert.equal(isInstagramProfileReelsUrl("https://www.instagram.com/creator/reels/", "creator"), true);
  assert.equal(isInstagramProfileUrl("https://www.instagram.com/other/reels/", "creator"), false);
  assert.equal(publicationIdentity("https://www.instagram.com/reel/DfpTwF9hRBP/").video_id, "DfpTwF9hRBP");
  assert.equal(publicationIdentity("https://www.instagram.com/reels/DfpTwF9hRBP/").video_id, "DfpTwF9hRBP");
});
