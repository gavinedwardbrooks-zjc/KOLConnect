import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const Protocol = require("../chrome_extension/capture/passive_capture_protocol.js");
const Main = require("../chrome_extension/capture/passive_capture_main.js");
const Bridge = require("../chrome_extension/content/passive_capture_bridge.js");
const Network = require("../chrome_extension/platform/tiktok_network.js");
const Session = require("../chrome_extension/capture/tiktok_capture_session.js");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { collectPublicationFromTab, collectPublicationPage, publicationIdentity } = await import(
  pathToFileURL(path.join(root, "chrome_extension/platform/publication_capture.js")).href
);
const fixture = JSON.parse(readFileSync(new URL("./fixtures/tiktok/video_detail_universal_data.json", import.meta.url), "utf8"));
const VIDEO_ID = fixture.__DEFAULT_SCOPE__["webapp.video-detail"].itemInfo.itemStruct.id;
const PAGE_URL = `https://www.tiktok.com/@fixture_creator/video/${VIDEO_ID}`;

function hydrationDocument(data = fixture) {
  return {
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementById: (id) => id === "__UNIVERSAL_DATA_FOR_REHYDRATION__"
      ? { textContent: JSON.stringify(data) }
      : null,
  };
}

function missingPageResult() {
  return {
    capture_status: "insufficient",
    safe_error_code: "METRICS_NOT_FOUND",
    metrics: {
      views: { value: null, source: "missing", confidence: "low", missing_reason: "not_exposed" },
      likes: { value: null, source: "missing", confidence: "low", missing_reason: "not_exposed" },
      comments: { value: null, source: "missing", confidence: "low", missing_reason: "not_exposed" },
      shares: { value: null, source: "missing", confidence: "low", missing_reason: "not_exposed" },
    },
    diagnostic: { stage: "metrics_not_found" },
  };
}

test("simulated TikTok single-video page hydration is used when item_list is absent", () => {
  const result = collectPublicationPage(
    { platform: "TikTok", video_id: VIDEO_ID },
    {},
    hydrationDocument(),
  );
  assert.equal(result.capture_status, "success", "views, likes, and comments are complete even when shares are missing");
  assert.equal(result.metrics.views.value, 12200);
  assert.equal(result.metrics.likes.value, 1600);
  assert.equal(result.metrics.comments.value, 19);
  assert.equal(result.metrics.shares.value, null);
  assert.equal(result.metrics.shares.missing_reason, "not_exposed");
  assert.equal(result.metrics.views.source, "UNIVERSAL_DATA_SCRIPT.webapp.video-detail");
  assert.equal(result.metrics.views.confidence, "medium");
  assert.equal(result.safe_error_code, "");
});

test("missing TikTok fields stay missing instead of failing the whole single-video capture", () => {
  const data = structuredClone(fixture);
  const item = data.__DEFAULT_SCOPE__["webapp.video-detail"].itemInfo.itemStruct;
  delete item.stats.commentCount;
  delete item.stats.shareCount;
  const result = collectPublicationPage({ platform: "TikTok", video_id: VIDEO_ID }, {}, hydrationDocument(data));
  assert.equal(result.capture_status, "partial");
  assert.equal(result.metrics.views.value, 12200);
  assert.equal(result.metrics.likes.value, 1600);
  assert.equal(result.metrics.comments.value, null);
  assert.equal(result.metrics.shares.value, null);
  assert.notEqual(result.capture_status, "failed");
  assert.notEqual(result.capture_status, "insufficient");
});

test("statsV2 can complete a missing TikTok metric without inventing zeros", () => {
  const data = structuredClone(fixture);
  const item = data.__DEFAULT_SCOPE__["webapp.video-detail"].itemInfo.itemStruct;
  item.statsV2 = { shareCount: "7" };
  const result = collectPublicationPage({ platform: "TikTok", video_id: VIDEO_ID }, {}, hydrationDocument(data));
  assert.equal(result.metrics.shares.value, 7);
  assert.equal(result.capture_status, "success");
  const absentShares = structuredClone(fixture);
  const resultAbsent = collectPublicationPage({ platform: "TikTok", video_id: VIDEO_ID }, {}, hydrationDocument(absentShares));
  assert.equal(resultAbsent.metrics.shares.value, null);
});

test("unrelated embedded videos are not used as evidence for the requested TikTok video", () => {
  const data = structuredClone(fixture);
  data.__DEFAULT_SCOPE__["webapp.video-detail"].itemInfo.itemStruct.id = "999";
  const result = collectPublicationPage({ platform: "TikTok", video_id: VIDEO_ID }, {}, hydrationDocument(data));
  assert.equal(result.capture_status, "insufficient");
  assert.equal(result.metrics.views.value, null);
});

