"use strict";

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
    this._textContent = "";
    Object.defineProperty(this, "textContent", {
      get: () => this.children.length
        ? this.children.map(child => child.textContent || "").join("")
        : this._textContent,
      set: value => {
        this._textContent = String(value ?? "");
        this.children = [];
      },
    });
    this.value = "";
    this.title = "";
    this.type = "";
    this.href = "";
    this.target = "";
    this.rel = "";
    this.className = "";
    this.files = [];
    this.parentElement = null;
    this.attributes = new Map();
    Object.defineProperty(this, "text", {
      get: () => [this.textContent, this.value].filter(Boolean).join(" "),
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
    if (selector === "[data-submission-ai-review]" && this.dataset.submissionAiReview) return this;
    if (selector === "[data-submission-review]" && this.dataset.submissionReview) return this;
    return this.parentElement?.closest(selector) || null;
  }

  click() {}

  async dispatch(type, overrides = {}) {
    const event = { target: this, preventDefault() {}, ...overrides };
    for (const listener of [...(this.listeners.get(type) || [])]) await listener(event);
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function cardText(card) {
  return card?.text || "";
}

function findByDataset(node, property, recordId) {
  if (String(node.dataset[property] || "") === String(recordId)) return node;
  for (const child of node.children) {
    const match = findByDataset(child, property, recordId);
    if (match) return match;
  }
  return null;
}

function findRemoveButton(node) {
  if (String(node._textContent || "") === "移除附件") return node;
  for (const child of node.children) {
    const match = findRemoveButton(child);
    if (match) return match;
  }
  return null;
}

function flushAsync() {
  return new Promise(resolve => setTimeout(resolve, 0));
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
    "campaign-brief-ai-status", "campaign-brief-save", "campaign-brief-attachment-add-file", "campaign-brief-attachment-add-link",
    "content-submission-relation", "content-submission-type", "content-submission-reference", "content-submission-reference-hint",
    "content-submission-file", "content-submission-add-file", "content-submission-link", "content-submission-add-link",
    "content-submission-create", "content-submission-pending", "content-submission-pending-list", "content-submission-list",
  ];
  const elements = new Map(ids.map(id => [id, new FakeElement(id)]));
  elements.get("campaign-creator-form-card").hidden = true;
  elements.get("campaign-creator-stage").value = "pending_contact";
  elements.get("content-submission-type").value = "script";
  elements.get("content-submission-pending").hidden = true;

  const document = {
    getElementById(id) {
      return elements.get(id) || null;
    },
    createElement() {
      return new FakeElement();
    },
  };

  let submissions = [
    {
      submission_id: "submission_empty",
      content_type: "copy",
      content_reference: "",
      review_status: "changes_requested",
      review_note: "",
      attachments: [],
    },
    {
      submission_id: "submission_attached",
      content_type: "copy",
      content_reference: "",
      review_status: "approved",
      review_note: "人工已通过",
      attachments: [{ kind: "file", filename: "script.pdf", attachment_id: "att_1" }],
    },
    {
      submission_id: "submission_wrapped",
      content_type: "script",
      content_reference: "draft",
      review_status: "pending",
      review_note: "",
      attachments: [],
    },
    {
      submission_id: "submission_no_rules",
      content_type: "script",
      content_reference: "draft",
      review_status: "rejected",
      review_note: "",
      attachments: [],
    },
    {
      submission_id: "submission_no_brief",
      content_type: "script",
      content_reference: "draft",
      review_status: "pending",
      review_note: "",
      attachments: [],
    },
  ];
  const calls = [];
  const errors = [];
  const notices = [];

  const api = {
    async get(url) {
      calls.push({ method: "GET", url });
      if (url === "/api/campaigns/campaign_one") {
        return {
          campaign: {
            campaign_id: "campaign_one", product_id: "product_one", product_name: "BlockBlast",
            name: "Brazil Launch", country: "Brazil", platform: "TikTok", start_date: "2026-08-01",
            end_date: "2026-08-31", status: "running", budget: 1000, goal: "Launch", owner: "Maria",
            created_at: "2026-08-01T00:00:00Z", archived_at: null,
          },
        };
      }
      if (url === "/api/campaigns/campaign_one/creators") {
        return {
          campaign_creators: [{
            id: "relation_one", campaign_id: "campaign_one", creator_id: "creator_one",
            creator_name: "Ada", stage: "executing",
          }],
        };
      }
      if (url === "/api/campaigns/campaign_one/performance") {
        return { totals: {}, publications: [], average_er: null, valid_er_count: 0, total_publications: 0 };
      }
      if (url === "/api/settings/fx") return { rates: [] };
      if (url === "/api/publication-capture/security/session") return { csrf_token: "fixture-csrf" };
      if (url === "/api/campaigns/campaign_one/missing-publish-links") return { missing_publish_links: [] };
      if (url === "/api/campaigns/campaign_one/brief") return { brief: { title: "Launch brief" } };
      if (url === "/api/campaigns/campaign_one/brief/ai") return { capability: { enabled: false, key_configured: false } };
      if (url === "/api/campaign-creators/relation_one/submissions") return { submissions: clone(submissions) };
      throw new Error(`Unexpected GET ${url}`);
    },
    async request(method, url) {
      calls.push({ method, url });
      if (method === "GET" && url === "/api/campaigns/campaign_one/publication-capture-batches/active") {
        return { active: null };
      }
      throw new Error(`Unexpected ${method} ${url}`);
    },
    async post(url, payload) {
      calls.push({ method: "POST", url, payload: clone(payload) });
      if (url === "/api/content-submissions/submission_wrapped/ai-review") {
        return {
          ok: true,
          ai_review: { status: "success", human_review_status: "pending", findings: [{ finding_type: "required_missing" }] },
        };
      }
      if (url === "/api/content-submissions/submission_no_rules/ai-review") {
        return { ok: true, ai_review: { status: "unavailable", reason: "brief_rules_not_configured", findings: [] } };
      }
      if (url === "/api/content-submissions/submission_no_brief/ai-review") {
        return { ok: true, ai_review: { status: "unavailable", reason: "brief_not_configured", findings: [] } };
      }
      if (url === "/api/campaign-creators/relation_one/submissions") {
        submissions.push({
          submission_id: "submission_created",
          content_type: payload.content_type,
          content_reference: payload.content_reference,
          review_status: "pending",
          review_note: "",
          attachments: Array.isArray(payload.attachments) ? clone(payload.attachments) : [],
        });
        return { submission: submissions.at(-1) };
      }
      throw new Error(`Unexpected POST ${url}`);
    },
    async patch() {
      throw new Error("Unexpected PATCH");
    },
  };

  const translations = {
    campaignDetailPendingHumanReview: "待人工审核",
    campaignDetailReviewApproved: "通过",
    campaignDetailReviewChangesRequested: "要求修改",
    campaignDetailReviewRejected: "拒绝",
    campaignDetailAiReviewUnavailable: "尚未填写人工审核备注。Brief 规则初审不会改人工审核状态。",
    campaignDetailRulesFirstPass: "规则一审",
    campaignDetailRulesFirstPassHint: "对照 Brief「必须包含」和「禁止表达」的确定规则初审，不是大模型审稿，也不会改人工审核状态。",
    campaignDetailFirstPassFindings: "规则一审发现 {count} 项，人工审核状态未改变。",
    campaignDetailFirstPassClear: "规则一审未发现 Brief 明确规则冲突，仍需人工审核。",
    campaignDetailFirstPassBriefMissing: "尚未配置 Campaign Brief，无法进行规则初审。人工审核状态未改变。",
    campaignDetailFirstPassNoRules: "当前 Brief 没有「必须包含」或「禁止表达」规则，无法进行规则初审。人工审核状态未改变。",
    campaignDetailMissingContentReference: "未填写内容或链接引用",
    campaignDetailContentReferenceHint: "可粘贴完整 http(s) 链接；只写 https:// 不是有效链接。视频请用链接提交，不要上传视频文件。",
    campaignDetailVideoDraftHint: "视频审核稿请粘贴完整 http(s) 视频链接，不要上传视频文件。只写 https:// 不是有效链接。",
    campaignDetailInvalidLink: "链接无效，仅支持 http 或 https。",
    campaignDetailAttachmentTooLarge: "单个附件不能超过 8MB。",
    campaignDetailVideoFileNotAllowed: "请不要上传视频文件，改为粘贴视频链接。",
    campaignDetailRemoveAttachment: "移除附件",
    campaignDetailUploadFile: "上传文件或图片",
    campaignDetailOpenAttachment: "打开附件",
    campaignDetailCreatorCount: "{count} 位达人",
    campaignDetailRecordCount: "{count} 条",
    campaignDetailTitle: "Campaign 详情",
    campaignDetailSubtitle: "Campaign 执行与合作记录",
    campaignDetailCampaignMissing: "Campaign 数据不存在。",
    campaignDetailNotFound: "Campaign 不存在或已删除。",
    campaignDetailLoadFailed: "Campaign 详情加载失败，请稍后重试。",
    campaignDetailNoCreators: "暂无达人",
    campaignStatusRunning: "进行中",
    campaignDetailStageExecuting: "执行中",
    campaignActive: "进行中",
    campaignDetailBriefAiChecking: "正在检查 AI 配置...",
    campaignDetailBriefAiReady: "已配置 AI。",
    creatorAiDecisionPrompt: "请先配置 AI。",
    creatorAiProviderUnavailable: "AI 不可用。",
    creatorAiProviderDisabled: "AI 已关闭。",
  };
  function translate(key, params = {}) {
    return String(translations[key] || key).replace(/\{(\w+)\}/g, (_match, name) => params[name] ?? "");
  }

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

  const window = {
    KOLConnectAPI: api,
    KOLConnectApp: {
      t: translate,
      showSaved(message) { notices.push(message); },
      showError(error) { errors.push(String(error?.message || error)); },
    },
    confirm() { return true; },
    KOLConnectPageResources: { create: createResources },
    KOLConnectPages: {
      registerPage(name, page) {
        assert.equal(name, "campaign-detail");
        registeredPage = page;
      },
      async navigate() {},
    },
  };

  class StubFileReader {
    constructor() {
      this.result = "";
      this.error = null;
      this.onload = null;
      this.onerror = null;
    }
    readAsDataURL(file) {
      const content = file._content == null ? "hello" : String(file._content);
      this.result = `data:${file.type || "application/octet-stream"};base64,${Buffer.from(content).toString("base64")}`;
      Promise.resolve().then(() => this.onload && this.onload());
    }
  }
  function stubFile(name, size, type, content = "hello") {
    return { name, size, type, _content: content };
  }

  const context = { window, document, console, AbortController, Intl, URL, JSON, Date, Map, Set, FileReader: StubFileReader, Buffer };
  vm.runInNewContext(
    fs.readFileSync(path.join(root, "webapp/pages/campaign-detail.js"), "utf8"),
    context,
  );
  assert.ok(registeredPage, "campaign-detail page should register");

  await registeredPage.load({ campaignId: "campaign_one" });
  registeredPage.bind();

  const list = elements.get("content-submission-list");
  const cards = list.children;
  assert.equal(cards.length, 5);

  assert.match(cardText(cards[0]), /copy · 要求修改/);
  assert.match(cardText(cards[0]), /未填写内容或链接引用/);
  assert.doesNotMatch(cardText(cards[0]), /\s--\s/);
  assert.doesNotMatch(cards[0].children[0].textContent, /changes_requested/);

  assert.match(cardText(cards[1]), /copy · 通过/);
  assert.match(cardText(cards[1]), /script\.pdf/);
  assert.doesNotMatch(cardText(cards[1]), /未填写内容或链接引用/);
  assert.doesNotMatch(cardText(cards[1]), /^\s*--/);
  assert.doesNotMatch(cards[1].children[1].textContent, /^--$/);

  assert.match(cardText(cards[2]), /script · 待人工审核/);
  assert.match(cardText(cards[3]), /script · 拒绝/);

  assert.equal(
    elements.get("content-submission-reference-hint").textContent,
    translations.campaignDetailContentReferenceHint,
  );
  elements.get("content-submission-type").value = "video_draft";
  await elements.get("content-submission-type").dispatch("change");
  assert.equal(
    elements.get("content-submission-reference-hint").textContent,
    translations.campaignDetailVideoDraftHint,
  );
  elements.get("content-submission-type").value = "copy";
  await elements.get("content-submission-type").dispatch("change");

  const wrappedButton = findByDataset(list, "submissionAiReview", "submission_wrapped");
  await list.dispatch("click", { target: wrappedButton });
  assert.match(cardText(elements.get("content-submission-list").children[2]), /规则一审发现 1 项，人工审核状态未改变/);
  assert.doesNotMatch(cardText(elements.get("content-submission-list").children[2]), /规则一审未发现 Brief 明确规则冲突/);

  const noRulesButton = findByDataset(elements.get("content-submission-list"), "submissionAiReview", "submission_no_rules");
  await elements.get("content-submission-list").dispatch("click", { target: noRulesButton });
  assert.match(cardText(elements.get("content-submission-list").children[3]), /没有「必须包含」或「禁止表达」规则/);
  assert.doesNotMatch(cardText(elements.get("content-submission-list").children[3]), /规则一审未发现 Brief 明确规则冲突/);
  assert.match(cardText(elements.get("content-submission-list").children[3]), /script · 拒绝/);

  const noBriefButton = findByDataset(elements.get("content-submission-list"), "submissionAiReview", "submission_no_brief");
  await elements.get("content-submission-list").dispatch("click", { target: noBriefButton });
  assert.match(cardText(elements.get("content-submission-list").children[4]), /尚未配置 Campaign Brief/);
  assert.doesNotMatch(cardText(elements.get("content-submission-list").children[4]), /规则一审未发现 Brief 明确规则冲突/);

  const pending = elements.get("content-submission-pending");
  const pendingList = elements.get("content-submission-pending-list");
  assert.equal(pending.hidden, true);

  elements.get("content-submission-link").value = "https://";
  await elements.get("content-submission-add-link").dispatch("click");
  assert.ok(errors.some(message => message.includes("链接无效")));
  assert.equal(pending.hidden, true);

  errors.length = 0;
  elements.get("content-submission-link").value = "https://example.com/video-draft";
  await elements.get("content-submission-add-link").dispatch("click");
  assert.equal(errors.length, 0);
  assert.equal(pending.hidden, false);
  assert.match(pendingList.text, /https:\/\/example.com\/video-draft/);
  assert.equal(elements.get("content-submission-link").value, "");

  const textFile = stubFile("notes.txt", 5, "text/plain", "hello");
  elements.get("content-submission-file").files = [textFile];
  await elements.get("content-submission-file").dispatch("change");
  await flushAsync();
  assert.equal(errors.length, 0, errors.join(" | "));
  assert.match(pendingList.text, /notes\.txt/);
  assert.equal(elements.get("content-submission-file").value, "");

  const videoFile = stubFile("clip.mp4", 5, "video/mp4", "video");
  elements.get("content-submission-file").files = [videoFile];
  await elements.get("content-submission-file").dispatch("change");
  await flushAsync();
  assert.ok(errors.some(message => message.includes("请不要上传视频文件")));
  assert.doesNotMatch(pendingList.text, /clip\.mp4/);

  errors.length = 0;
  const huge = stubFile("huge.pdf", 8 * 1024 * 1024 + 1, "application/pdf", "x");
  elements.get("content-submission-file").files = [huge];
  await elements.get("content-submission-file").dispatch("change");
  await flushAsync();
  assert.ok(errors.some(message => message.includes("8MB")));
  assert.doesNotMatch(pendingList.text, /huge\.pdf/);

  const removeLink = findRemoveButton(pendingList.children[0]);
  assert.ok(removeLink, "pending items should be removable");
  await removeLink.dispatch("click");
  assert.doesNotMatch(pendingList.text, /https:\/\/example.com\/video-draft/);
  assert.match(pendingList.text, /notes\.txt/);

  calls.length = 0;
  elements.get("content-submission-relation").value = "relation_one";
  elements.get("content-submission-type").value = "copy";
  elements.get("content-submission-reference").value = "plain notes";
  await elements.get("content-submission-create").dispatch("click");
  const created = calls.find(call => call.method === "POST" && call.url === "/api/campaign-creators/relation_one/submissions");
  assert.ok(created, "createSubmission should post the pending attachments");
  assert.equal(created.payload.content_type, "copy");
  assert.equal(created.payload.content_reference, "plain notes");
  assert.equal(created.payload.attachments.length, 1);
  assert.equal(created.payload.attachments[0].filename, "notes.txt");
  assert.equal(created.payload.attachments[0].kind, "file");
  assert.equal(pending.hidden, true);
  assert.equal(pendingList.children.length, 0);
  assert.equal(elements.get("content-submission-reference").value, "");

  console.log("batch 12 content review UI: OK");
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
