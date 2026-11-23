import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const captureUrl = pathToFileURL(path.join(root, "chrome_extension/platform/publication_capture.js")).href;
const instagramUrl = pathToFileURL(path.join(root, "chrome_extension/platform/instagram.js")).href;
const {
  collectInstagramReelCardOverlayPage,
  collectInstagramProfileUsername,
  collectPublicationPage,
  ensureInstagramReelsGrid,
  hoverInstagramReelCard,
  mergeInstagramOpenGridMetrics,
  mergeInstagramProfileGridMetrics,
} = await import(captureUrl);
const {
  discoverInstagramReels,
  isReservedInstagramShortcode,
  isUsableInstagramContentItem,
} = await import(instagramUrl);

function overlayCapture() {
  return {
    capture_status: "partial",
    metrics: {
      views: { value: null, source: "missing", confidence: "low", missing_reason: "not_exposed" },
      likes: { value: 6491, source: "instagram_page_script", confidence: "high", missing_reason: "" },
      comments: { value: 28, source: "instagram_page_script", confidence: "high", missing_reason: "" },
      shares: { value: null, source: "missing", confidence: "low", missing_reason: "not_exposed" },
    },
    diagnostic: {},
  };
}

test("reserved UI identifiers such as reelsTab are not treated as shortcodes", () => {
  assert.equal(isReservedInstagramShortcode("reelsTab"), true);
  assert.equal(isReservedInstagramShortcode("reels"), true);
  assert.equal(isReservedInstagramShortcode("DfpTwF9hRBP"), false);
  assert.equal(isUsableInstagramContentItem({
    video_id: "reelsTab",
    video_url: "https://www.instagram.com/reel/reelsTab/",
    likes: 1800985,
  }, "duda"), false);
  assert.equal(isUsableInstagramContentItem({
    video_id: "DfpTwF9hRBP",
    video_url: "https://www.instagram.com/reel/DfpTwF9hRBP/",
    creator_username: "other.creator",
  }, "duda"), false);
  assert.equal(isUsableInstagramContentItem({
    video_id: "DfpTwF9hRBP",
    video_url: "https://www.instagram.com/reel/DfpTwF9hRBP/",
    creator_username: "duda",
  }, "duda"), true);
});

test("discoverInstagramReels drops reelsTab navigation nodes and keeps the real shortcode", () => {
  const document = {
    querySelectorAll(selector) {
      if (String(selector).includes("script")) return [{
        type: "application/json",
        textContent: JSON.stringify({
          shortcode: "reelsTab",
          is_video: true,
          like_count: 1800985,
          comment_count: 19071,
          taken_at: 1795123200,
        }),
      }];
      if (String(selector).includes("/reel")) {
        return [
          { href: "https://www.instagram.com/duda/reels/", getAttribute() { return this.href; }, parentElement: null, querySelector() { return null; }, querySelectorAll() { return []; }, getAttribute() { return this.href; } },
          {
            href: "https://www.instagram.com/reel/DfpTwF9hRBP/",
            getAttribute(name) { return name === "href" ? this.href : ""; },
            parentElement: null,
            innerText: "15.9万 / 6491 / 28",
            querySelector() { return null; },
            querySelectorAll() { return []; },
          },
        ];
      }
      return [];
    },
  };
  const sandbox = { window: {}, document, JSON, Map, Boolean, String, Date, Number };
  const discovered = vm.runInNewContext(`(${discoverInstagramReels.toString()})()`, sandbox);
  const ids = discovered.map((item) => item.video_id);
  assert.ok(ids.includes("DfpTwF9hRBP"));
  assert.ok(!ids.includes("reelsTab"));
});

test("open-grid fill can read the current Reels tab after a same-tab jump", async () => {
  const overlay = { shortcode: "DfpTwF9hRBP", href: "https://www.instagram.com/reel/DfpTwF9hRBP/", overlay_text: "15.9万 / 6491 / 28" };
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func, target }) => {
        if (target.tabId !== 3) return [{ result: null }];
        if (func.name === "hoverInstagramReelCard") return [{ result: { hovered: true } }];
        return [{ result: overlay }];
      },
    },
    tabs: {
      query: async () => [{ id: 3, url: "https://www.instagram.com/duda/reels/", status: "complete" }],
    },
  };
  const merged = await mergeInstagramOpenGridMetrics(
    overlayCapture(),
    3,
    { platform: "Instagram", video_id: "DfpTwF9hRBP" },
  );
  assert.equal(merged.metrics.views.value, 159000);
  assert.equal(merged.metrics.likes.value, 6491);
  assert.equal(merged.metrics.likes.source, "instagram_page_script");
  delete globalThis.chrome;
});