test("collectPublicationFromTab keeps embedded partial metrics when item_list never arrives", async () => {
  const page = collectPublicationPage({ platform: "TikTok", video_id: VIDEO_ID }, {}, hydrationDocument());
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ world }) => world === "MAIN"
        ? [{ result: page }]
        : [{ result: { state: "video_identity_missing" } }],
    },
  };
  const result = await collectPublicationFromTab(1, PAGE_URL, 20);
  assert.equal(result.capture_status, "success", "views, likes, and comments are complete even when shares are missing");
  assert.equal(result.metrics.views.value, 12200);
  assert.equal(result.metrics.shares.value, null);
  assert.equal(result.safe_error_code, "");
  assert.equal(result.diagnostic.passive_state, "video_identity_missing");
  delete globalThis.chrome;
});

test("TikTok single-video capture retries until hydration appears", async () => {
  let mainCalls = 0;
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ world }) => {
        if (world !== "MAIN") return [{ result: { state: "video_identity_missing" } }];
        mainCalls += 1;
        if (mainCalls < 3) return [{ result: missingPageResult() }];
        return [{ result: collectPublicationPage({ platform: "TikTok", video_id: VIDEO_ID }, {}, hydrationDocument()) }];
      },
    },
  };
  const result = await collectPublicationFromTab(1, PAGE_URL, 2000);
  assert.ok(mainCalls >= 3, `expected retries, got ${mainCalls} main-world attempts`);
  assert.equal(result.capture_status, "success", "views, likes, and comments are complete even when shares are missing");
  assert.equal(result.metrics.views.value, 12200);
  assert.equal(result.diagnostic.attempts, mainCalls);
  delete globalThis.chrome;
});

test("late item_detail-style L1 metrics can complete fields after a wait", async () => {
  let isolatedCalls = 0;
  globalThis.chrome = {
    scripting: {
      executeScript: async ({ world }) => {
        if (world === "MAIN") return [{ result: missingPageResult() }];
        isolatedCalls += 1;
        if (isolatedCalls < 2) return [{ result: { state: "video_identity_missing" } }];
        return [{ result: { state: "matched", row: {
          views: { value: 12200, source: "tiktok_item_list_api", confidence: "high" },
          likes: { value: 1600, source: "tiktok_item_list_api", confidence: "high" },
          comments: { value: 19, source: "tiktok_item_list_api", confidence: "high" },
          shares: { value: 7, source: "tiktok_item_list_api", confidence: "high" },
        } } }];
      },
    },
  };
  const result = await collectPublicationFromTab(1, PAGE_URL, 2000);
  assert.ok(isolatedCalls >= 2);
  assert.equal(result.capture_status, "success");
  assert.equal(result.metrics.shares.value, 7);
  assert.equal(result.metrics.views.source, "tiktok_item_list_api");
  delete globalThis.chrome;
});

test("item/detail network payloads are matched, sanitized, and parsed without item_list", () => {
  assert.equal(
    Protocol.matchTikTokEndpoint("https://www.tiktok.com/api/item/detail/?itemId=" + VIDEO_ID, PAGE_URL),
    "tiktok_item_detail",
  );
  assert.equal(
    Protocol.matchTikTokEndpoint("https://www.tiktok.com/api/post/item_list/?secUid=abc", PAGE_URL),
    "tiktok_item_list",
  );
  const raw = {
    itemInfo: {
      itemStruct: fixture.__DEFAULT_SCOPE__["webapp.video-detail"].itemInfo.itemStruct,
    },
  };
  const token = "a".repeat(32);
  const envelope = Protocol.createCaptureEnvelope({
    bridgeToken: token,
    endpointKind: "tiktok_item_detail",
    method: "GET",
    payload: raw,
    profile: "fixture_creator",
    observedAt: "2026-11-21T10:00:01.000Z",
  });
  assert.equal(envelope.pathname, "/api/item/detail/");
  assert.equal(envelope.payload.itemList[0].id, VIDEO_ID);
  assert.equal(envelope.payload.itemList[0].stats.playCount, 12200);
  assert.equal(Protocol.isValidCaptureEnvelope(envelope, token), true);

  const parsed = Network.parseTikTokItemListResponse(envelope.payload);
  assert.equal(parsed.diagnostic.status, "success");
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].video_id, VIDEO_ID);
  assert.equal(parsed.items[0].views.value, 12200);
  assert.equal(parsed.items[0].shares.value, null);

  const session = Session.createSession("fixture_creator");
  session.add(parsed.items, { profile: "fixture_creator", layer: "L1", observedAt: "2026-11-21T10:00:02.000Z" });
  const row = session.snapshot().items[0];
  assert.equal(row.views.value, 12200);
  assert.equal(row.comments.value, 19);
  assert.equal(row.shares.value, null);
});

