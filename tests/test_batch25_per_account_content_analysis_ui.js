"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const indexHtml = fs.readFileSync(path.join(root, "webapp/index.html"), "utf8");

class FakeElement {
  constructor(id = "") {
    this.id = id;
    this.dataset = {};
    this.children = [];
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.textContent = "";
    this.value = "";
    this.attributes = {};
    this.parentElement = null;
    this.classList = {
      values: new Set(),
      add: value => this.classList.values.add(value),
      toggle: (value, force) => force
        ? this.classList.values.add(value)
        : this.classList.values.delete(value),
    };
  }
  addEventListener(type, listener) {
    const values = this.listeners.get(type) || new Set();
    values.add(listener);
    this.listeners.set(type, values);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  closest(selector) {
    if (selector === "[data-creator-account-key]" && this.dataset.creatorAccountKey) return this;
    return this.parentElement?.closest(selector) || null;
  }
  async dispatch(type, target = this) {
    const event = { target, preventDefault() {} };
    for (const listener of [...(this.listeners.get(type) || [])]) await listener(event);
  }
}

function definitionValues(element) {
  const result = {};
  for (let index = 0; index < element.children.length; index += 2) {
    const term = element.children[index];
    const value = element.children[index + 1];
    result[term.textContent] = value.children[0]?.textContent || value.textContent;
  }
  return result;
}

function clone(value) { return JSON.parse(JSON.stringify(value)); }


function rowTexts(element) {
  return element.children.map(row => row.children.map(cell => cell.textContent));
}

async function run() {
  const ids = [
    "creator-account-count", "creator-account-options", "creator-account-empty",
    "creator-library-detail-summary", "creator-library-data-meta",
    "creator-library-basic", "creator-library-video-metrics",
    "creator-library-videos", "creator-library-snapshots", "creator-library-snapshots-empty",
    "creator-library-detail-archive",
  ];
  const elements = new Map(ids.map(id => [id, new FakeElement(id)]));
  const document = {
    getElementById(id) { return elements.get(id) || null; },
    querySelectorAll() { return []; },
    createElement() { return new FakeElement(); },
  };
  const youtube = {
    account_id: "account_youtube", creator_id: "creator_v",
    account_uid: "youtube|https://www.youtube.com/@vitor", platform: "YouTube", username: "vitor",
    profile_url: "https://www.youtube.com/@vitor", followers: "11.1M",
  };
  const tiktok = {
    account_id: "account_tiktok", creator_id: "creator_v",
    account_uid: "tiktok|https://www.tiktok.com/@vitor", platform: "TikTok", username: "vitor",
    profile_url: "https://www.tiktok.com/@vitor", followers: "",
  };
  const response = {
    record: { creator_id: "creator_v", creator_name: "Vitor", account_uid: youtube.account_uid, platform: "YouTube" },
    analysis: {
      account_uid: youtube.account_uid,
      video_analysis: { valid_views_count: 30, summary_validation: { maximum_views: 9000, minimum_views: 100 } },
      videos: [{ video_url: "https://www.youtube.com/shorts/legacy", views: 500 }],
    },
    account_analyses: {
      [youtube.account_uid]: {
        account_uid: youtube.account_uid,
        video_analysis: { valid_views_count: 30, summary_validation: { maximum_views: 9000, minimum_views: 100 } },
        videos: [
          { video_url: "https://www.youtube.com/shorts/a", views: 9000 },
          { video_url: "https://www.youtube.com/shorts/b", views: 100 },
        ],
      },
    },
    accounts: [youtube, tiktok],
    snapshots: [
      { account_uid: youtube.account_uid, followers: "11.1M", average_views: 4000, median_views: 3000, captured_at: "2026-12-01T00:00:00Z" },
      { account_uid: "", followers: "1", average_views: 1, median_views: 1, captured_at: "2026-11-01T00:00:00Z" },
    ],
    trend: {}, cooperations: [], cooperation_statistics: {},
  };
  const api = {
    async get(url) {
      if (url.endsWith("/ai-summary") || url.endsWith("/ai-decision")) return { capability: { enabled: false }, decision: null };
      if (url.includes("/historical-performance")) return { cooperation_count: 0 };
      if (url.startsWith("/api/creator-library/")) return clone(response);
      if (url.startsWith("/api/campaigns?")) return { campaigns: [] };
      throw new Error(`Unexpected GET ${url}`);
    },
  };
  let registeredPage = null;
  function resources() {
    const listeners = [];
    return {
      signal: new AbortController().signal,
      createAbortController() { return new AbortController(); },
      listen(target, type, listener) { target.addEventListener(type, listener); listeners.push([target, type, listener]); },
      cleanup() {},
    };
  }
  const window = {
    URL, localStorage: { setItem() {} },
    KOLConnectCreatorCampaignModal: { create() { return { bind() {}, destroy() {}, open() {} }; } },
    KOLConnectCreatorMergeModal: { create() { return { bind() {}, destroy() {}, open() {} }; } },
    KOLConnectPages: { registerPage(name, page) { registeredPage = page; } },
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(root, "webapp/pages/creator-library-detail.js"), "utf8"),
    { window, document, console, AbortController, URL, Date, Intl, JSON, Math, Set },
  );
  const context = {
    params: { creatorId: "creator_v", accountId: "account_youtube" },
    api, resources: resources(), state: { creatorLibrary: {} },
    navigate() {}, ui: {
      showError(error) { throw error; },
      t(key, params = {}) {
        const labels = {
          creatorFieldSampleSize: "样本数量", creatorFieldAverageViews: "平均播放", creatorFieldMedianViews: "中位播放",
          creatorFieldMaxViews: "最高播放", creatorFieldMinViews: "最低播放", creatorNoImportedVideos: "还没有从插件导入到最近视频",
        };
        return String(labels[key] || key).replace(/\{(\w+)\}/g, (_match, name) => params[name] ?? "");
      },
    },
  };
  await registeredPage.load(context);
  registeredPage.bind();

