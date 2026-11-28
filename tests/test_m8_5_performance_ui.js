"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "webapp", "index.html"), "utf8");
const campaign = fs.readFileSync(path.join(root, "webapp", "pages", "campaign-detail.js"), "utf8");
const creator = fs.readFileSync(path.join(root, "webapp", "pages", "creator-library-detail.js"), "utf8");

[
  "campaign-performance-total-views",
  "campaign-performance-total-likes",
  "campaign-performance-total-comments",
  "campaign-performance-average-er",
  "campaign-performance-top-video",
  "campaign-performance-highest-er",
  "campaign-performance-cost",
  "campaign-performance-cpm",
  "campaign-performance-cpm-card",
  "campaign-performance-trends",
  "creator-history-performance-summary",
  "creator-history-performance-money",
  "creator-history-campaigns",
].forEach(id => assert.match(html, new RegExp(`id="${id}"`)));

assert.match(campaign, /\/api\/campaigns\/\$\{encodeURIComponent\(campaignId\)\}\/performance/);
assert.match(campaign, /start_observed_at/);
assert.match(campaign, /end_observed_at/);
assert.match(campaign, /total_cost_by_currency/);
assert.match(campaign, /total_cost_by_currency/);
assert.match(campaign, /value === null \|\| value === undefined \|\| value === ""\) return "—"/);
assert.match(campaign, /textContent = value/);
assert.doesNotMatch(campaign, /performance.*innerHTML/i);
assert.doesNotMatch(html, /0 \/ 0 条有数据/);

assert.match(creator, /\/historical-performance/);
assert.match(creator, /total_cost_by_currency/);
assert.match(creator, /total_quote_by_currency/);
assert.doesNotMatch(creator, /efficiency_by_currency/);
assert.match(creator, /formatCreatorCpmRows/);
assert.doesNotMatch(creator, /creatorHistoryEfficiency/);
assert.doesNotMatch(creator, /历史.*innerHTML/i);

// Existing M8.4 refresh and M5.2 risk/navigation surfaces remain present.
assert.match(html, /id="campaign-publications-refresh-all"/);
assert.match(html, /id="dashboard-risk-high"/);
assert.match(campaign, /publication-capture-batches/);
assert.match(campaign, /X-KOLConnect-Publication-Capture-CSRF/);
assert.match(campaign, /campaign-publication-batch-(?:pause|resume|cancel)/);

class Element {
  constructor() { this.children = []; this.textContent = ""; this.hidden = false; this.dataset = {}; this.className = ""; }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; this.textContent = ""; }
  addEventListener() {}
  get text() { return this.textContent + this.children.map(child => child.text == null ? (child.textContent || "") : child.text).join(" "); }
}

function harness(source, hook) {
  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element());
      return elements.get(id);
    },
    createElement() { return new Element(); },
  };
  const window = {
    KOLConnectPages: { registerPage() {} },
    KOLConnectI18n: {
      t(key, values = {}) {
        return {
          campaignDetailCoverage: `${values.valid} / ${values.total} 条有数据`,
          campaignDetailCoverageUnavailable: "统计暂不可用",
          campaignDetailNoStatisticalPublications: "暂无可统计视频",
          campaignDetailPartialData: "部分数据",
          campaignDetailMoneySummary: `确认成本：${values.cost} · 历史报价：${values.quote}（历史报价不计入成本）`,
          campaignDetailTopCreator: "最佳达人",
          campaignDetailTopVideo: "最佳视频",
          campaignDetailHighestEngagement: "最高互动率",
          campaignDetailFastestGrowth: "最快增长（播放/天）",
          campaignDetailNoViews: "暂无可用播放数据",
          campaignDetailNoEngagement: "暂无可用互动率",
          campaignDetailNeedTwoObservations: "至少需要两个不同时间的播放观察",
          unnamedCreator: "未命名达人",
          creatorUnknownPlatform: "未知平台",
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
          cpmWindow12h: "近 12 小时 CPM", cpmWindow24h: "近 24 小时 CPM", cpmWindow3d: "近 3 天 CPM", cpmUnavailable: "CPM 暂不可用", cpmMixedCurrency: "多币种未换算",
          campaignDetailAccountUnrecorded: "账号未记录",
          campaignBatchSummary: `总任务 ${values.total} · 已处理 ${values.processed} · 成功 ${values.success} · 部分成功 ${values.partial} · 数据不足 ${values.insufficient} · 失败 ${values.failed} · 跳过 ${values.skipped} · 待处理 ${values.pending} · 中断 ${values.interrupted}`,
          campaignBatchStatus_completed: "已完成",
        }[key] || key;
      },
    },
  };
  const context = { window, document, Intl, URL, console, Date, Number, String, Boolean, Math, JSON, Array, Object, Map, Set };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync(path.join(root, "webapp", "core", "datetime.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(root, "webapp", "core", "observation-history.js"), "utf8"), context);
  window.KOLConnectDateTime = context.KOLConnectDateTime;
  window.KOLConnectObservationHistory = context.KOLConnectObservationHistory;
  vm.runInNewContext(source.replace(/\}\)\(window\);\s*$/, `${hook}\n})(window);`), context);
  return { window, elements, get: document.getElementById };
}