test("empty item/detail bodies do not fail later hydration and do not invent metrics", () => {
  const empty = Protocol.sanitizeCapturePayload({ statusCode: 0 }, "tiktok_item_detail");
  assert.deepEqual(empty, {});
  const parsed = Network.parseTikTokItemListResponse(empty);
  assert.equal(parsed.diagnostic.status, "invalid_payload");
  assert.equal(parsed.items.length, 0);
});

test("item/detail envelopes reach the isolated bridge parser", () => {
  const target = {
    location: { href: PAGE_URL, origin: "https://www.tiktok.com" },
    listeners: [],
    addEventListener(type, listener) { if (type === "message") target.listeners.push(listener); },
  };
  const token = "b".repeat(32);
  const bridge = Bridge.installIsolatedBridge(target, Protocol, Network, token);
  const received = [];
  bridge.subscribeItemList((parsed) => received.push(parsed));
  const envelope = Protocol.createCaptureEnvelope({
    bridgeToken: token,
    endpointKind: "tiktok_item_detail",
    method: "GET",
    payload: { itemInfo: { itemStruct: fixture.__DEFAULT_SCOPE__["webapp.video-detail"].itemInfo.itemStruct } },
    profile: "fixture_creator",
    observedAt: "2026-11-21T10:00:01.000Z",
  });
  for (const listener of target.listeners) {
    listener({ source: target, origin: target.location.origin, data: envelope });
  }
  assert.equal(received.length, 1);
  assert.equal(received[0].items[0].video_id, VIDEO_ID);
  assert.equal(received[0].items[0].views.value, 12200);
});

test("item/detail is counted separately from profile item_list intercepts", () => {
  const calls = [];
  const target = {
    location: { href: PAGE_URL, origin: "https://www.tiktok.com" },
    crypto: { getRandomValues: (bytes) => bytes.fill(1) },
    fetch: async (url) => {
      calls.push(url);
      return { ok: true, headers: { get: () => null }, url, clone() { return { json: async () => ({ itemInfo: { itemStruct: fixture.__DEFAULT_SCOPE__["webapp.video-detail"].itemInfo.itemStruct } }) }; } };
    },
  };
  assert.equal(Main.installMainWorldCapture(target, Protocol), true);
  return target.fetch("https://www.tiktok.com/api/item/detail/?itemId=" + VIDEO_ID).then(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    const diagnostics = target.KOLConnectPassiveCaptureControl.diagnostics();
    assert.equal(diagnostics.matched_families.tiktok_item_detail, 1);
    assert.equal(diagnostics.matched_families.tiktok_item_list, 0);
  });
});

test("YouTube Shorts identity stays off the TikTok capture path", () => {
  const shortsUrl = "https://www.youtube.com/shorts/KOW-QMg-Ie0";
  assert.deepEqual(publicationIdentity(shortsUrl), { platform: "YouTube", video_id: "KOW-QMg-Ie0" });
  assert.equal(publicationIdentity("https://www.youtube.com/@creator/shorts"), null);
  assert.equal(Protocol.profileUsername(shortsUrl), "");
  assert.equal(Protocol.matchTikTokEndpoint(shortsUrl, shortsUrl), null);
  assert.equal(Protocol.matchTikTokEndpoint("https://www.youtube.com/api/post/item_list/", shortsUrl), null);
  assert.deepEqual(publicationIdentity(PAGE_URL), { platform: "TikTok", video_id: VIDEO_ID });
  assert.notEqual(publicationIdentity(PAGE_URL).platform, "YouTube");
});

test("YouTube Shorts collector stays isolated from TikTok capture modules", () => {
  const youtube = readFileSync(path.join(root, "chrome_extension/platform/youtube.js"), "utf8");
  const tiktok = readFileSync(path.join(root, "chrome_extension/platform/tiktok.js"), "utf8");
  const publication = readFileSync(path.join(root, "chrome_extension/platform/publication_capture.js"), "utf8");
  assert.doesNotMatch(youtube, /tiktok_item_list|tiktok_item_detail|SIGI_STATE|KOLConnectTikTok|__UNIVERSAL_DATA_FOR_REHYDRATION__/);
  assert.doesNotMatch(tiktok, /shortsLockupViewModel|reelWatchEndpoint/);
  assert.match(publication, /platform === "TikTok"/);
  assert.match(publication, /platform === "YouTube"/);
});