  // Switcher is not tied to the overview panel any more.
  const switcher = indexHtml.match(/<section class="[^"]*creator-account-switcher[^"]*"[^>]*>/)[0];
  assert.doesNotMatch(switcher, /detail-panel/);
  assert.doesNotMatch(switcher, /data-detail-panel/);

  let metrics = definitionValues(elements.get("creator-library-video-metrics"));
  assert.equal(metrics["样本数量"], "30");
  assert.equal(metrics["平均播放"], "4,000");
  assert.equal(metrics["最高播放"], "9,000");
  assert.equal(metrics["最低播放"], "100");
  let videos = elements.get("creator-library-videos").children;
  assert.equal(videos.length, 2);
  assert.equal(videos[0].children[0].textContent, "https://www.youtube.com/shorts/a");
  assert.deepEqual(rowTexts(elements.get("creator-library-snapshots")).length, 1);

  const tiktokButton = elements.get("creator-account-options").children.find(
    button => button.dataset.creatorAccountKey === "account_tiktok",
  );
  await elements.get("creator-account-options").dispatch("click", tiktokButton);
  metrics = definitionValues(elements.get("creator-library-video-metrics"));
  assert.equal(metrics["样本数量"], "--");
  assert.equal(metrics["平均播放"], "--");
  assert.equal(metrics["中位播放"], "--");
  assert.equal(metrics["最高播放"], "--");
  assert.equal(metrics["最低播放"], "--");
  videos = elements.get("creator-library-videos").children;
  assert.equal(videos.length, 1);
  assert.equal(videos[0].textContent, "还没有从插件导入到最近视频");
  assert.equal(elements.get("creator-library-snapshots").children.length, 0);
  assert.equal(elements.get("creator-library-snapshots-empty").hidden, false);

  // TikTok gets its own analysis later; switching back keeps YouTube intact.
  response.account_analyses[tiktok.account_uid] = {
    account_uid: tiktok.account_uid,
    videos: [{ video_url: "https://www.tiktok.com/@vitor/video/1", views: 7 }],
  };
  await registeredPage.load(context);
  await elements.get("creator-account-options").dispatch("click", tiktokButton);
  metrics = definitionValues(elements.get("creator-library-video-metrics"));
  // TikTok analysis has a video but no recorded summary metrics: missing stays "--".
  assert.equal(metrics["样本数量"], "--");
  assert.equal(metrics["最高播放"], "--");
  assert.equal(elements.get("creator-library-videos").children[0].children[0].textContent, "https://www.tiktok.com/@vitor/video/1");
  assert.equal(metrics["平均播放"], "--");
  const youtubeButton = elements.get("creator-account-options").children.find(
    button => button.dataset.creatorAccountKey === "account_youtube",
  );
  await elements.get("creator-account-options").dispatch("click", youtubeButton);
  metrics = definitionValues(elements.get("creator-library-video-metrics"));
  assert.equal(metrics["样本数量"], "30");
  assert.equal(elements.get("creator-library-videos").children.length, 2);
  console.log("Per-account Creator content analysis UI: OK");
}

run().catch(error => { console.error(error); process.exitCode = 1; });