async function run() {
  const c = harness(campaign, `global.testRender = data => { campaignPerformance = data; renderCampaignPerformanceAnalytics(); };
    global.testBatch = data => { publicationBatch = data; renderPublicationBatch(); };
    global.testReload = () => { resources = {signal: undefined}; campaignId = 'c1'; return reloadCampaignPerformanceAnalytics(); };
    global.testInvalidate = () => { lifecycleId += 1; };`);
  c.window.testRender(null);
  assert.equal(c.get("campaign-performance-total-views").textContent, "—");
  assert.equal(c.get("campaign-performance-cost").textContent, "—");
  const observedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  c.window.testRender({
    totals: {views: {total: 0, valid_count: 1, total_publications: 2}},
    average_er: 0, valid_er_count: 1, total_publications: 2,
    total_cost_by_currency: {USD: 10, BRL: 20},
    publications: [{creator_name: "Creator", platform: "TikTok", series: [
      {observed_at: observedAt, views: 0, likes: null, comments: 1, engagement_rate: null},
    ]}],
  });
  const expectedObserved = c.window.KOLConnectDateTime.formatBeijingTime(observedAt);
  assert.equal(c.get("campaign-performance-total-views").textContent, "0");
  assert.equal(c.get("campaign-performance-average-er").textContent, "0%");
  assert.doesNotMatch(c.get("campaign-performance-totals").text + c.get("campaign-performance-summary").text, /条有数据/);
  assert.equal(c.get("campaign-performance-cost").textContent.includes("USD 10") || c.get("campaign-performance-cost").text.includes("USD 10"), true);
  assert.match(c.get("campaign-performance-cost").text, /BRL 20/);
  assert.equal(c.get("campaign-performance-cpm").textContent, "—");
  assert.match(c.get("campaign-performance-trends").text, new RegExp(expectedObserved.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(c.get("campaign-performance-trends").text, /北京时间/);
  assert.doesNotMatch(c.get("campaign-performance-trends").text, /T\d{2}:\d{2}:\d{2}Z/);
  assert.match(c.get("campaign-performance-trends").text, /—/);
  c.window.testBatch({
    batch: {status: "completed"}, total: 3,
    counts: {success: 1, insufficient: 2}, items: [],
  });
  assert.match(c.get("campaign-publication-batch-summary").textContent, /总任务 3 · 已处理 3/);
  assert.match(c.get("campaign-publication-batch-summary").textContent, /数据不足 2 · 失败 0/);
  assert.doesNotMatch(c.get("campaign-publication-batch-summary").textContent, /未完成/);
  assert.doesNotMatch(c.get("campaign-performance-trends").text, /publication_|tiktok\|/);
  let resolve;
  c.window.KOLConnectAPI = {get: () => new Promise(done => {resolve = done;})};
  const pending = c.window.testReload();
  c.window.testInvalidate();
  resolve({totals: {views: {total: 999}}});
  await pending;
  assert.match(c.get("campaign-performance-cost").text, /USD 10/, "stale response must not overwrite the next lifecycle");

  const d = harness(creator, "global.testHistory = data => { historicalPerformance = data; renderHistoricalPerformance(); };");
  d.window.testHistory(null);
  assert.equal(d.get("creator-history-performance-empty").hidden, false);
  d.window.testHistory({cooperation_count: 2, publication_count: 3, historical_campaign_count: 1,
    average_latest_views: 0, total_historical_publications: 3, valid_publication_views_count: 1,
    total_cost_by_currency: {USD: 10, BRL: 20}, efficiency_by_currency: {USD: {cpv: null, cpe: 0}},
    historical_campaigns: [{campaign_id: "c1", campaign_name: "<script>not executed</script>"}],
  });
  assert.match(d.get("creator-history-performance-summary").text, /平均播放 0/);
  assert.match(d.get("creator-history-performance-money").text, /确认成本/);
  assert.match(d.get("creator-history-performance-money").text, /历史报价/);
  assert.match(d.get("creator-history-performance-money").text, /USD 10/);
  assert.match(d.get("creator-history-performance-money").text, /BRL 20/);
  assert.doesNotMatch(d.get("creator-history-performance-money").text, /CPV|CPE/);
  assert.doesNotMatch(d.get("creator-history-performance-money").text, /未知币种/);
  assert.match(d.get("creator-history-performance-money").text, /近 12 小时 CPM/);
  assert.match(d.get("creator-history-performance-money").text, /近 24 小时 CPM/);
  assert.match(d.get("creator-history-performance-money").text, /近 3 天 CPM/);
  assert.match(d.get("creator-history-campaigns").text, /<script>not executed<\/script>/);
  console.log("M8.5 performance analytics UI tests passed");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
