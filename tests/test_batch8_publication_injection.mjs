import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const moduleUrl = pathToFileURL(path.join(root, "chrome_extension/platform/publication_capture.js")).href;
const { collectPublicationPage } = await import(moduleUrl);

function isolatedCollect(target, pageRoot, doc) {
  const sandbox = {
    Date, Object, String, Number, Boolean, Array, Set, Map, RegExp, JSON, Math,
    console, globalThis: {},
  };
  sandbox.globalThis = sandbox;
  const fn = vm.runInNewContext(`(${collectPublicationPage.toString()})`, sandbox);
  return fn(target, pageRoot, doc);
}

test("collectPublicationPage source does not close over module helpers", () => {
  const source = collectPublicationPage.toString();
  assert.doesNotMatch(source, /\bcountCorePublicationMetrics\b/);
  assert.doesNotMatch(source, /\bcaptureStatusFromPublicationMetrics\b/);
  assert.doesNotMatch(source, /\bisPresentPublicationMetric\b/);
  assert.doesNotMatch(source, /\bCORE_PUBLICATION_METRICS\b/);
});

test("injected collectPublicationPage still judges success from views, likes, and comments only", () => {
  const instagram = isolatedCollect(
    { platform: "Instagram", video_id: "ABC" },
    { __additionalDataLoaded: { media: { shortcode: "ABC", video_view_count: 20, edge_media_preview_like: { count: 4 }, edge_media_to_comment: { count: 1 } } } },
    { querySelectorAll: () => [] },
  );
  assert.equal(instagram.capture_status, "success");
  assert.equal(instagram.metrics.shares.value, null);

  const partial = isolatedCollect(
    { platform: "Instagram", video_id: "ABC" },
    { __additionalDataLoaded: { media: { shortcode: "ABC", edge_media_preview_like: { count: 4 }, edge_media_to_comment: { count: 1 } } } },
    { querySelectorAll: () => [] },
  );
  assert.equal(partial.capture_status, "partial");
  assert.equal(partial.metrics.views.value, null);
  assert.equal(partial.metrics.likes.value, 4);
  assert.equal(partial.metrics.comments.value, 1);

  const sharesOnly = isolatedCollect(
    { platform: "TikTok", video_id: "100" },
    { SIGI_STATE: { ItemModule: { 100: { id: "100", stats: { shareCount: 40 } } } } },
    { querySelectorAll: () => [] },
  );
  assert.equal(sharesOnly.capture_status, "insufficient");
  assert.equal(sharesOnly.metrics.shares.value, 40);
  assert.equal(sharesOnly.metrics.views.value, null);
  assert.equal(sharesOnly.metrics.likes.value, null);
  assert.equal(sharesOnly.metrics.comments.value, null);
});
