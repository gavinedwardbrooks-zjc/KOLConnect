import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const captureUrl = pathToFileURL(path.join(root, "chrome_extension/platform/publication_capture.js")).href;
const {
  applyInstagramCardOverlayMetrics,
  collectInstagramProfileUsername,
  collectInstagramReelCardOverlayPage,
  collectPublicationPage,
  ensureInstagramReelsGrid,
  isInstagramProfileReelsUrl,
  mergeInstagramProfileGridMetrics,
} = await import(captureUrl);

function overlayCapture() {
  return {
    capture_status: "partial",
    metrics: {
      views: { value: null, source: "missing", confidence: "low", missing_reason: "not_exposed" },
      likes: { value: 6488, source: "instagram_page_script", confidence: "high", missing_reason: "" },
      comments: { value: 28, source: "instagram_page_script", confidence: "high", missing_reason: "" },
      shares: { value: null, source: "missing", confidence: "low", missing_reason: "not_exposed" },
    },
    diagnostic: {},
  };
}

test("injected grid helpers stay self-contained", () => {
  for (const fn of [collectInstagramReelCardOverlayPage, collectInstagramProfileUsername, ensureInstagramReelsGrid]) {
    const source = fn.toString();
    assert.doesNotMatch(source, /\bparseInstagramGridOverlayMetrics\b/);
    assert.doesNotMatch(source, /\binstagramUsernameFromUrl\b/);
    assert.doesNotMatch(source, /\bisInstagramProfileReelsUrl\b/);
    assert.doesNotMatch(source, /\binstagramGridCardLinkSelector\b/);
    vm.runInNewContext(`(${source})`, { document: { querySelector() { return null; }, querySelectorAll() { return []; } } });
  }
});

test("grid overlay reads /p/ links and same shortcode only", () => {
  const doc = {
    querySelectorAll(selector) {
      assert.match(String(selector), /\/p\//);
      return [
        { href: "https://www.instagram.com/p/OTHER123/", parentElement: null, innerText: "11.8万 / 10 / 1", querySelectorAll: () => [] },
        {
          href: "https://www.instagram.com/p/DfpTwF9hRBP/",
          parentElement: null,
          innerText: "9.2万 / 6488 / 28",
          querySelectorAll: () => [],
          dispatchEvent() {},
        },
      ];
    },
  };
  const overlay = collectInstagramReelCardOverlayPage("DfpTwF9hRBP", doc);
  assert.equal(overlay.shortcode, "DfpTwF9hRBP");
  assert.match(overlay.href, /DfpTwF9hRBP/);
  const applied = applyInstagramCardOverlayMetrics(overlayCapture(), overlay);
  assert.equal(applied.metrics.views.value, 92000);
  assert.equal(applied.metrics.views.source, "reel_card_overlay_triple");
  assert.equal(applied.metrics.likes.value, 6488);
  assert.equal(applied.metrics.likes.confidence, "high");
  assert.equal(applied.metrics.likes.source, "instagram_page_script");
});

test("profile homepage tabs are not reused; a /reels/ tab is opened instead", async () => {
  const capture = overlayCapture();
  const created = [];
  const removed = [];
  const overlay = { shortcode: "DfpTwF9hRBP", href: "https://www.instagram.com/reel/DfpTwF9hRBP/", overlay_text: "9.2万 / 6488 / 28" };
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func, args, target }) => {
        if (func.name === "collectInstagramProfileUsername" || String(func).includes("og:url")) {
          return [{ result: "creator" }];
        }
        if (func.name === "ensureInstagramReelsGrid" || String(func).includes("role=\"tab\"")) {
          return [{ result: { state: "ready", href: "https://www.instagram.com/creator/reels/", has_cards: true } }];
        }
        if (target.tabId === 99) return [{ result: overlay }];
        return [{ result: null }];
      },
    },
    tabs: {
      query: async () => [{ id: 8, url: "https://www.instagram.com/creator/", status: "complete" }],
      create: async ({ url, active }) => {
        created.push({ url, active });
        return { id: 99, url, status: "complete" };
      },
      get: async (id) => ({ id, status: "complete", url: "https://www.instagram.com/creator/reels/" }),
      update: async () => ({}),
      remove: async (id) => { removed.push(id); },
    },
  };
  const opened = await mergeInstagramProfileGridMetrics(
    capture,
    1,
    "https://www.instagram.com/reel/DfpTwF9hRBP/",
    { platform: "Instagram", video_id: "DfpTwF9hRBP" },
    { timeoutMs: 1000, pollMs: 200 },
  );
  assert.equal(created.length, 1);
  assert.equal(created[0].url, "https://www.instagram.com/creator/reels/");
  assert.equal(created[0].active, false);
  assert.equal(opened.metrics.views.value, 92000);
  assert.equal(opened.diagnostic.instagram_profile_grid, "opened");
  assert.deepEqual(removed, [99]);
  delete globalThis.chrome;
});

