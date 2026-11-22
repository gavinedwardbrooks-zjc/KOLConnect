"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

class FakeElement {
  constructor() {
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.textContent = "";
  }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; }
  getContext() { return {}; }
}

async function run() {
  const ids = [
    "dashboard-country-list", "dashboard-language-list", "dashboard-geography-error",
    "dashboard-cpm-12h", "dashboard-cpm-24h", "dashboard-cpm-3d", "dashboard-cpm-note",
    "dashboard-cpm-error", "dashboard-cpm-legacy-latest", "dashboard-average-roi", "dashboard-risk-high", "dashboard-risk-medium",
    "dashboard-risk-low", "dashboard-risk-error", "dashboard-health-score",
    "dashboard-health-empty", "dashboard-health-healthy", "dashboard-health-warning",
    "dashboard-health-critical", "dashboard-health-healthy-bar", "dashboard-health-warning-bar",
    "dashboard-health-critical-bar",
  ];
  const elements = new Map(ids.map(id => [id, new FakeElement()]));
  let registeredPage = null;
  const calls = [];
  const chartCalls = [];
  class FakeChart {
    constructor(_context, config) { this.config = config; chartCalls.push(this); }
    destroy() {}
  }
  const document = {
    getElementById(id) { return elements.get(id) || null; },
    createElement() { return new FakeElement(); },
    querySelector() { return null; },
  };
  const window = {
    Chart: FakeChart,
    KOLConnectAPI: {
      async get(url) {
        calls.push(url);
        if (url === "/api/analytics/geography") return {
          countries: [
            { name: "Brazil", creator_count: 4, active_creator_count: 3 },
            { name: "Unknown", creator_count: 1, active_creator_count: 1 },
          ],
          languages: [{ name: "Portuguese", creator_count: 4 }],
        };
        if (url === "/api/analytics/cpm") return {
          cpm_windows: {
            "12h": { hours: 12, cpm: 12.5, reason: null, by_currency: { USD: { cpm: 12.5, cost: 100, views: 8000, reason: null } }, unknown_currency_cost_records: 0 },
            "24h": { hours: 24, cpm: 10, reason: null, by_currency: { USD: { cpm: 10, cost: 100, views: 10000, reason: null } }, unknown_currency_cost_records: 0 },
            "3d": { hours: 72, cpm: null, reason: "MIXED_CURRENCY", by_currency: {
              USD: { cpm: 10, cost: 100, views: 10000, reason: null },
              BRL: { cpm: 20, cost: 200, views: 10000, reason: null },
            }, unknown_currency_cost_records: 0 },
          },
        };
        if (url === "/api/analytics/platforms") return { platforms: [], summary: {} };
        if (url === "/api/risks") return { summary: { high: 1, medium: 2, low: 3 }, cards: [] };
        if (url === "/api/dashboard") return {
          overview: {}, creator_health: {}, cooperation_performance: {}, action_items: {},
          platform_distribution: [], creator_status_distribution: [], creator_growth_trend: [],
          health_summary: { score: 80, healthy: 8, warning: 1, critical: 1, total: 10 },
        };
        throw new Error(`Unexpected URL ${url}`);
      },
    },
    KOLConnectApp: {
      showError(error) { throw error; },
      t(key, params = {}) {
        const labels = {
          dashboardActiveCreators: "活跃 {count}", dashboardNoData: "暂无数据", cpmUnavailable: "CPM 暂不可用", cpmMixedCurrency: "多币种未换算",
          dashboardCreatorChart: "达人", dashboardCooperationChart: "合作", dashboardPublishedChart: "已发布",
          dashboardHealthScore: "{score} 分", dashboardOtherPlatform: "其他", dashboardNoPlatformAccounts: "暂无平台账号数据。", dashboardAverageRecordedRoi: "Average recorded ROI",
        };
        return String(labels[key] || key).replace(/\{(\w+)\}/g, (_match, name) => params[name] ?? "");
      },
    },
    KOLConnectPageResources: {
      create() {
        return {
          disposed: false,
          createAbortController: () => new AbortController(),
          cleanup() { this.disposed = true; },
          listen() {},
        };
      },
    },
    KOLConnectPages: { registerPage(_name, page) { registeredPage = page; } },
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(root, "webapp/pages/dashboard.js"), "utf8"),
    { window, document, AbortController, Intl, Map, Set, console },
  );

  await registeredPage.load();
  assert.ok(calls.includes("/api/analytics/geography"));
  assert.ok(calls.includes("/api/analytics/cpm"));
  assert.ok(!calls.includes("/api/analytics/roi-trend"));
  assert.equal(elements.get("dashboard-country-list").children[0].children[0].textContent, "Brazil");
  assert.equal(elements.get("dashboard-country-list").children[0].children[1].textContent, "4");
  assert.equal(elements.get("dashboard-country-list").children[0].children[2].textContent, "活跃 3");
  assert.equal(elements.get("dashboard-language-list").children[0].children[0].textContent, "Portuguese");
  assert.match(elements.get("dashboard-cpm-12h").textContent, /12\.5|12.5/);
  assert.equal(elements.get("dashboard-cpm-24h").textContent, "10");
  assert.match(elements.get("dashboard-cpm-3d").textContent, /USD 10/);
  assert.match(elements.get("dashboard-cpm-3d").textContent, /BRL 20/);
  assert.equal(elements.get("dashboard-cpm-note").textContent, "多币种未换算");
  assert.equal(elements.get("dashboard-risk-high").textContent, "1");
  assert.equal(elements.get("dashboard-health-score").textContent, "80");
  assert.equal(chartCalls.length, 0, "retired recorded ROI trend chart is not drawn");

  const html = fs.readFileSync(path.join(root, "webapp/index.html"), "utf8");
  assert.match(html, /id="dashboard-country-list"/);
  assert.match(html, /id="dashboard-language-list"/);
  assert.match(html, /id="dashboard-cpm-12h"/);
  assert.doesNotMatch(html, /Based on recorded ROI values, not automatically calculated financial ROI\./);
  assert.doesNotMatch(html, /已录入 ROI/);
  console.log("M5.3 geography and CPM analytics UI: OK");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
