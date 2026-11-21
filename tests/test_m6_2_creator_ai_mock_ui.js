"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "webapp", "index.html"), "utf8");
const source = fs.readFileSync(path.join(root, "webapp", "pages", "creator-library-detail.js"), "utf8");
const styles = fs.readFileSync(path.join(root, "webapp", "styles.css"), "utf8");

assert.match(styles, /\.creator-ai-summary-content:not\(\[hidden\]\)\s*\{[^}]*display:\s*grid/);
assert.match(styles, /\.creator-ai-decision-content:not\(\[hidden\]\)\s*\{[^}]*display:\s*grid/);
assert.match(styles, /\.creator-ai-summary-content\[hidden\][\s\S]*?\.creator-ai-decision-content\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
assert.doesNotMatch(styles, /\.creator-ai-summary-content \{ display: grid;/);
assert.doesNotMatch(styles, /\.creator-ai-decision-content \{ display: grid;/);

class FakeElement {
  constructor(tagName = "div", id = "") {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.textContent = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.children = [];
    this.dataset = {};
    this.listeners = new Map();
    this.classList = { toggle() {} };
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  replaceChildren(...children) {
    this.children = children;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  async dispatch(type, event = {}) {
    for (const listener of this.listeners.get(type) || []) {
      await listener({ target: this, preventDefault() {}, ...event });
    }
  }

  closest() {
    return null;
  }
}

function descendantsText(node) {
  return [node.textContent, ...node.children.flatMap(descendantsText)].filter(Boolean).join(" ");
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function run() {
  assert.match(html, /id="creator-ai-summary-card"/); // 22
  assert.match(html, /id="creator-ai-mock-badge"[^>]*>本地规则</); // 23
  assert.match(html, /当前为本地规则生成，未连接真实 AI/); // 24

  const ids = [
    "creator-library-detail-summary", "creator-library-detail-level", "creator-library-data-meta",
    "creator-library-basic", "creator-library-video-metrics",
    "creator-library-strengths", "creator-library-risks", "creator-library-snapshots",
    "creator-library-snapshots-empty", "creator-cooperations-body", "creator-cooperations-empty",
    "cooperation-stat-count", "cooperation-stat-spend", "cooperation-stat-views", "cooperation-stat-roi",
    "creator-library-videos", "creator-library-detail-archive", "creator-library-detail-edit",
    "creator-library-detail-add-campaign", "creator-library-detail-task", "creator-library-detail-back",
    "creator-campaigns-body", "creator-campaigns-empty", "creator-campaigns-error",
    "creator-edit-modal", "creator-edit-modal-close", "creator-edit-cancel", "creator-edit-form",
    "creator-ai-summary-card", "creator-ai-mock-badge", "creator-ai-summary-disclosure",
    "creator-ai-summary-generate", "creator-ai-summary-status", "creator-ai-summary-content",
    "creator-ai-summary-profile", "creator-ai-summary-performance", "creator-ai-summary-data-status",
    "creator-ai-summary-freshness", "creator-ai-summary-observations", "creator-ai-summary-limitations",
    "creator-ai-decision-generate", "creator-ai-decision-status", "creator-ai-decision-content",
    "creator-ai-decision-recommendation", "creator-ai-decision-confidence", "creator-ai-decision-summary",
    "creator-ai-decision-reasons", "creator-ai-decision-risks", "creator-ai-decision-missing",
    "creator-ai-decision-actions", "creator-ai-decision-meta",
  ];
  const elements = new Map(ids.map(id => [id, new FakeElement("div", id)]));
  elements.get("creator-edit-modal").hidden = true;
  elements.get("creator-ai-summary-content").hidden = true;
  const document = {
    getElementById: id => elements.get(id) || null,
    createElement: tag => new FakeElement(tag),
    querySelectorAll: () => [],
  };
  let registeredPage;
  const window = {
    document,
    confirm: () => true,
    localStorage: { setItem() {} },
    KOLConnectPages: { registerPage(_name, page) { registeredPage = page; } },
    KOLConnectCreatorCampaignModal: {
      create() { return { bind() {}, destroy() {}, open() {} }; },
    },
    KOLConnectCreatorMergeModal: { create() { return { bind() {}, destroy() {}, open() {} }; } },
  };
  vm.runInNewContext(source, { window, document, console, setTimeout, clearTimeout, AbortController });

  const calls = [];
  let summaryRequest = deferred();
  const detail = {
    record: {
      creator_id: "creator_one", creator_name: "Creator One", platform: "TikTok",
      profile_url: "https://www.tiktok.com/@one", insight_level: "insufficient",
      data_updated_at: "2026-08-20T00:00:00Z", source: "excel", archived_at: "",
    },
    analysis: {
      creator: { creator_name: "Creator One", platform: "TikTok", profile_url: "https://www.tiktok.com/@one" },
      video_analysis: {}, creator_insight: {}, content_category: "Gaming", videos: [],
    },
    trend: { freshness: { status: "fresh", days: 3 } },
    snapshots: [], cooperations: [], cooperation_statistics: {},
  };
  const resources = {
    signal: {},
    createAbortController() { return { signal: {}, abort() {} }; },
    listen(target, type, listener) { target.addEventListener(type, listener); },
    cleanup() {},
  };
  const context = {
    state: { creatorLibrary: {} },
    params: { creatorId: "creator_one" },
    resources,
    ui: {
      showError() {}, showSaved() {},
      t(key, params = {}) {
        const labels = {
          creatorSummaryGenerating: "正在生成本地摘要...", creatorSummaryPartial: "摘要已生成，部分数据仍待补充。",
          creatorSummaryInsufficient: "数据不足。当前缺少可用于表现分析的数据。", creatorFreshnessStaleDecision: "数据更新时间较早，请在决策前重新采集",
          creatorSummaryUnavailable: "摘要暂时无法生成，原始达人资料仍可正常查看", creatorSummaryGenerate: "生成摘要",
          creatorSummaryPrompt: "点击“生成摘要”查看本地确定性分析。", creatorFieldVideoCount: "视频数量", creatorDataPartial: "部分数据可用",
          creatorDataInsufficient: "数据不足", creatorDataSufficient: "数据较完整", creatorSummaryNoFacts: "暂无可展示的事实摘要。",
          creatorSummaryNoLimits: "当前未发现额外数据限制。", creatorFieldName: "达人名称", creatorFieldPlatform: "平台", creatorFieldFollowers: "粉丝数",
          creatorFieldCountry: "国家/地区", creatorFieldLanguage: "语言", creatorFieldContentType: "内容类型", creatorFieldAverageViews: "平均播放",
          creatorFieldMedianViews: "中位播放", creatorFieldStability: "稳定性", creatorFreshnessRecommended: "建议更新数据", creatorFreshnessUnknown: "数据更新时间未知",
          creatorSummaryTimeUnknown: "时间未知", dashboardUnnamedCreator: "未命名达人", creatorAccountCount: "{count} 个", creatorFollowers: "粉丝 {count}",
          creatorAnalysisTimeUnknown: "分析时间未知", creatorFreshnessFresh: "最新（{days} 天前）", creatorFreshnessUpdate: "建议更新（{days} 天前）", creatorFreshnessStale: "数据过期（{days} 天前）",
          creatorAccount: "账号", creatorUnknownPlatform: "未知平台", creatorDataLoading: "正在加载达人资料...", creatorManualReview: "请结合主页内容进行人工判断。",
          creatorNoStrengths: "暂无优势结论。", creatorNoRisks: "暂无风险结论。", creatorArchive: "归档达人", creatorRestore: "恢复达人",
          creatorAiDecisionGenerate: "生成 AI 判断", creatorAiDecisionPrompt: "点击后生成", creatorAiDecisionGenerating: "正在请求",
          creatorAiDecisionComplete: "AI 判断已生成。请结合原始数据人工复核。", creatorAiDecisionRegenerate: "重新生成 AI 判断",
          creatorAiConsider: "可进一步考虑", creatorAiConfidenceMedium: "中", creatorAiNoContent: "暂无",
          creatorAiDecisionMeta: "服务商：{provider} · 模型：{model} · 生成时间：{time}",
        };
        return String(labels[key] || key).replace(/\{(\w+)\}/g, (_match, name) => params[name] ?? "");
      },
    },
    navigate: async () => {},
    api: {
      async get(url) {
        calls.push(url);
        if (url.endsWith("/ai-summary")) return summaryRequest.promise;
        if (url.startsWith("/api/campaigns")) return { campaigns: [] };
        return detail;
      },
      async patch() {},
      async post(url, payload) {
        calls.push({ url, payload });
        return {
          mode: "ai", status: "success", provider: "deepseek", model: "deepseek-test",
          generated_at: "2026-10-27T00:00:00Z", remote_request_performed: true,
          decision: {
            recommendation: "consider", confidence: "medium", summary: "建议补充目标后再评估。",
            reasons: ["账号数据可用"], risks: ["缺少 Campaign context"],
            missing_information: ["营销目标"], suggested_next_actions: ["补充目标"],
          },
        };
      },
    },
  };

  await registeredPage.load(context);
  registeredPage.bind();
  assert.equal(calls.some(url => url.endsWith("/ai-summary")), false); // 25
  assert.equal(calls.some(call => typeof call === "object" && call.url.endsWith("/ai-decision")), false);

  const partial = {
    mode: "mock",
    data_status: "partial",
    profile: { name: "Creator One", platform: "TikTok", followers: "12000", country: "Brazil", language: "Portuguese", content_category: "Gaming" },
    performance: {
      average_views: { value: 12000, source: "creator_snapshot", measured_at: "2026-08-10T00:00:00Z", freshness: "update_recommended" },
      median_views: null,
      video_count: { value: 30, source: "creator_snapshot", measured_at: "2026-08-10T00:00:00Z", freshness: "update_recommended" },
      creator_score: null,
      stability: null,
    },
    observations: ["平台：TikTok"],
    limitations: [{ message: "缺少有效中位播放测量。" }],
    freshness: { status: "update_recommended" },
  };
  const firstClick = elements.get("creator-ai-summary-generate").dispatch("click");
  await Promise.resolve();
  assert.equal(calls.filter(url => url.endsWith("/ai-summary")).length, 1); // 26
  assert.match(elements.get("creator-ai-summary-status").textContent, /正在生成/); // 27
  summaryRequest.resolve(partial);
  await firstClick;
  assert.equal(elements.get("creator-ai-summary-content").hidden, false);
  assert.match(elements.get("creator-ai-summary-status").textContent, /部分数据/); // 28
  assert.match(descendantsText(elements.get("creator-ai-summary-performance")), /视频数量 30/); // 32

  summaryRequest = deferred();
  const insufficientClick = elements.get("creator-ai-summary-generate").dispatch("click");
  summaryRequest.resolve({
    ...partial,
    data_status: "insufficient",
    performance: { average_views: null, median_views: null, video_count: null, creator_score: null, stability: null },
    freshness: { status: "unknown" },
    limitations: [{ message: "当前缺少可用于表现分析的数据。" }],
  });
  await insufficientClick;
  assert.match(elements.get("creator-ai-summary-status").textContent, /数据不足/); // 29
  const missingVideoText = descendantsText(elements.get("creator-ai-summary-performance"));
  assert.match(missingVideoText, /视频数量 --/);
  assert.doesNotMatch(missingVideoText, /视频数量 0(?:\D|$)/); // 33

  summaryRequest = deferred();
  const staleClick = elements.get("creator-ai-summary-generate").dispatch("click");
  summaryRequest.resolve({ ...partial, freshness: { status: "stale" } });
  await staleClick;
  assert.match(elements.get("creator-ai-summary-status").textContent, /重新采集/); // 30

  const originalDetailSummary = elements.get("creator-library-detail-summary").textContent;
  summaryRequest = deferred();
  const errorClick = elements.get("creator-ai-summary-generate").dispatch("click");
  summaryRequest.reject(new Error("summary failed"));
  await errorClick;
  assert.match(elements.get("creator-ai-summary-status").textContent, /原始达人资料仍可正常查看/);
  assert.equal(elements.get("creator-library-detail-summary").textContent, originalDetailSummary); // 31

  await elements.get("creator-ai-decision-generate").dispatch("click");
  const decisionCalls = calls.filter(call => typeof call === "object" && call.url.endsWith("/ai-decision"));
  assert.equal(decisionCalls.length, 1);
  assert.equal(Object.keys(decisionCalls[0].payload).length, 0);
  assert.equal(elements.get("creator-ai-decision-content").hidden, false);
  assert.match(elements.get("creator-ai-decision-status").textContent, /复核/);
  assert.match(elements.get("creator-ai-decision-recommendation").textContent, /考虑/);

  registeredPage.unbind();
  console.log("M6.2 Creator AI Mock UI: 12/12 behaviors PASS");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
