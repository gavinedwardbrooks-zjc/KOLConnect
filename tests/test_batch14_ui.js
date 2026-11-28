"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "webapp", "index.html"), "utf8");
const creator = fs.readFileSync(path.join(root, "webapp", "pages", "creator-library-detail.js"), "utf8");
const campaign = fs.readFileSync(path.join(root, "webapp", "pages", "campaign-detail.js"), "utf8");
const i18n = fs.readFileSync(path.join(root, "webapp", "i18n.js"), "utf8");
const launcher = fs.readFileSync(path.join(root, "app", "launcher.py"), "utf8");
const version = fs.readFileSync(path.join(root, "app", "version.py"), "utf8");

assert.match(version, /APP_DISPLAY_NAME = "KOL Connect"/);
assert.match(launcher, /webview\.create_window\(\s*APP_DISPLAY_NAME,/);
assert.doesNotMatch(launcher, /create_window\(\s*APP_DISPLAY_VERSION,/);
assert.doesNotMatch(launcher, /create_window\(\s*APP_DISPLAY_VERSION/);
assert.match(html, /<title>KOL Connect<\/title>/);
assert.doesNotMatch(html, /KOLConnect v2\.0\.2/);
assert.match(html, /<span class="app-version" id="settings-app-version">v2\.0\.2<\/span>/);
assert.equal((html.match(/class="app-version"/g) || []).length, 1);

assert.doesNotMatch(html, /id="creator-library-detail-level"/);
assert.doesNotMatch(html, /id="creator-library-recommendation"/);
assert.doesNotMatch(html, /id="creator-library-strengths"/);
assert.doesNotMatch(html, /id="creator-library-risks"/);
assert.doesNotMatch(html, /data-i18n="creatorInsight"/);
assert.doesNotMatch(html, /data-i18n="creatorStrengths"/);
assert.doesNotMatch(html, /data-i18n="creatorSnapshotScore"/);
assert.doesNotMatch(html, /data-i18n="creatorSnapshotInsight"/);
assert.match(html, /data-i18n="creatorVideoAnalysis"/);
assert.match(html, /id="creator-library-videos"/);
assert.match(html, /data-i18n="creatorSnapshotTime"/);
assert.match(html, /data-i18n="creatorFieldMedianViews"/);

assert.match(i18n, /creatorNoImportedVideos: "还没有从插件导入到最近视频"/);
assert.match(i18n, /creatorSummarySourceCollaboration: "来自合作发布"/);
assert.match(i18n, /creatorSummarySourceCollaborationQuote: "合作报价"/);
assert.doesNotMatch(i18n, /按 CampaignCreator 去重/);
assert.doesNotMatch(i18n, /按 campaign_id 去重/);
assert.doesNotMatch(campaign, /item\.content_type\} · \$\{reviewStatusLabel/);
assert.match(campaign, /submissionCreatorName\(item\)\} · \$\{contentTypeLabel/);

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

function harness(source, hook, translations) {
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
          unnamedCreator: "未命名达人",
          campaignDetailContentScript: "脚本",
          campaignDetailContentCopy: "文案",
          campaignDetailContentVideoDraft: "视频审核稿",
          campaignDetailContentOther: "其他",
          campaignDetailPendingHumanReview: "待人工审核",
          campaignDetailReviewApproved: "通过",
          campaignDetailReviewChangesRequested: "要求修改",
          campaignDetailReviewRejected: "拒绝",
          creatorFieldName: "达人名称",
          creatorFieldQuote: "报价",
          creatorFieldEmail: "邮箱",
          creatorFieldProfileUrl: "主页链接",
          creatorFieldCountry: "国家/地区",
          creatorFieldAverageViews: "平均播放",
          creatorFieldMedianViews: "中位播放",
          creatorFieldVideoCount: "视频数量",
          creatorFieldEngagementRate: "互动率",
          creatorFieldSampleSize: "样本数量",
          creatorFieldMaxViews: "最高播放",
          creatorFieldMinViews: "最低播放",
          creatorFieldViewStability: "播放稳定性",
          creatorFieldViewCoverage: "播放完整率",
          creatorSummarySourceSnapshot: "快照",
          creatorSummarySourceInsights: "洞察",
          creatorSummarySourceCollaboration: "来自合作发布",
          creatorSummarySourceCollaborationQuote: "合作报价",
          creatorSummaryTimeUnknown: "时间未知",
          creatorPendingField: `${values.field}未记录。`,
          creatorSummaryNoLimits: "暂无待补资料。",
          creatorSummaryPerformancePending: "已根据本地资料整理，表现数据仍待补充。",
          creatorSummaryPartial: "已根据本地资料整理，部分数据仍待补充。",
          creatorSummaryComplete: "已根据本地资料整理。",
          creatorUnrecorded: "未记录",
          creatorNoImportedVideos: "还没有从插件导入到最近视频",
          creatorVideoMetrics: `播放 ${values.views} · 点赞 ${values.likes} · 评论 ${values.comments}`,
          creatorHistoryCooperations: "合作次数",
          creatorHistoryCooperationsHint: "已建立合作记录的次数",
          creatorHistoryCampaigns: "历史 Campaign",
          creatorHistoryCampaignsHint: "参与过的项目数",
          creatorHistoryAverageViews: "平均播放",
          creatorHistoryAverageEngagement: "平均互动率",
          creatorHistoryCoverage: `${values.valid} / ${values.total} 条有数据`,
          creatorHistoryMoneyEfficiency: "金额与效率",
          creatorHistoryConfirmedCost: "确认成本",
          creatorHistoryHistoricalQuotes: "历史报价",
          creatorHistoryUnknownCurrencyExcluded: `有 ${values.count} 条未标明币种的记录未计入汇总`,
          cpmWindow12h: "近 12 小时 CPM",
          cpmWindow24h: "近 24 小时 CPM",
          cpmWindow3d: "近 3 天 CPM",
          cpmUnavailable: "CPM 暂不可用",
          cpmMixedCurrency: "多币种未换算，已分开展示",
          creatorHistoryNoCampaigns: "暂无历史 Campaign。",
          creatorHistoryDateUnknown: "日期未知",
          creatorDataLoading: "正在加载达人资料...",
          ...(translations || {}),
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

const summaryHook = `
  pageContext = { state: { creatorLibrary: { detailTab: "content" } }, ui: { t: (key, values) => window.KOLConnectI18n.t(key, values) } };
  global.testSummary = data => renderAISummary(data);
  global.testHistory = data => { historicalPerformance = data; renderHistoricalPerformance(); };
  global.testVideos = analysis => renderVideos(analysis);
  global.testSnapshots = data => renderSnapshots(data);
  global.testRender = data => render(data);
`;

const page = harness(creator, summaryHook);

page.window.testSummary({
  data_status: "partial",
  freshness: { status: "fresh" },
  profile: { name: "Mateus Pesce", quote: "", email: "", profile_url: "", country: "Brazil" },
  performance: {
    average_views: { value: 1156789, source: "collaboration_publications", measured_at: "2026-11-23T02:04:31Z" },
    median_views: null,
    video_count: { value: 1, source: "collaboration_publications", measured_at: "2026-11-23T02:04:31Z" },
    engagement_rate: { value: 6.53, source: "collaboration_publications", measured_at: "2026-11-23T02:04:31Z" },
  },
  collaboration: { recorded_count: 1, quotes: [{ currency: "BRL", amount: 100, source: "campaign_creators" }] },
});
const performanceText = descendantsText(page.get("creator-ai-summary-performance"));
const profileText = descendantsText(page.get("creator-ai-summary-profile"));
const pendingText = descendantsText(page.get("creator-ai-summary-limitations"));
assert.match(performanceText, /平均播放/);
assert.match(performanceText, /来自合作发布/);
assert.match(performanceText, /视频数量/);
assert.match(performanceText, /互动率/);
assert.match(performanceText, /6\.53%/);
assert.doesNotMatch(performanceText, /中位播放/);
assert.match(profileText, /报价/);
assert.match(profileText, /BRL/);
assert.match(profileText, /100/);
assert.match(profileText, /合作报价/);
assert.match(pendingText, /邮箱未记录/);
assert.doesNotMatch(pendingText, /报价未记录/);

page.window.testSummary({
  data_status: "sufficient",
  freshness: { status: "fresh" },
  profile: { name: "Ada", quote: 1500, email: "one@example.test", profile_url: "https://example.com", country: "Brazil" },
  performance: {
    average_views: { value: 50000, source: "creator_snapshot", measured_at: "2026-11-20T00:00:00Z" },
    median_views: { value: 40000, source: "creator_snapshot", measured_at: "2026-11-20T00:00:00Z" },
    video_count: { value: 12, source: "creator_snapshot", measured_at: "2026-11-20T00:00:00Z" },
  },
  collaboration: { recorded_count: 1, quotes: [{ currency: "BRL", amount: 100, source: "campaign_creators" }] },
});
const pluginText = descendantsText(page.get("creator-ai-summary-performance"));
const pluginProfile = descendantsText(page.get("creator-ai-summary-profile"));
assert.match(pluginText, /快照/);
assert.doesNotMatch(pluginText, /来自合作发布/);
assert.match(pluginProfile, /1,500|1500/);
assert.doesNotMatch(pluginProfile, /合作报价/);
assert.doesNotMatch(pluginProfile, /BRL 100/);

page.window.testVideos({ videos: [] });
assert.match(page.get("creator-library-videos").text, /还没有从插件导入到最近视频/);
page.window.testVideos({ videos: [{ video_url: "https://www.tiktok.com/@one/video/1", views: 1000, likes: 10, comments: 2 }] });
assert.match(page.get("creator-library-videos").text, /https:\/\/www\.tiktok\.com\/@one\/video\/1/);
assert.doesNotMatch(page.get("creator-library-videos").text, /shorts\/GmT2Hf_R7lU/);

page.window.testRender({
  record: { creator_name: "Mateus Pesce", platform: "YouTube" },
  analysis: {
    video_analysis: { sample_size: 4, average_views: 1000, median_views: 900, max_views: 2000, min_views: 100, view_stability: 0.2, view_coverage: 0 },
    videos: [],
    creator_insight: { recommendation: "请结合主页内容进行人工判断。", strengths: ["a"], risks: ["b"] },
  },
  snapshots: [{ captured_at: "2026-11-22T02:14:32Z", followers: null, average_views: null, median_views: null, creator_score: 90, insight_level: "INSUFFICIENT" }],
});
const metricsText = descendantsText(page.get("creator-library-video-metrics"));
assert.match(metricsText, /样本数量/);
assert.match(metricsText, /最高播放/);
assert.match(metricsText, /最低播放/);
assert.doesNotMatch(metricsText, /播放稳定性/);
assert.doesNotMatch(metricsText, /播放完整率/);
assert.doesNotMatch(metricsText, /0%/);
assert.match(page.get("creator-library-videos").text, /还没有从插件导入到最近视频/);
assert.equal(page.get("creator-library-snapshots").children[0].children.length, 4);
assert.doesNotMatch(page.get("creator-library-snapshots").text, /INSUFFICIENT/);
assert.doesNotMatch(page.get("creator-library-snapshots").text, /90/);
assert.match(page.get("creator-library-snapshots").text, /--/);

page.window.testHistory({
  cooperation_count: 1,
  publication_count: 1,
  historical_campaign_count: 1,
  average_latest_views: 1156789,
  valid_publication_views_count: 1,
  total_historical_publications: 1,
  average_latest_er: 6.53,
  valid_publication_er_count: 1,
  total_cost_by_currency: { BRL: 100 },
  total_quote_by_currency: { BRL: 100 },
  unknown_currency_records: { cost: 0, quote: 0 },
  efficiency_by_currency: { BRL: { cpv: 0.00008, cpe: 0.001 } },
  cpm_windows: { "12h": { cpm: null }, "24h": { cpm: null }, "3d": { cpm: null } },
  historical_campaigns: [{ campaign_id: "c1", campaign_name: "Brazil Launch", campaign_status: "running", start_date: "2026-11-01" }],
});
const historyText = page.get("creator-history-performance-summary").text;
const moneyText = page.get("creator-history-performance-money").text;
assert.match(historyText, /1 \/ 1 条有数据/);
assert.doesNotMatch(historyText, /按 CampaignCreator 去重/);
assert.match(moneyText, /确认成本/);
assert.match(moneyText, /历史报价/);
assert.match(moneyText, /BRL 100/);
assert.doesNotMatch(moneyText, /未知币种/);
assert.doesNotMatch(moneyText, /CPV|CPE/);
assert.match(moneyText, /近 12 小时 CPM/);
assert.match(moneyText, /近 24 小时 CPM/);
assert.match(moneyText, /近 3 天 CPM/);
assert.match(moneyText, /—/);
assert.match(page.get("creator-history-campaigns").text, /Brazil Launch/);

page.window.testHistory({
  cooperation_count: 1,
  publication_count: 1,
  unknown_currency_records: { cost: 1, quote: 0 },
  total_cost_by_currency: {},
  total_quote_by_currency: { BRL: 100 },
  cpm_windows: null,
  historical_campaigns: [],
});
assert.match(page.get("creator-history-performance-money").text, /有 1 条未标明币种的记录未计入汇总/);

const review = harness(campaign, "global.testCards = items => { relations = [{ id: 'relation_one', creator_name: 'Mateus Pesce' }]; contentSubmissions = items; renderSubmissions(); };");
review.window.testCards([
  { submission_id: "s1", campaign_creator_id: "relation_one", content_type: "copy", review_status: "pending", attachments: [] },
  { submission_id: "s2", campaign_creator_id: "missing", content_type: "video_draft", review_status: "approved", attachments: [] },
]);
assert.match(review.get("content-submission-list").text, /Mateus Pesce · 文案 · 待人工审核/);
assert.match(review.get("content-submission-list").text, /未命名达人 · 视频审核稿 · 通过/);

console.log("batch 14 UI: OK");
