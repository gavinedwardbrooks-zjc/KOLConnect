"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const creator = fs.readFileSync(path.join(root, "webapp", "pages", "creator-library-detail.js"), "utf8");

class Element {
  constructor(id) {
    this.id = id || "";
    this.children = [];
    this.textContent = "";
    this.hidden = false;
    this.dataset = {};
    this.className = "";
    this.value = "";
  }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; this.textContent = ""; }
  addEventListener() {}
  get text() {
    return this.textContent + this.children.map(child => (child.text == null ? (child.textContent || "") : child.text)).join(" ");
  }
}

function descendantsText(node) {
  if (!node) return "";
  return [node.textContent || "", ...(node.children || []).map(descendantsText)].join(" ");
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

function harness(source, hook) {
  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element(id));
      return elements.get(id);
    },
    createElement() { return new Element(); },
    querySelectorAll() { return []; },
  };
  const window = {
    KOLConnectPages: { registerPage() {} },
    KOLConnectI18n: {
      t(key, values = {}) {
        const table = {
          creatorFieldSampleSize: "样本数量",
          creatorFieldAverageViews: "平均播放",
          creatorFieldMedianViews: "中位播放",
          creatorFieldMaxViews: "最高播放",
          creatorFieldMinViews: "最低播放",
          creatorNoImportedVideos: "还没有从插件导入到最近视频",
          creatorVideoMetrics: `播放 ${values.views} · 点赞 ${values.likes} · 评论 ${values.comments}`,
          creatorDataLoading: "正在加载达人资料...",
          dashboardUnnamedCreator: "未命名达人",
        };
        return table[key] ?? key;
      },
    },
  };
  const context = { window, document, Intl, URL, console, Date, Number, String, Boolean, Math, JSON, Array, Object, Map, Set };
  context.globalThis = context;
  vm.runInNewContext(source.replace(/\}\)\(window\);\s*$/, `${hook}\n})(window);`), context);
  return { window, elements, get: document.getElementById };
}

const hook = `
  pageContext = { state: { creatorLibrary: { detailTab: "content" } }, ui: { t: (key, values) => window.KOLConnectI18n.t(key, values) } };
  global.testRender = data => render(data);
  global.testVideos = analysis => renderVideos(analysis);
  global.testMetrics = analysis => videoAnalysisDisplayMetrics(analysis);
`;

const page = harness(creator, hook);

function metricsOf(analysis) {
  page.window.testRender({
    record: { creator_name: "INSA", platform: "Instagram" },
    analysis,
    snapshots: [],
  });
  return definitionValues(page.get("creator-library-video-metrics"));
}

const truncatedVideos = Array.from({ length: 20 }, (_, index) => ({
  video_url: `https://www.instagram.com/reel/trunc_${index + 1}/`,
  views: index === 0 ? 450000 : 15000 + index,
  likes: 10,
  comments: 2,
}));

const fullVideos = [
  ...truncatedVideos,
  ...Array.from({ length: 10 }, (_, index) => ({
    video_url: `https://www.instagram.com/reel/full_${index + 21}/`,
    views: index === 9 ? 12000 : 16000 + index,
    likes: 8,
    comments: 1,
  })),
];

const summaryMetrics = metricsOf({
  video_analysis: {
    sample_size: 20,
    max_views: 15000,
    min_views: 15000,
    average_views: 50000,
    median_views: 20000,
    valid_views_count: 30,
    summary_validation: {
      valid_views_count: 30,
      minimum_views: 12000,
      maximum_views: 450000,
    },
  },
  videos: truncatedVideos,
});
assert.equal(summaryMetrics["样本数量"], "30");
assert.equal(summaryMetrics["最高播放"], "450,000");
assert.equal(summaryMetrics["最低播放"], "12,000");
assert.notEqual(summaryMetrics["样本数量"], "20");
assert.notEqual(summaryMetrics["最低播放"], "15,000");

const missingMetrics = metricsOf({
  video_analysis: {
    sample_size: 30,
    max_views: 450000,
    min_views: 12000,
    average_views: 50000,
    median_views: 20000,
  },
  videos: truncatedVideos,
});
assert.equal(missingMetrics["样本数量"], "--");
assert.equal(missingMetrics["最高播放"], "--");
assert.equal(missingMetrics["最低播放"], "--");

const validationOnly = page.window.testMetrics({
  video_analysis: {
    sample_size: 20,
    summary_validation: {
      valid_views_count: 7,
      minimum_views: 1000,
      maximum_views: 9000,
    },
  },
});
assert.equal(validationOnly.sampleSize, 7);
assert.equal(validationOnly.maxViews, 9000);
assert.equal(validationOnly.minViews, 1000);

const sevenVideos = Array.from({ length: 7 }, (_, index) => ({
  video_url: `https://www.instagram.com/reel/week_${index + 1}/`,
  views: 1000 + index,
  likes: 3,
  comments: 1,
}));
page.window.testVideos({ videos: sevenVideos });
const sevenText = page.get("creator-library-videos").text;
assert.equal(page.get("creator-library-videos").children.length, 7);
assert.match(sevenText, /week_1/);
assert.match(sevenText, /week_7/);
assert.doesNotMatch(sevenText, /week_30/);

page.window.testVideos({ videos: fullVideos });
assert.equal(page.get("creator-library-videos").children.length, 30);
assert.match(page.get("creator-library-videos").text, /full_30/);
assert.match(page.get("creator-library-videos").text, /trunc_1/);