test("a redirected profile homepage is steered back to the Reels grid before read", async () => {
  const capture = overlayCapture();
  const updates = [];
  const ensures = [];
  const overlay = { shortcode: "DfpTwF9hRBP", href: "https://www.instagram.com/reel/DfpTwF9hRBP/", overlay_text: "9.2万 / 6488 / 28" };
  let tabUrl = "https://www.instagram.com/creator/";
  let overlayReady = false;
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ func, target }) => {
        if (func.name === "collectInstagramProfileUsername" || String(func).includes("og:url")) {
          return [{ result: "creator" }];
        }
        if (func.name === "ensureInstagramReelsGrid" || String(func).includes("role=\"tab\"")) {
          ensures.push(target.tabId);
          tabUrl = "https://www.instagram.com/creator/reels/";
          overlayReady = true;
          return [{ result: { state: "clicked", href: tabUrl, has_cards: true } }];
        }
        if (target.tabId === 77 && overlayReady) return [{ result: overlay }];
        return [{ result: null }];
      },
    },
    tabs: {
      query: async () => [],
      create: async ({ url, active }) => ({ id: 77, url, status: "complete", active }),
      get: async (id) => ({ id, status: "complete", url: tabUrl }),
      update: async (id, change) => {
        updates.push({ id, ...change });
        if (change.url) tabUrl = change.url;
      },
      remove: async () => {},
    },
  };
  const opened = await mergeInstagramProfileGridMetrics(
    capture,
    1,
    "https://www.instagram.com/reel/DfpTwF9hRBP/",
    { platform: "Instagram", video_id: "DfpTwF9hRBP" },
    { timeoutMs: 1000, pollMs: 200 },
  );
  assert.ok(ensures.includes(77));
  assert.equal(opened.metrics.views.value, 92000);
  assert.equal(opened.metrics.views.source, "reel_card_overlay_triple");
  assert.equal(opened.metrics.likes.source, "instagram_page_script");
  assert.equal(opened.diagnostic.instagram_profile_grid, "opened");
  delete globalThis.chrome;
});

test("ensureInstagramReelsGrid clicks the profile Reels tab and stays self-contained", () => {
  const clicks = [];
  const result = ensureInstagramReelsGrid("creator", {
    querySelector: () => null,
    querySelectorAll(selector) {
      if (String(selector).includes('role="tab"') || String(selector).includes("a[href]")) {
        return [{
          href: "https://www.instagram.com/creator/reels/",
          getAttribute() { return this.href; },
          click() { clicks.push(this.href); },
        }];
      }
      return [];
    },
  }, { location: { href: "https://www.instagram.com/creator/" } });
  assert.equal(result.state, "clicked");
  assert.deepEqual(clicks, ["https://www.instagram.com/creator/reels/"]);
  assert.equal(isInstagramProfileReelsUrl("https://www.instagram.com/creator/reels/", "creator"), true);
});

test("grid fill still refuses VPH and does not override high official views", () => {
  const official = {
    metrics: {
      views: { value: 340000, source: "structured_data", confidence: "high", missing_reason: "" },
      likes: { value: 6488, source: "instagram_page_script", confidence: "high", missing_reason: "" },
      comments: { value: 28, source: "instagram_page_script", confidence: "high", missing_reason: "" },
    },
  };
  const vph = applyInstagramCardOverlayMetrics(overlayCapture(), { overlay_text: "685.5 VPH" });
  assert.equal(vph.metrics.views.value, null);
  const kept = applyInstagramCardOverlayMetrics(official, { overlay_text: "9.2万 / 1663 / 7" });
  assert.equal(kept.metrics.views.value, 340000);
  assert.equal(kept.metrics.views.source, "structured_data");
});

test("collectPublicationPage remains injectable and ignores missing shares", () => {
  const source = collectPublicationPage.toString();
  assert.doesNotMatch(source, /\bcountCorePublicationMetrics\b/);
  const fn = vm.runInNewContext(`(${source})`, {});
  const instagram = fn(
    { platform: "Instagram", video_id: "ABC" },
    { __additionalDataLoaded: { media: { shortcode: "ABC", video_view_count: 20, edge_media_preview_like: { count: 4 }, edge_media_to_comment: { count: 1 } } } },
    { querySelectorAll: () => [] },
  );
  assert.equal(instagram.capture_status, "success");
  assert.equal(instagram.metrics.shares.value, null);
});