test("profile grid reuses the current Reels tab and does not open another", async () => {
  const created = [];
  const overlay = { shortcode: "DfpTwF9hRBP", href: "https://www.instagram.com/reel/DfpTwF9hRBP/", overlay_text: "15.9万 / 6491 / 28" };
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func, target }) => {
        if (func.name === "collectInstagramProfileUsername" || String(func).includes("og:url")) {
          return [{ result: "duda" }];
        }
        if (target.tabId === 3) {
          if (func.name === "hoverInstagramReelCard") return [{ result: { hovered: true } }];
          return [{ result: overlay }];
        }
        return [{ result: null }];
      },
    },
    tabs: {
      query: async () => [{ id: 3, url: "https://www.instagram.com/duda/reels/", status: "complete" }],
      get: async (id) => ({ id, url: "https://www.instagram.com/duda/reels/", status: "complete" }),
      create: async ({ url }) => { created.push(url); return { id: 99, url }; },
      update: async () => ({}),
      remove: async () => {},
    },
  };
  const merged = await mergeInstagramProfileGridMetrics(
    overlayCapture(),
    3,
    "https://www.instagram.com/reel/DfpTwF9hRBP/",
    { platform: "Instagram", video_id: "DfpTwF9hRBP" },
    { timeoutMs: 800, pollMs: 50, },
  );
  // collectOverlayFromTab waits 150ms after hover; keep this test's timeout above that.
  assert.equal(created.length, 0);
  assert.equal(merged.metrics.views.value, 159000);
  assert.equal(merged.diagnostic.instagram_profile_grid, "current");
  delete globalThis.chrome;
});

test("an already-open Reels tab is polled instead of giving up after one empty read", async () => {
  let reads = 0;
  const overlay = { shortcode: "DfpTwF9hRBP", href: "https://www.instagram.com/reel/DfpTwF9hRBP/", overlay_text: "15.9万 / 6491 / 28" };
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func, target }) => {
        if (func.name === "collectInstagramProfileUsername" || String(func).includes("og:url")) {
          return [{ result: "duda" }];
        }
        if (func.name === "hoverInstagramReelCard") return [{ result: { hovered: true } }];
        if (target.tabId === 8) {
          reads += 1;
          return [{ result: reads >= 2 ? overlay : null }];
        }
        return [{ result: null }];
      },
    },
    tabs: {
      query: async () => [{ id: 8, url: "https://www.instagram.com/duda/reels/", status: "complete" }],
      get: async (id) => ({ id, url: "https://www.instagram.com/reel/DfpTwF9hRBP/", status: "complete" }),
      create: async () => { throw new Error("should not open another tab while a Reels grid is already available"); },
      update: async () => ({}),
      remove: async () => {},
    },
  };
  const merged = await mergeInstagramProfileGridMetrics(
    overlayCapture(),
    1,
    "https://www.instagram.com/reel/DfpTwF9hRBP/",
    { platform: "Instagram", video_id: "DfpTwF9hRBP" },
    { timeoutMs: 1200, pollMs: 50 },
  );
  assert.ok(reads >= 2);
  assert.equal(merged.metrics.views.value, 159000);
  assert.equal(merged.diagnostic.instagram_profile_grid, "reused");
  delete globalThis.chrome;
});

test("eighth and ninth batch injection contracts stay intact", () => {
  for (const fn of [collectInstagramReelCardOverlayPage, collectInstagramProfileUsername, ensureInstagramReelsGrid, hoverInstagramReelCard, collectPublicationPage]) {
    const source = fn.toString();
    assert.doesNotMatch(source, /\bcountCorePublicationMetrics\b/);
    assert.doesNotMatch(source, /\bparseInstagramGridOverlayMetrics\b/);
    assert.doesNotMatch(source, /\binstagramUsernameFromUrl\b/);
    vm.runInNewContext(`(${source})`, { document: { querySelector() { return null; }, querySelectorAll() { return []; } } });
  }
  const source = collectPublicationPage.toString();
  assert.match(source, /mouseover/);
  assert.match(source, /aria-label/);
});
