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
  assert.match(html, /本地资料摘要/);
  assert.match(html, /根据本地已有资料自动整理/);
  assert.doesNotMatch(html, /不连接模型/);
  assert.match(html, /待补资料/);
  assert.match(html, /id="creator-ai-summary-profile"/);
  assert.match(html, /id="creator-ai-summary-performance"/);
  assert.doesNotMatch(html, /事实摘要/);
  assert.doesNotMatch(html, /受众信号/);
  assert.doesNotMatch(html, /粉丝区间/);
  assert.doesNotMatch(html, /互动率区间/);
  assert.doesNotMatch(html, /id="creator-intelligence-price-band"/);
  assert.doesNotMatch(html, /id="creator-ai-summary-data-status"/);
  assert.doesNotMatch(html, /id="creator-intelligence-confidence"/);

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
    "creator-ai-summary-profile", "creator-ai-summary-performance", "creator-ai-summary-limitations",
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
  let aiCapability = { enabled: false, key_configured: false };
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
          creatorSummaryGenerating: "正在整理本地资料摘要...", creatorSummaryPartial: "已根据本地资料整理，部分数据仍待补充。", creatorSummaryPerformancePending: "已根据本地资料整理，表现数据仍待补充。",
          creatorSummaryInsufficient: "数据不足。当前缺少可用于表现分析的数据。", creatorFreshnessStaleDecision: "数据更新时间较早，请在决策前重新采集",
          creatorSummaryUnavailable: "摘要暂时无法生成，原始达人资料仍可正常查看", creatorSummaryGenerate: "刷新摘要",
          creatorSummaryPrompt: "正在整理本地资料摘要...", creatorFieldVideoCount: "视频数量", creatorDataPartial: "部分数据可用",
          creatorDataInsufficient: "数据不足", creatorDataSufficient: "数据较完整", creatorSummaryNoFacts: "暂无可展示的事实摘要。",
          creatorSummaryNoLimits: "当前没有待补资料。", creatorUnrecorded: "未记录", creatorPendingField: "{field}未记录。", creatorFieldName: "达人名称", creatorFieldPlatform: "平台", creatorFieldFollowers: "粉丝数",
          creatorFieldCountry: "国家/地区", creatorFieldLanguage: "语言", creatorFieldContentType: "内容类型", creatorFieldProfileUrl: "主页链接", creatorFieldEmail: "邮箱", creatorFieldQuote: "报价", creatorDataUpdated: "数据更新时间", creatorFieldAverageViews: "平均播放",
          creatorFieldMedianViews: "中位播放", creatorFieldStability: "稳定性", creatorFreshnessRecommended: "建议更新数据", creatorFreshnessUnknown: "数据更新时间未知",
          creatorSummaryTimeUnknown: "时间未知", dashboardUnnamedCreator: "未命名达人", creatorAccountCount: "{count} 个", creatorFollowers: "粉丝 {count}",
          creatorAnalysisTimeUnknown: "分析时间未知", creatorFreshnessFresh: "最新（{days} 天前）", creatorFreshnessUpdate: "建议更新（{days} 天前）", creatorFreshnessStale: "数据过期（{days} 天前）",
          creatorAccount: "账号", creatorUnknownPlatform: "未知平台", creatorDataLoading: "正在加载达人资料...", creatorManualReview: "请结合主页内容进行人工判断。",
          creatorNoStrengths: "暂无优势结论。", creatorNoRisks: "暂无风险结论。", creatorArchive: "归档达人", creatorRestore: "恢复达人",
          creatorAiDecisionGenerate: "生成 AI 判断", creatorAiDecisionPrompt: "请先在设置中配置 AI；点击后才会产生远程请求，并可能产生费用。", creatorAiDecisionGenerating: "正在请求",
          creatorAiDecisionChecking: "正在检查 AI 配置...", creatorAiDecisionReady: "AI 已配置。仅在你点击后才会向所选服务商发送请求，并可能产生费用。",
          creatorAiProviderDisabled: "AI 未启用，请先到设置中启用所选服务商。", creatorAiProviderUnavailable: "AI 配置不完整或服务商暂不可用；本地资料仍可正常查看。",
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
        if (url.endsWith("/ai-decision")) return { capability: aiCapability, decision: null };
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
  summaryRequest.resolve(partial);
  await registeredPage.load(context);
  registeredPage.bind();
  assert.equal(calls.filter(url => url.endsWith("/ai-summary")).length, 1); // 25 auto-load
  assert.equal(calls.filter(url => typeof url === "string" && url.endsWith("/ai-decision")).length, 1);
  assert.equal(calls.some(call => typeof call === "object" && call.url.endsWith("/ai-decision")), false);
  assert.equal(elements.get("creator-ai-summary-content").hidden, false);
  assert.match(elements.get("creator-ai-summary-status").textContent, /部分数据/);
  assert.equal(elements.get("creator-ai-decision-content").hidden, true);
  assert.match(elements.get("creator-ai-decision-status").textContent, /请先在设置中配置 AI/);
  assert.equal(elements.get("creator-ai-decision-generate").disabled, true);
  await elements.get("creator-ai-decision-generate").dispatch("click");
  assert.equal(calls.some(call => typeof call === "object" && call.url.endsWith("/ai-decision")), false);

  aiCapability = { enabled: true, key_configured: true };
  summaryRequest = deferred();
  summaryRequest.resolve(partial);
  await registeredPage.load(context);
  assert.match(elements.get("creator-ai-decision-status").textContent, /AI 已配置/);
  assert.equal(elements.get("creator-ai-decision-generate").disabled, false);
  assert.equal(elements.get("creator-ai-decision-content").hidden, true);
  assert.match(elements.get("creator-ai-summary-status").textContent, /部分数据/); // 28
  const performanceText = descendantsText(elements.get("creator-ai-summary-performance"));
  const profileText = descendantsText(elements.get("creator-ai-summary-profile"));
  assert.match(performanceText, /视频数量 30/); // 32
  assert.match(performanceText, /数据更新时间/);
  assert.doesNotMatch(performanceText, /Creator Score|稳定性|达人评分/);
  assert.match(profileText, /达人名称/);
  assert.doesNotMatch(profileText, /报价区间/);
  assert.doesNotMatch(descendantsText(elements.get("creator-ai-summary-limitations")), /视频数量|中位播放|稳定性|Creator Score/);

  summaryRequest = deferred();
  const insufficientClick = elements.get("creator-ai-summary-generate").dispatch("click");
  assert.doesNotMatch(elements.get("creator-ai-summary-status").textContent, /正在整理/);
  assert.equal(elements.get("creator-ai-summary-content").hidden, false);
  assert.match(descendantsText(elements.get("creator-ai-summary-profile")), /达人名称/);
  summaryRequest.resolve({
    ...partial,
    data_status: "insufficient",
    performance: { average_views: null, median_views: null, video_count: null, creator_score: null, stability: null },
    freshness: { status: "unknown" },
    limitations: [{ message: "当前缺少可用于表现分析的数据。" }],
  });
  await insufficientClick;
  assert.match(elements.get("creator-ai-summary-status").textContent, /表现数据仍待补充/);
  assert.doesNotMatch(elements.get("creator-ai-summary-status").textContent, /数据不足/);
  assert.doesNotMatch(elements.get("creator-ai-summary-status").textContent, /正在整理/);
  const missingVideoText = descendantsText(elements.get("creator-ai-summary-performance"));
  const pendingText = descendantsText(elements.get("creator-ai-summary-limitations"));
  assert.doesNotMatch(missingVideoText, /视频数量 0(?:\D|$)/); // 33
  assert.doesNotMatch(missingVideoText, /视频数量 --/);
  assert.doesNotMatch(pendingText, /视频数量/);
  assert.match(pendingText, /邮箱未记录/);
  assert.match(pendingText, /主页链接未记录/);
  assert.match(pendingText, /报价未记录/);
  assert.doesNotMatch(pendingText, /国家\/地区未记录/);

  summaryRequest = deferred();
  summaryRequest = deferred();
  const quotedClick = elements.get("creator-ai-summary-generate").dispatch("click");
  summaryRequest.resolve({ ...partial, profile: { ...partial.profile, email: "one@example.test", profile_url: "https://www.tiktok.com/@one", quote: 1500 } });
  await quotedClick;
  const quotedProfile = descendantsText(elements.get("creator-ai-summary-profile"));
  const quotedPending = descendantsText(elements.get("creator-ai-summary-limitations"));
  assert.match(quotedProfile, /报价/);
  assert.match(quotedProfile, /1,500|1500/);
  assert.doesNotMatch(quotedProfile, /报价区间/);
  assert.doesNotMatch(quotedPending, /报价未记录/);
  assert.doesNotMatch(quotedPending, /邮箱未记录/);
  assert.doesNotMatch(quotedPending, /主页链接未记录/);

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

  summaryRequest = deferred();
  const emptyClick = elements.get("creator-ai-summary-generate").dispatch("click");
  summaryRequest.resolve({
    data_status: "insufficient",
    profile: {},
    performance: { average_views: null, median_views: null, video_count: null, creator_score: null, stability: null },
    observations: [],
    limitations: [],
    freshness: { status: "unknown" },
  });
  await emptyClick;
  assert.match(elements.get("creator-ai-summary-status").textContent, /数据不足/);
  assert.doesNotMatch(elements.get("creator-ai-summary-status").textContent, /正在整理/);

  const originalGet = context.api.get;
  context.api.get = async (url) => {
    if (typeof url === "string" && url.endsWith("/ai-decision")) throw new Error("capability check failed");
    return originalGet(url);
  };
  summaryRequest = deferred();
  summaryRequest.resolve(partial);
  await registeredPage.load(context);
  assert.doesNotMatch(elements.get("creator-ai-decision-status").textContent, /正在检查 AI 配置/);
  assert.match(elements.get("creator-ai-decision-status").textContent, /设置|不可用|配置/);
  context.api.get = originalGet;
  aiCapability = { enabled: false, key_configured: true };
  summaryRequest = deferred();
  summaryRequest.resolve(partial);
  await registeredPage.load(context);
  assert.match(elements.get("creator-ai-decision-status").textContent, /设置中启用/);
  assert.doesNotMatch(elements.get("creator-ai-decision-status").textContent, /正在检查 AI 配置/);
  aiCapability = { enabled: true, key_configured: true };
  summaryRequest = deferred();
  summaryRequest.resolve(partial);
  await registeredPage.load(context);
  assert.match(elements.get("creator-ai-decision-status").textContent, /AI 已配置/);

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
