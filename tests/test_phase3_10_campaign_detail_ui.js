const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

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
    this.parentElement = null;
    this.open = false;
    this.attributes = new Map();
    Object.defineProperty(this, "text", {
      get: () => [this.textContent, this.value, ...this.children.map(child => child.text == null ? (child.value || child.textContent || "") : child.text)].join(" "),
    });
    const classes = new Set();
    this.classList = {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value),
      toggle: (value, force) => {
        const enabled = force === undefined ? !classes.has(value) : Boolean(force);
        if (enabled) classes.add(value); else classes.delete(value);
        return enabled;
      },
    };
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(type) {
    return this.listeners.get(type)?.size || 0;
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  append(...children) {
    children.forEach(child => this.appendChild(child));
  }

  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  contains(node) {
    return node === this || this.children.some(child => child.contains?.(node));
  }

  closest(selector) {
    if (selector === "[data-campaign-creator-action]" && this.dataset.campaignCreatorAction) return this;
    if (selector === "[data-submission-ai-review]" && this.dataset.submissionAiReview) return this;
    if (selector === "[data-submission-review]" && this.dataset.submissionReview) return this;
    return this.parentElement?.closest(selector) || null;
  }

  async dispatch(type, overrides = {}) {
    const event = { target: this, preventDefault() {}, ...overrides };
    for (const listener of [...(this.listeners.get(type) || [])]) await listener(event);
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function findAction(node, action, recordId) {
  if (
    node.dataset.campaignCreatorAction === action
    && String(node.dataset.campaignCreatorId) === String(recordId)
  ) return node;
  for (const child of node.children) {
    const match = findAction(child, action, recordId);
    if (match) return match;
  }
  return null;
}

function findSubmissionAction(node, property, recordId) {
  if (String(node.dataset[property] || "") === String(recordId)) return node;
  for (const child of node.children) {
    const match = findSubmissionAction(child, property, recordId);
    if (match) return match;
  }
  return null;
}

async function run() {
  const ids = [
    "campaign-detail-title", "campaign-detail-subtitle", "campaign-detail-back", "campaign-detail-delete",
    "campaign-detail-loading", "campaign-detail-error", "campaign-detail-error-message",
    "campaign-detail-retry", "campaign-detail-content", "campaign-detail-badges",
    "campaign-detail-tab-overview", "campaign-detail-tab-creators", "campaign-detail-tab-brief", "campaign-detail-tab-performance",
    "campaign-detail-panel-overview", "campaign-detail-panel-overview-risks", "campaign-detail-panel-creators", "campaign-detail-panel-brief", "campaign-detail-panel-brief-review", "campaign-detail-panel-performance",
    "campaign-performance-tab-overview", "campaign-performance-tab-details", "campaign-performance-overview", "campaign-performance-details",
    "campaign-detail-overview", "campaign-detail-goal", "campaign-detail-readonly",
    "campaign-creator-count", "campaign-creator-add-open", "campaign-creator-list-header", "campaign-creator-list-content", "campaign-creator-form-card",
    "campaign-creator-form-title", "campaign-creator-form", "campaign-creator-id",
    "campaign-creator-account-id", "campaign-account-picker", "campaign-account-summary",
    "campaign-account-options", "campaign-creator-stage", "campaign-creator-quote-currency",
    "campaign-creator-quote-unit-amount", "campaign-creator-quote-quantity",
    "campaign-creator-quote-unit", "campaign-creator-quote", "campaign-creator-cost",
    "campaign-creator-cost-currency", "campaign-creator-publish-links", "campaign-creator-publish-date",
    "campaign-creator-views", "campaign-creator-likes", "campaign-creator-comments",
    "campaign-creator-roi", "campaign-creator-performance-note", "campaign-creator-form-error",
    "campaign-creator-next-action", "campaign-creator-due-date",
    "campaign-creator-waiting-on", "campaign-creator-need-my-decision",
    "campaign-creator-form-save", "campaign-creator-form-cancel", "campaign-creator-empty",
    "campaign-inline-fx", "campaign-inline-fx-label", "campaign-inline-fx-currency",
    "campaign-inline-fx-rate", "campaign-inline-fx-save",
    "campaign-creator-table-wrap", "campaign-creator-list-body",
    "campaign-missing-publish-count", "campaign-missing-publish-empty",
    "campaign-missing-publish-table-wrap", "campaign-missing-publish-body",
    "campaign-brief-blocks", "campaign-brief-attachment-list", "campaign-brief-attachment-file",
    "campaign-brief-attachment-link", "campaign-brief-add-block", "campaign-brief-ai-extract",
    "campaign-brief-ai-status", "campaign-brief-save",
    "content-submission-relation", "content-submission-type", "content-submission-reference", "content-submission-file", "content-submission-list",
  ];
  const elements = new Map(ids.map(id => [id, new FakeElement(id)]));
  elements.get("campaign-creator-form-card").hidden = true;
  elements.get("campaign-creator-stage").value = "pending_contact";

  const document = {
    getElementById(id) {
      return elements.get(id) || null;
    },
    createElement() {
      return new FakeElement();
    },
  };

  let campaign = {
    campaign_id: "campaign_one",
    product_id: "product_one",
    product_name: "BlockBlast",
    name: "Brazil Launch",
    country: "Brazil",
    platform: "TikTok",
    start_date: "2026-08-01",
    end_date: "2026-08-31",
    status: "completed",
    budget: 1000,
    goal: "Launch",
    owner: "Maria",
    created_at: "2026-08-01T00:00:00Z",
    archived_at: null,
  };
  let campaignFailure = null;
  let missingPublishFailure = false;
  let missingPublishRecords = [];
  let fxRates = [{ currency_code: "USD", rate_per_usd: 1 }, { currency_code: "BRL", rate_per_usd: 5 }];
  let relations = [{
    id: "relation_one",
    campaign_id: "campaign_one",
    creator_id: "creator_one",
    creator_name: "Ana",
    agency_id: null,
    agency_name: null,
    account_id: "account_one",
    account_platform: "TikTok",
    account_url: "https://www.tiktok.com/@ana",
    stage: "executing",
    quote_currency: "USD",
    quote_unit_amount: 250,
    quote_quantity: 2,
    quote_unit: "reel",
    creator_quote: 500,
    cost: 400,
    cost_currency: "USD",
    publish_links: JSON.stringify(["https://www.tiktok.com/@ana/video/1"]),
    publish_date: "2026-08-10",
    views: 10000,
    likes: 500,
    comments: 20,
    roi: 2.5,
    performance_note: "Good",
    owner: "Maria",
    next_action: "Confirm brief",
    due_date: "2026-10-10",
    waiting_on: "creator",
    need_my_decision: false,
  }];
  const creators = [
    { creator_id: "creator_one", creator_name: "Ana", platform: "TikTok" },
    { creator_id: "creator_two", creator_name: "Bella", platform: "Instagram" },
    { creator_id: "creator_three", creator_name: "No Account", platform: "Instagram" },
  ];
  const accounts = {
    creator_one: [{ account_id: "account_one", platform: "TikTok", profile_url: "https://www.tiktok.com/@ana" }],
    creator_two: [{ account_id: "account_two", platform: "TikTok", profile_url: "https://www.tiktok.com/@bella" }],
  };
  const calls = [];
  let executionFailure = false;

  const api = {
    async get(url, options = {}) {
      calls.push({ method: "GET", url, signal: options.signal });
      if (url === "/api/campaigns/campaign_one") {
        if (campaignFailure) throw campaignFailure;
        if (!campaign) {
          const error = new Error("CAMPAIGN_NOT_FOUND");
          error.status = 404;
          throw error;
        }
        return { campaign: clone(campaign) };
      }
      if (url === "/api/campaigns/campaign_one/creators") return { campaign_creators: clone(relations) };
      if (url === "/api/campaigns/campaign_one/performance") return {
        totals: {}, publications: [], average_er: null, valid_er_count: 0, total_publications: 0,
      };
      if (url === "/api/settings/fx") return { rates: clone(fxRates) };
      if (url === "/api/publication-capture/security/session") return { csrf_token: "fixture-csrf" };
      if (url === "/api/campaigns/campaign_one/missing-publish-links") {
        if (missingPublishFailure) throw new Error("optional publishing data unavailable");
        return { missing_publish_links: clone(missingPublishRecords) };
      }
      if (url === "/api/campaigns/campaign_one/brief") return { brief: { title: "Launch brief", must_include: "Brand" } };
      if (url === "/api/campaign-creators/relation_one/submissions") return {
        submissions: [{ submission_id: "submission_one", content_type: "script", content_reference: "draft", review_status: "pending", review_note: "" }],
      };
      if (url === "/api/creator-library") return { records: clone(creators) };
      const creatorMatch = url.match(/^\/api\/creator-library\/(.+)$/);
      if (creatorMatch) return { accounts: clone(accounts[creatorMatch[1]] || []) };
      throw new Error(`Unexpected GET ${url}`);
    },
    async request(method, url, options = {}) {
      calls.push({
        method, url, payload: options.payload === undefined ? undefined : clone(options.payload),
        signal: options.signal, headers: clone(options.headers || {}),
      });
      if (method === "GET" && url === "/api/campaigns/campaign_one/publication-capture-batches/active") {
        assert.equal(options.headers["X-KOLConnect-Publication-Capture-CSRF"], "fixture-csrf");
        return { active: null };
      }
      throw new Error(`Unexpected ${method} ${url}`);
    },
    async post(url, payload, options = {}) {
      calls.push({ method: "POST", url, payload: clone(payload), signal: options.signal });
      if (url === "/api/settings/fx") {
        fxRates = fxRates.map(item => Object.hasOwn(payload.rates, item.currency_code)
          ? { ...item, rate_per_usd: payload.rates[item.currency_code] }
          : item);
        return { rates: clone(fxRates) };
      }
      if (url === "/api/content-submissions/submission_one/ai-review") {
        return { status: "success", human_review_status: "pending", findings: [{ finding_type: "required_missing" }] };
      }
      relations.push({
        id: "relation_two",
        campaign_id: "campaign_one",
        creator_id: payload.creator_id,
        creator_name: "Bella",
        agency_name: "Studio B",
        account_platform: "Instagram",
        account_url: "https://www.instagram.com/bella",
        ...clone(payload),
      });
      return { campaign_creator: clone(relations.at(-1)) };
    },
    async patch(url, payload, options = {}) {
      calls.push({ method: "PATCH", url, payload: clone(payload), signal: options.signal });
      if (url.endsWith("/execution")) {
        if (executionFailure) throw new Error("execution unavailable");
        const recordId = url.split("/").at(-2);
        relations = relations.map(item => item.id === recordId ? { ...item, ...clone(payload) } : item);
        return { execution: clone(relations.find(item => item.id === recordId)) };
      }
      const recordId = url.split("/").at(-1);
      relations = relations.map(item => item.id === recordId ? { ...item, ...clone(payload) } : item);
      return { campaign_creator: clone(relations.find(item => item.id === recordId)) };
    },
    async delete(url, options = {}) {
      calls.push({ method: "DELETE", url, signal: options.signal });
      if (url.startsWith("/api/campaign-creators/")) {
        const recordId = url.split("/").at(-1);
        const before = relations.length;
        relations = relations.filter(item => item.id !== recordId);
        return { deleted: relations.length !== before };
      }
      if (url === "/api/campaigns/campaign_one") {
        campaign = null;
        relations = [];
        return { deleted: true, removed_campaign_creators: 0 };
      }
      throw new Error(`Unexpected DELETE ${url}`);
    },
  };

  let registeredPage = null;
  const resources = [];
  function createResources() {
    const listeners = [];
    const controllers = [];
    const manager = {
      signal: new AbortController().signal,
      listen(target, type, listener) {
        target.addEventListener(type, listener);
        listeners.push({ target, type, listener });
      },
      createAbortController() {
        const controller = new AbortController();
        controllers.push(controller);
        return controller;
      },
      cleanup() {
        listeners.forEach(({ target, type, listener }) => target.removeEventListener(type, listener));
        controllers.forEach(controller => controller.abort());
      },
    };
    resources.push(manager);
    return manager;
  }

  const notices = [];
  const navigations = [];
  const translations = {
    campaignDetailCreatorCount: "{count} 位达人", campaignDetailRecordCount: "{count} 条", campaignDetailMissingPublishUnavailable: "待补发布链接暂不可用，请稍后重试。", campaignDetailMissingPublishOverdue: "已过发布日期，仍缺链接", campaignDetailMissingPublishPending: "仍缺发布链接", campaignDetailStageCompleted: "已完成",
    campaignDetailNoMissingPublish: "暂无缺失发布信息。", campaignDetailStageExecuting: "执行中", campaignDetailStageQuoted: "已报价",
    campaignDetailSelectCreator: "请选择达人", campaignDetailLoadingCreators: "正在加载达人...", campaignDetailAddCreator: "添加达人",
    campaignDetailSaveRelation: "保存合作记录", campaignSaving: "正在保存...", campaignDetailCreatorRequired: "请选择要加入 Campaign 的达人。",
    campaignDetailRateInvalid: "请输入大于 0 的汇率。",
    campaignDetailExecutionAccountRequired: "请选择本次合作使用的执行账号。", campaignDetailRelationUpdated: "达人合作记录已更新。",
    campaignDetailLoadingAccounts: "正在加载账号...", campaignDetailNoEligibleAccounts: "该达人暂无符合平台的账号",
    campaignDetailSelectPlannedAccount: "请选择计划发布账号", campaignDetailSelectedAccount: "已选择：{account}",
    campaignDetailSelectedAccounts: "已选择 {count} 个账号",
    campaignDetailCreatorAdded: "达人已加入 Campaign。", campaignDetailRelationSaveFailed: "合作记录保存失败。",
    campaignDetailExecutionPartialSave: "合作记录已保存，但下一步信息未保存：{reason}。请重试。",
    campaignDetailNotFound: "Campaign 不存在或已删除。", campaignDetailLoadFailed: "Campaign 详情加载失败，请稍后重试。",
    campaignDetailFirstPassFindings: "规则一审发现 {count} 项，人工审核状态未改变。", campaignDetailPendingHumanReview: "待人工审核",
    campaignDetailAiReviewUnavailable: "AI 一审：未配置（不影响人工审核）", campaignDetailRulesFirstPass: "规则一审",
    campaignDetailReviewApproved: "通过", campaignDetailReviewChangesRequested: "要求修改", campaignDetailReviewRejected: "拒绝",
    campaignDetailRemove: "移除", campaignEdit: "编辑", campaignDetailViewAccount: "查看账号", campaignDetailViewPublication: "查看发布内容",
    campaignDetailTitle: "Campaign 详情", campaignDetailSubtitle: "Campaign 执行与合作记录", campaignDetailCampaignMissing: "Campaign 数据不存在。",
    campaignDetailCreator: "达人", unnamedCreator: "未命名达人", creatorUnknownPlatform: "未知平台", campaignActive: "进行中", campaignArchived: "已归档",
    campaignStatusDraft: "草稿", campaignStatusSourcing: "招募中", campaignStatusRunning: "进行中", campaignStatusCompleted: "已完成",
  };
  function translate(key, params = {}) {
    return String(translations[key] || key).replace(/\{(\w+)\}/g, (_match, name) => params[name] ?? "");
  }
  const window = {
    KOLConnectAPI: api,
    KOLConnectApp: {
      t: translate,
      showSaved(message) { notices.push(message); },
      showError(error) { throw error; },
    },
    confirm() { return true; },
    KOLConnectPageResources: { create: createResources },
    KOLConnectPages: {
      registerPage(name, page) {
        assert.equal(name, "campaign-detail");
        registeredPage = page;
      },
      async navigate(name) { navigations.push(name); },
    },
  };

  const context = { window, document, console, AbortController, Intl, URL, JSON, Date, Map, Set };
  vm.runInNewContext(
    fs.readFileSync(path.join(root, "webapp/pages/campaign-detail.js"), "utf8"),
    context,
  );
  assert.ok(registeredPage, "campaign-detail page should register");

  await registeredPage.load({ campaignId: "campaign_one" });
  const initialCalls = calls.splice(0);
  assert.deepEqual(initialCalls.map(call => `${call.method} ${call.url}`).sort(), [
    "GET /api/campaigns/campaign_one",
    "GET /api/campaigns/campaign_one/creators",
    "GET /api/campaigns/campaign_one/missing-publish-links",
    "GET /api/campaigns/campaign_one/performance",
    "GET /api/campaigns/campaign_one/publication-capture-batches/active",
    "GET /api/publication-capture/security/session",
    "GET /api/settings/fx",
    "GET /api/campaigns/campaign_one/brief",
    "GET /api/campaigns/campaign_one/brief/ai",
    "GET /api/campaign-creators/relation_one/submissions",
  ].sort(), "initial load must use four read-only requests, including batched performance");
  assert.equal(elements.get("campaign-detail-title").textContent, "Brazil Launch");
  assert.equal(elements.get("campaign-creator-count").textContent, "1 位达人");
  assert.equal(elements.get("campaign-detail-panel-overview").hidden, false, "overview is the default detail tab");
  assert.equal(elements.get("campaign-detail-panel-creators").hidden, true, "creator table is not part of the overview");
  assert.equal(elements.get("campaign-detail-content").hidden, false);
  assert.equal(elements.get("campaign-creator-add-open").disabled, false);
  assert.match(elements.get("campaign-brief-blocks").text, /Launch brief|Brief/);
  const markup = fs.readFileSync(path.join(root, "webapp/index.html"), "utf8");
  for (const id of ["campaign-creator-next-action", "campaign-creator-due-date", "campaign-creator-waiting-on", "campaign-creator-need-my-decision"]) {
    assert.match(markup, new RegExp(`id="${id}"`), `${id} must be visible in the normal edit form`);
  }
  assert.match(markup, /data-i18n="campaignDetailDueActionHint"/);

  // Original currency stays authoritative; USD is a derived display only.
  relations[0].creator_quote = 500;
  relations[0].quote_currency = "BRL";
  await registeredPage.load({ campaignId: "campaign_one" });
  assert.equal(
    elements.get("campaign-creator-list-body").children[0].children[5].textContent,
    "BRL 500\n≈ USD 100",
  );
  assert.equal(relations[0].creator_quote, 500, "rendering must not rewrite the original business amount");
  fxRates = [{ currency_code: "USD", rate_per_usd: 1 }];
  await registeredPage.load({ campaignId: "campaign_one" });
  assert.equal(
    elements.get("campaign-creator-list-body").children[0].children[5].textContent,
    "BRL 500",
    "a missing rate must retain original currency without fabricating a USD value",
  );
  fxRates = [{ currency_code: "USD", rate_per_usd: 1 }, { currency_code: "BRL", rate_per_usd: 5 }];
  relations[0].creator_quote = 500;
  relations[0].quote_currency = "USD";

  missingPublishFailure = true;
  await registeredPage.load({ campaignId: "campaign_one" });
  assert.equal(elements.get("campaign-detail-error").hidden, true);
  assert.equal(elements.get("campaign-detail-content").hidden, false);
  assert.equal(elements.get("campaign-missing-publish-empty").textContent, "待补发布链接暂不可用，请稍后重试。");
  assert.equal(elements.get("campaign-detail-panel-overview-risks").hidden, false);
  missingPublishFailure = false;
  await registeredPage.load({ campaignId: "campaign_one" });
  assert.equal(elements.get("campaign-detail-panel-overview-risks").hidden, true);
  assert.equal(elements.get("campaign-missing-publish-table-wrap").hidden, true);

  missingPublishRecords = [
    {
      campaign_name: "Brazil Launch", creator_name: "Ana", stage: "executing",
      publish_date: "2026-08-20", publish_links: "", overdue: "true", risk_level: "high",
    },
    {
      campaign_name: "Brazil Launch", creator_name: "Bella", stage: "completed",
      publish_date: "2026-09-01", publish_links: "", overdue: "false", risk_level: "low",
    },
  ];
  await registeredPage.load({ campaignId: "campaign_one" });
  assert.equal(elements.get("campaign-detail-panel-overview-risks").hidden, false);
  assert.equal(elements.get("campaign-missing-publish-table-wrap").hidden, false);
  assert.equal(elements.get("campaign-missing-publish-empty").hidden, true);
  assert.equal(elements.get("campaign-missing-publish-count").textContent, "2 条");
  const overdueRow = elements.get("campaign-missing-publish-body").children[0];
  const pendingRow = elements.get("campaign-missing-publish-body").children[1];
  assert.equal(overdueRow.children[1].textContent, "Ana");
  assert.equal(overdueRow.children[2].textContent, "执行中");
  assert.equal(overdueRow.children[5].textContent, "已过发布日期，仍缺链接");
  assert.equal(pendingRow.children[1].textContent, "Bella");
  assert.equal(pendingRow.children[2].textContent, "已完成");
  assert.equal(pendingRow.children[5].textContent, "仍缺发布链接");
  const missingPublishText = [
    overdueRow.children[0].textContent, overdueRow.children[5].textContent,
    pendingRow.children[0].textContent, pendingRow.children[5].textContent,
  ].join(" ");
  assert.doesNotMatch(missingPublishText, /HIGH|LOW|Risk/i);
  missingPublishRecords = [];

  const originalRelations = relations;
  relations = [];
  [
    "campaign-missing-publish-count", "campaign-missing-publish-empty",
    "campaign-missing-publish-table-wrap", "campaign-missing-publish-body",
  ].forEach(id => elements.delete(id));
  await registeredPage.load({ campaignId: "campaign_one" });
  assert.equal(elements.get("campaign-creator-count").textContent, "0 位达人");
  assert.equal(elements.get("campaign-detail-error").hidden, true);
  assert.equal(elements.get("campaign-detail-content").hidden, false);
  relations = originalRelations.filter(item => item.id === "relation_one");
  fxRates = [
    { currency_code: "USD", rate_per_usd: 1 },
    { currency_code: "CNY", rate_per_usd: null },
    { currency_code: "BRL", rate_per_usd: null },
    { currency_code: "EUR", rate_per_usd: 0.9 },
    { currency_code: "GBP", rate_per_usd: null },
    { currency_code: "XYZ", rate_per_usd: null },
    { currency_code: undefined, rate_per_usd: null },
  ];
  await registeredPage.load({ campaignId: "campaign_one" });
  calls.splice(0);

  const quoteCurrencyOptions = elements.get("campaign-creator-quote-currency").children;
  assert.ok(quoteCurrencyOptions.some(option => option.value === "XYZ" && option.textContent === "XYZ"), "a valid unknown stored currency must remain selectable");
  assert.equal(quoteCurrencyOptions.some(option => option.textContent === "undefined"), false, "missing currency metadata must never render as undefined");

  registeredPage.bind();
  assert.equal(elements.get("campaign-creator-add-open").listenerCount("click"), 1);
  const performanceCallsBeforeSwitch = calls.length;
  await elements.get("campaign-detail-tab-performance").dispatch("click");
  assert.equal(elements.get("campaign-detail-panel-performance").hidden, false, "Performance tab opens the performance workspace");
  assert.equal(elements.get("campaign-performance-overview").hidden, false, "aggregate performance is the default subview");
  await elements.get("campaign-performance-tab-details").dispatch("click");
  assert.equal(elements.get("campaign-performance-overview").hidden, true, "content cards are separated from aggregate metrics");
  assert.equal(elements.get("campaign-performance-details").hidden, false);
  assert.equal(calls.length, performanceCallsBeforeSwitch, "performance view switching must not refetch data");
  await elements.get("campaign-performance-tab-overview").dispatch("click");
  assert.equal(elements.get("campaign-performance-overview").hidden, false);
  assert.equal(elements.get("campaign-performance-details").hidden, true);
  await elements.get("campaign-detail-tab-creators").dispatch("click");
  assert.equal(elements.get("campaign-detail-panel-creators").hidden, false, "creator tab exposes cooperation management");
  assert.equal(elements.get("campaign-detail-panel-overview").hidden, true, "tab changes remove inactive panels from layout");
  const firstPassButton = findSubmissionAction(elements.get("content-submission-list"), "submissionAiReview", "submission_one");
  assert.ok(firstPassButton, "content submission should expose a rules-first-pass action");
  await elements.get("content-submission-list").dispatch("click", { target: firstPassButton });
  assert.ok(calls.splice(0).some(call => call.method === "POST" && call.url === "/api/content-submissions/submission_one/ai-review"));
  assert.match(elements.get("content-submission-list").children[0].children[3].textContent, /人工审核状态未改变/);
  campaignFailure = Object.assign(new Error("server details unavailable"), { status: 500 });
  await elements.get("campaign-detail-retry").dispatch("click");
  assert.equal(elements.get("campaign-detail-error").hidden, false);
  assert.equal(elements.get("campaign-detail-content").hidden, false);
  campaignFailure = null;
  await elements.get("campaign-detail-retry").dispatch("click");
  assert.equal(elements.get("campaign-detail-error").hidden, true);
  calls.splice(0);
  await elements.get("campaign-creator-add-open").dispatch("click");
  assert.equal(elements.get("campaign-creator-list-header").hidden, true, "creator editor must hide the list heading");
  assert.equal(elements.get("campaign-creator-list-content").hidden, true, "creator editor must hide the list content");
  assert.equal(calls.splice(0)[0].url, "/api/creator-library");
  elements.get("campaign-creator-id").value = "creator_two";
  await elements.get("campaign-creator-id").dispatch("change");
  assert.equal(calls.splice(0)[0].url, "/api/creator-library/creator_two");
  const picker = elements.get("campaign-account-picker");
  const optionList = elements.get("campaign-account-options");
  assert.equal(optionList.hidden, false, "eligible accounts must expose the menu content");
  assert.equal(optionList.children.length, 1);
  assert.equal(optionList.children[0].children[0].type, "checkbox");
  assert.match(optionList.children[0].children[1].textContent, /TikTok/);
  picker.open = true;
  elements.get("campaign-creator-id").value = "creator_three";
  await elements.get("campaign-creator-id").dispatch("change");
  assert.equal(calls.splice(0)[0].url, "/api/creator-library/creator_three");
  assert.equal(picker.open, false, "no-account transition must close the menu");
  assert.equal(optionList.hidden, true, "no-account transition must remove the menu from layout");
  assert.equal(optionList.children.length, 0, "stale options must be cleared");
  assert.equal(picker.getAttribute("aria-disabled"), "true");
  elements.get("campaign-creator-id").value = "creator_two";
  await elements.get("campaign-creator-id").dispatch("change");
  assert.equal(optionList.hidden, false, "switching back must restore only the current creator options");
  assert.equal(optionList.children.length, 1);
  elements.get("campaign-creator-account-id").value = "account_two";
  elements.get("campaign-creator-stage").value = "quoted";
  elements.get("campaign-creator-quote-currency").value = "USD";
  elements.get("campaign-creator-cost-currency").value = "BRL";
  await elements.get("campaign-creator-cost-currency").dispatch("change");
  assert.equal(elements.get("campaign-inline-fx").hidden, false);
  for (const invalid of ["", "0", "-1", "not-a-number", "Infinity"]) {
    elements.get("campaign-inline-fx-rate").value = invalid;
    await elements.get("campaign-inline-fx-save").dispatch("click");
    assert.equal(elements.get("campaign-creator-form-error").textContent, "请输入大于 0 的汇率。");
    assert.equal(calls.length, 0, `invalid rate ${JSON.stringify(invalid)} must not POST`);
  }
  elements.get("campaign-inline-fx-rate").value = "5";
  const relationCountBeforeFx = relations.length;
  await elements.get("campaign-inline-fx-save").dispatch("click");
  const fxCalls = calls.splice(0);
  assert.equal(fxCalls.length, 1, "inline FX save must not trigger CampaignCreator add/update");
  assert.equal(fxCalls[0].url, "/api/settings/fx");
  assert.deepEqual(fxCalls[0].payload, { rates: { BRL: 5 } }, "only the selected currency may be submitted");
  assert.equal(fxRates.find(item => item.currency_code === "CNY").rate_per_usd, null);
  assert.equal(fxRates.find(item => item.currency_code === "GBP").rate_per_usd, null);
  assert.equal(fxRates.find(item => item.currency_code === "EUR").rate_per_usd, 0.9, "existing configured rate must be preserved");
  assert.equal(relations.length, relationCountBeforeFx);
  elements.get("campaign-creator-quote-unit-amount").value = "100";
  elements.get("campaign-creator-quote-quantity").value = "2";
  elements.get("campaign-creator-quote-unit").value = "video";
  await elements.get("campaign-creator-quote-quantity").dispatch("input");
  elements.get("campaign-creator-next-action").value = "Send proposal";
  elements.get("campaign-creator-due-date").value = "2026-10-10";
  elements.get("campaign-creator-waiting-on").value = "creator";
  executionFailure = true;
  const noticesBeforeAdd = notices.length;
  await elements.get("campaign-creator-form").dispatch("submit");
  const addCalls = calls.splice(0);
  const postCall = addCalls.find(call => call.method === "POST");
  assert.equal(postCall.url, "/api/campaigns/campaign_one/creators");
  assert.equal(postCall.payload.creator_id, "creator_two");
  assert.equal(postCall.payload.account_id, "account_two");
  assert.equal(postCall.payload.creator_quote, "200");
  assert.equal(postCall.payload.quote_currency, "USD");
  assert.equal(relations.length, 2);
  assert.ok(addCalls.some(call => call.url === "/api/campaign-creators/relation_two/execution"));
  assert.equal(notices.length, noticesBeforeAdd, "partial create must not report full success");
  assert.equal(elements.get("campaign-creator-form-card").hidden, false);
  executionFailure = false;
  await elements.get("campaign-creator-form").dispatch("submit");
  const retryCalls = calls.splice(0);
  assert.equal(retryCalls.filter(call => call.method === "POST" && call.url === "/api/campaigns/campaign_one/creators").length, 0,
    "retry must not create a duplicate CampaignCreator");
  assert.ok(retryCalls.some(call => call.url === "/api/campaign-creators/relation_two/execution"));
  assert.equal(relations.length, 2);
  assert.equal(relations[1].next_action, "Send proposal");

  const legacyEditButton = findAction(elements.get("campaign-creator-list-body"), "edit", "relation_one");
  assert.ok(legacyEditButton, "active Campaign should expose relation edit action");
  await elements.get("campaign-creator-list-body").dispatch("click", { target: legacyEditButton });
  const unitSelect = elements.get("campaign-creator-quote-unit");
  assert.equal(unitSelect.value, "reel", "legacy Reel records must still open");
  assert.deepEqual(
    unitSelect.children.map(child => child.value),
    ["", "video", "post", "package", "other", "reel"],
    "create/edit choices stay converged, with the existing unit kept for save compatibility"
  );
  await elements.get("campaign-creator-form").dispatch("submit");
  const legacyPatch = calls.splice(0).find(call => call.method === "PATCH");
  assert.equal(legacyPatch.payload.quote_unit, "reel", "legacy Reel records must still save without conversion");

  const editButton = findAction(elements.get("campaign-creator-list-body"), "edit", "relation_one");
  assert.ok(editButton, "active Campaign should expose relation edit action");
  await elements.get("campaign-creator-list-body").dispatch("click", { target: editButton });
  assert.equal(elements.get("campaign-creator-next-action").value, "Confirm brief");
  assert.equal(elements.get("campaign-creator-due-date").value, "2026-10-10");
  assert.equal(elements.get("campaign-creator-waiting-on").value, "creator");
  assert.equal(elements.get("campaign-creator-need-my-decision").checked, false);
  elements.get("campaign-creator-account-id").value = "account_one";
  elements.get("campaign-creator-stage").value = "completed";
  elements.get("campaign-creator-quote-currency").value = "BRL";
  elements.get("campaign-creator-quote-unit-amount").value = "500";
  elements.get("campaign-creator-quote-quantity").value = "3";
  elements.get("campaign-creator-quote-unit").value = "video";
  await elements.get("campaign-creator-quote-quantity").dispatch("input");
  elements.get("campaign-creator-cost").value = "1400";
  elements.get("campaign-creator-cost-currency").value = "BRL";
  elements.get("campaign-creator-publish-links").value = "https://www.tiktok.com/@ana/video/2";
  elements.get("campaign-creator-publish-date").value = "2026-08-20";
  elements.get("campaign-creator-views").value = "12000";
  elements.get("campaign-creator-likes").value = "800";
  elements.get("campaign-creator-comments").value = "35";
  elements.get("campaign-creator-performance-note").value = "Strong result";
  await elements.get("campaign-creator-form").dispatch("submit");
  const editCalls = calls.splice(0);
  const patchCall = editCalls.find(call => call.method === "PATCH");
  assert.equal(patchCall.url, "/api/campaign-creators/relation_one");
  assert.equal(patchCall.payload.stage, "completed");
  assert.equal(patchCall.payload.account_id, "account_one");
  assert.equal(patchCall.payload.creator_quote, "1500");
  assert.equal(patchCall.payload.quote_currency, "BRL");
  assert.equal(patchCall.payload.quote_unit_amount, "500");
  assert.equal(patchCall.payload.quote_quantity, "3");
  assert.equal(patchCall.payload.quote_unit, "video");
  assert.equal(patchCall.payload.cost, "1400");
  assert.equal(patchCall.payload.cost_currency, "BRL");
  assert.deepEqual(patchCall.payload.publish_links, ["https://www.tiktok.com/@ana/video/2"]);
  assert.equal(patchCall.payload.publish_date, "2026-08-20");
  assert.equal(patchCall.payload.views, "12000");
  assert.equal(patchCall.payload.likes, "800");
  assert.equal(patchCall.payload.comments, "35");
  assert.equal(patchCall.payload.roi, undefined);
  assert.ok(!Object.prototype.hasOwnProperty.call(patchCall.payload, "roi"));
  assert.equal(patchCall.payload.performance_note, "Strong result");
  assert.equal(editCalls.filter(call => call.url.endsWith("/execution")).length, 0, "unrelated edits must preserve execution fields without a second write");
  assert.equal(relations[0].next_action, "Confirm brief");
  assert.equal(relations[0].owner, "Maria");

  const editAgain = findAction(elements.get("campaign-creator-list-body"), "edit", "relation_one");
  await elements.get("campaign-creator-list-body").dispatch("click", { target: editAgain });
  elements.get("campaign-creator-next-action").value = "Approve final quote";
  elements.get("campaign-creator-due-date").value = "2026-10-12";
  elements.get("campaign-creator-waiting-on").value = "internal";
  elements.get("campaign-creator-need-my-decision").checked = true;
  await elements.get("campaign-creator-form").dispatch("submit");
  const actionCalls = calls.splice(0);
  const actionPatch = actionCalls.find(call => call.url === "/api/campaign-creators/relation_one/execution");
  assert.ok(actionPatch, "normal edit must use the existing execution endpoint");
  assert.deepEqual(actionPatch.payload, {
    next_action: "Approve final quote", due_date: "2026-10-12", waiting_on: "internal", need_my_decision: true,
  });
  assert.equal(relations[0].stage, "completed");
  assert.equal(relations[0].owner, "Maria");
  const reopen = findAction(elements.get("campaign-creator-list-body"), "edit", "relation_one");
  await elements.get("campaign-creator-list-body").dispatch("click", { target: reopen });
  assert.equal(elements.get("campaign-creator-next-action").value, "Approve final quote");
  assert.equal(elements.get("campaign-creator-due-date").value, "2026-10-12");
  assert.equal(elements.get("campaign-creator-waiting-on").value, "internal");
  assert.equal(elements.get("campaign-creator-need-my-decision").checked, true);
  elements.get("campaign-creator-next-action").value = "Call client";
  executionFailure = true;
  const noticeCount = notices.length;
  await elements.get("campaign-creator-form").dispatch("submit");
  assert.equal(notices.length, noticeCount, "partial save must not report success");
  assert.equal(elements.get("campaign-creator-form-card").hidden, false, "failed execution save stays editable");
  assert.match(elements.get("campaign-creator-form-error").textContent, /execution unavailable/);
  executionFailure = false;
  await elements.get("campaign-creator-form").dispatch("submit");
  assert.equal(relations[0].next_action, "Call client", "retry persists the execution edit");
  calls.splice(0);

  const removeActiveButton = findAction(elements.get("campaign-creator-list-body"), "remove", "relation_two");
  assert.ok(removeActiveButton, "active Campaign should expose relation remove action");
  await elements.get("campaign-creator-list-body").dispatch("click", { target: removeActiveButton });
  assert.equal(relations.some(item => item.id === "relation_two"), false);
  assert.ok(calls.splice(0).some(call => call.method === "DELETE" && call.url === "/api/campaign-creators/relation_two"));

  await registeredPage.unbind();
  assert.equal(elements.get("campaign-creator-add-open").listenerCount("click"), 0);

  campaign = null;
  await registeredPage.load({ campaignId: "campaign_one" });
  assert.equal(elements.get("campaign-detail-error").hidden, false);
  assert.equal(elements.get("campaign-detail-error-message").textContent, "Campaign 不存在或已删除。");
  [
    "campaign-missing-publish-count", "campaign-missing-publish-empty",
    "campaign-missing-publish-table-wrap", "campaign-missing-publish-body",
  ].forEach(id => elements.set(id, new FakeElement(id)));
  registeredPage.bind();
  campaign = {
    campaign_id: "campaign_one", product_name: "BlockBlast", name: "Restored",
    status: "draft", archived_at: null,
  };
  relations = [];
  await elements.get("campaign-detail-retry").dispatch("click");
  assert.equal(elements.get("campaign-detail-title").textContent, "Restored");
  assert.equal(elements.get("campaign-detail-content").hidden, false);
  await registeredPage.unbind();
  relations = originalRelations;
  campaign.archived_at = "2026-08-30T00:00:00Z";
  await registeredPage.load({ campaignId: "campaign_one" });
  registeredPage.bind();
  assert.equal(elements.get("campaign-creator-add-open").disabled, true);
  assert.equal(elements.get("campaign-detail-readonly").hidden, false);
  assert.equal(findAction(elements.get("campaign-creator-list-body"), "edit", "relation_one"), null);
  const removeArchivedButton = findAction(elements.get("campaign-creator-list-body"), "remove", "relation_one");
  assert.ok(removeArchivedButton, "archived Campaign must still allow relation removal");
  await elements.get("campaign-creator-list-body").dispatch("click", { target: removeArchivedButton });
  assert.equal(relations.length, 0);
  assert.ok(calls.splice(0).some(call => call.method === "DELETE" && call.url === "/api/campaign-creators/relation_one"));
  await elements.get("campaign-detail-delete").dispatch("click");
  assert.ok(calls.splice(0).some(call => call.method === "DELETE" && call.url === "/api/campaigns/campaign_one"));
  assert.equal(navigations.at(-1), "campaigns");
  assert.equal(elements.get("campaign-creator-add-open").listenerCount("click"), 1);
  await registeredPage.unbind();
  assert.equal(elements.get("campaign-creator-add-open").listenerCount("click"), 0);

  const source = fs.readFileSync(path.join(root, "webapp/pages/campaign-detail.js"), "utf8");
  const campaignsSource = fs.readFileSync(path.join(root, "webapp/pages/campaigns.js"), "utf8");
  assert.doesNotMatch(source, /\bfetch\s*\(/, "page must use api-client rather than direct fetch");
  assert.match(source, /Promise\.all\s*\(/, "initial detail requests should run in parallel");
  assert.match(source, /error\?\.status === 404/, "not-found must remain distinct from a load error");
  const styles = fs.readFileSync(path.join(root, "webapp/styles.css"), "utf8");
  const spec = fs.readFileSync(path.join(root, "packaging/spec/KOLConnect.spec"), "utf8");
  const html = fs.readFileSync(path.join(root, "webapp/index.html"), "utf8");
  assert.match(styles, /\.campaign-detail-error\[hidden\]\s*\{\s*display:\s*none/);
  assert.match(spec, /PROJECT_ROOT\s*\/\s*"webapp"/);
  assert.match(html, /<script src="pages\/campaign-detail\.js"><\/script>/);
  assert.match(html, /待补发布链接/);
  assert.doesNotMatch(html, /发布风险/);
  assert.doesNotMatch(html, /data-i18n="campaignDetailTableRisk"/);
  assert.doesNotMatch(html, />Risk</);
  assert.match(html, /data-i18n="campaignDetailTableCampaign">项目</);
  assert.match(html, /data-i18n="campaignDetailTableCreator">达人</);
  assert.match(html, /data-i18n="campaignDetailTableStage">合作阶段</);
  assert.match(html, /data-i18n="campaignDetailTablePublishDate">发布日期</);
  assert.match(html, /data-i18n="campaignDetailTablePublishLink">发布链接</);
  assert.match(html, /data-i18n="campaignDetailTablePublishNote">说明</);
  assert.match(html, /id="campaign-creator-quote-unit"/);
  assert.match(html, /option value="video"/);
  assert.match(html, /option value="post"/);
  assert.match(html, /option value="package"/);
  assert.match(html, /option value="other"/);
  assert.doesNotMatch(html, /option value="reel"/);
  assert.doesNotMatch(html, /option value="short"/);
  assert.doesNotMatch(html, /option value="story"/);
  assert.match(source, /DEFAULT_QUOTE_UNITS/);
  assert.match(source, /syncQuoteUnitOptions/);
  assert.match(campaignsSource, /createAction\("detail"/, "Campaign list must provide a detail action");
  assert.match(campaignsSource, /navigate\("campaign-detail",\s*\{\s*campaignId\s*\}\)/, "detail action must navigate with campaign id");
  assert.ok(notices.length >= 2, "add and edit should show saved feedback");
  console.log("Phase 3.10 Campaign Detail UI tests passed");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
