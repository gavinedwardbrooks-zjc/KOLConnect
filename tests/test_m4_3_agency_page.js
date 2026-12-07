"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

class FakeClassList {
  constructor(values = []) {
    this.values = new Set(values);
  }
  contains(value) { return this.values.has(value); }
  toggle(value, enabled) {
    if (enabled) this.values.add(value);
    else this.values.delete(value);
  }
}

class FakeElement {
  constructor(id = "", classes = []) {
    this.id = id;
    this.children = [];
    this.dataset = {};
    this.classList = new FakeClassList(classes);
    this.listeners = new Map();
    this.style = {};
    this.hidden = false;
    this.textContent = "";
    this.parentNode = null;
    this.type = "";
    this.value = "";
    this.open = false;
    this.disabled = false;
    this.className = "";
  }
  focus() {}
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...children) {
    children.forEach(child => this.appendChild(child));
  }
  replaceChildren(...children) {
    this.children = [];
    children.forEach(child => this.appendChild(child));
  }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }
  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }
  listenerCount(type) { return this.listeners.get(type)?.size || 0; }
  async dispatch(type, event = {}) {
    for (const listener of this.listeners.get(type) || []) {
      await listener({ target: this, preventDefault() {}, ...event });
    }
  }
  closest(selector) {
    const match = selector.match(/^\[data-([a-z-]+)\]$/);
    if (!match) return null;
    const key = match[1].replace(/-([a-z])/g, (_full, letter) => letter.toUpperCase());
    let current = this;
    while (current) {
      if (Object.hasOwn(current.dataset, key)) return current;
      current = current.parentNode;
    }
    return null;
  }
}

function walk(root) {
  return [root, ...root.children.flatMap(walk)];
}

function findByDataset(root, key, value) {
  return walk(root).find(element => String(element.dataset[key] || "") === String(value));
}

function createEnvironment() {
  const ids = [
    "agency-create-open", "agency-list-refresh", "agency-list-count", "agency-list-loading", "agency-list-error",
    "agency-list-error-message", "agency-list-retry", "agency-list-empty", "agency-list-table-wrap",
    "agency-list-body", "agency-overview-total", "agency-overview-creators", "agency-overview-contacts",
    "agency-detail-eyebrow", "agency-detail-title", "agency-detail-subtitle", "agency-detail-back", "agency-detail-loading",
    "agency-detail-error", "agency-detail-error-message", "agency-detail-retry", "agency-detail-content",
    "agency-profile-card", "agency-profile-actions", "agency-profile-readonly", "agency-edit-form", "agency-edit-form-home", "agency-edit-mode", "agency-edit-form-host",
    "agency-detail-edit", "agency-edit-cancel", "agency-edit-submit", "agency-edit-eyebrow", "agency-edit-title", "agency-edit-name", "agency-edit-optional-fields", "agency-edit-country", "agency-edit-website", "agency-edit-email", "agency-edit-whatsapp", "agency-edit-stage", "agency-edit-tags", "agency-edit-owner", "agency-edit-note",
    "agency-detail-name", "agency-detail-country", "agency-detail-website", "agency-detail-email",
    "agency-detail-whatsapp", "agency-detail-stage", "agency-detail-tags", "agency-detail-owner", "agency-detail-note", "agency-contact-count",
    "agency-contacts-card", "agency-contacts-heading", "agency-contact-add-open", "agency-contacts-empty", "agency-contacts-table-wrap", "agency-contacts-body", "agency-creator-count",
    "agency-creators-empty", "agency-creators-table-wrap", "agency-creators-body", "agency-creator-link-open", "agency-creator-count", "agency-campaign-count",
    "agency-creators-card", "agency-campaigns-card",
    "agency-campaigns-unavailable", "agency-campaigns-empty", "agency-campaigns-table-wrap",
    "agency-campaigns-body", "agency-contact-edit-form", "agency-contact-edit-name",
    "agency-contact-edit-position", "agency-contact-edit-email", "agency-contact-edit-whatsapp",
    "agency-contact-edit-cancel", "agency-link-creators-modal", "agency-link-creators-title", "agency-link-creators-hint", "agency-link-creators-search", "agency-link-creators-results", "agency-link-creators-selection", "agency-link-creators-message", "agency-link-creators-close", "agency-link-creators-cancel", "agency-link-creators-submit",
  ];
  const elements = new Map(ids.map(id => [id, new FakeElement(id)]));
  const buttons = ["agencies", "agency-detail"].map(page => {
    const button = new FakeElement("", ["nav-btn"]);
    button.dataset.page = page;
    button.dataset.primary = "mail";
    return button;
  });
  const sections = ["agencies", "agency-detail"].map(page => {
    const section = new FakeElement("", ["page"]);
    section.dataset.page = page;
    return section;
  });
  const document = {
    createElement: () => new FakeElement(),
    getElementById: id => elements.get(id) || null,
    querySelector(selector) {
      const match = selector.match(/^\.nav-btn\[data-page="(.+)"\]$/);
      return match ? buttons.find(button => button.dataset.page === match[1]) || null : null;
    },
    querySelectorAll(selector) {
      if (selector === ".nav-btn") return buttons;
      if (selector === ".page") return sections;
      return [];
    },
  };

  const calls = [];
  const navigation = [];
  const state = {
    agencies: [{
      agency_id: "agency_one", name: "North Studio", country: "US",
      contact_count: 1, creator_count: 2, updated_at: "2026-08-17T00:00:00Z",
    }],
    detail: {
      agency: {
        agency_id: "agency_one", name: "North Studio", country: "US",
        website: "https://agency.example", public_email: "hello@agency.example",
        cooperation_stage: "active", owner: "Alex", note: "Priority partner",
      },
      contacts: [],
      creators: [
        { creator_id: "creator_one", name: "Creator One", platform: "TikTok", country: "US", status: "active", current_contact_id: "contact_one" },
        { creator_id: "creator_two", name: "Creator Two", platform: "YouTube", country: "CA", status: "active" },
      ],
    },
    contacts: [
      {
        contact_id: "contact_one", agency_id: "agency_one", name: "Sam",
        position: "Manager", email: "sam@example.com", whatsapp: "+1", status: "active",
      },
      {
        contact_id: "contact_other", agency_id: "agency_other", name: "Other",
        position: "Manager", email: "other@example.com", whatsapp: "+2", status: "active",
      },
    ],
    campaigns: {
      creator_one: [{ campaign_id: "campaign_one", name: "Launch", product_name: "App", status: "running", creators_count: 2 }],
      creator_two: [{ campaign_id: "campaign_one", name: "Launch", product_name: "App", status: "running", creators_count: 2 }],
    },
    detailError: false,
    confirmResult: true,
    deleteError: false,
    contactDeleteError: false,
    libraryCreators: [
      { creator_id: "creator_one", creator_name: "Creator One", platform: "TikTok", country: "US", agency_id: "agency_one", agency_name: "North Studio" },
      { creator_id: "creator_two", creator_name: "Creator Two", platform: "YouTube", country: "CA", agency_id: "agency_one", agency_name: "North Studio" },
      { creator_id: "creator_three", creator_name: "Creator Three", platform: "Instagram", country: "BR", agency_id: "", agency_name: "" },
      { creator_id: "creator_four", creator_name: "Creator Four", platform: "TikTok", country: "US", agency_id: "agency_other", agency_name: "Other Studio" },
    ],
  };
  const api = {
    async get(url, options = {}) {
      calls.push({ method: "GET", url, signal: options.signal });
      if (url === "/api/local/agencies") return { agencies: structuredClone(state.agencies) };
      if (url === "/api/local/agencies/agency_one") {
        if (state.detailError) throw new Error("未找到 Agency。");
        return structuredClone(state.detail);
      }
      if (url === "/api/local/agency-contacts") {
        return { contacts: structuredClone(state.contacts) };
      }
      if (url.startsWith("/api/campaigns?creator_id=")) {
        const creatorId = decodeURIComponent(url.split("=")[1]);
        return { campaigns: structuredClone(state.campaigns[creatorId] || []) };
      }
      if (url.startsWith("/api/creator-library?")) {
        return { creators: structuredClone(state.libraryCreators), records: structuredClone(state.libraryCreators) };
      }
      throw new Error(`Unexpected GET ${url}`);
    },
    async delete(url, options = {}) {
      calls.push({ method: "DELETE", url, signal: options.signal });
      if (url === "/api/local/agency-contacts/contact_one") {
        if (state.contactDeleteError) throw new Error("该联系人仍被 1 位达人关联，无法删除。请先解除达人关系。");
        state.contacts = state.contacts.filter(contact => contact.contact_id !== "contact_one");
        return { deleted: true };
      }
      if (state.deleteError) throw new Error("该 Agency 仍关联 1 位达人和 0 位联系人，无法删除。请先解除关联。");
      if (url === "/api/local/agencies/agency_one") {
        state.agencies = state.agencies.filter(agency => agency.agency_id !== "agency_one");
        return { deleted: true };
      }
      throw new Error(`Unexpected DELETE ${url}`);
    },
    async post(url, payload, options = {}) {
      calls.push({ method: "POST", url, payload, signal: options.signal });
      if (url === "/api/local/agencies") {
        if (!payload.agency_id) {
          if (payload.name === "Minimal Studio") {
            return { agency: { ...payload, agency_id: "agency_minimal", created_at: "2026-10-20T00:00:00Z", updated_at: "2026-10-20T00:00:00Z", contact_count: 0, creator_count: 0 } };
          }
          const agency = {
            ...payload,
            agency_id: "agency_created",
            created_at: "2026-10-20T00:00:00Z",
            updated_at: "2026-10-20T00:00:00Z",
            contact_count: 0,
            creator_count: 0,
          };
          state.agencies.push(agency);
          return { agency: structuredClone(agency) };
        }
        state.detail.agency = { ...state.detail.agency, ...payload };
        state.agencies = state.agencies.map(agency => agency.agency_id === payload.agency_id ? { ...agency, ...payload } : agency);
        return { agency: structuredClone(state.detail.agency) };
      }
      if (url === "/api/local/agency-contacts") {
        if (!payload.contact_id) {
          const contact = { ...payload, contact_id: "contact_new", status: "active" };
          state.contacts.push(contact);
          return { contact: structuredClone(contact) };
        }
        state.contacts = state.contacts.map(contact => contact.contact_id === payload.contact_id
          ? { ...contact, ...payload }
          : contact);
        return { contact: structuredClone(payload) };
      }
      if (url === "/api/creator-library/creator_one/relations") {
        if (payload.agency_id === "") {
          state.detail.creators = state.detail.creators.filter(creator => creator.creator_id !== "creator_one");
        } else {
          const existing = state.detail.creators.some(creator => creator.creator_id === "creator_one");
          if (!existing) {
            state.detail.creators.push({
              creator_id: "creator_one", name: "Creator One", platform: "TikTok", country: "US", status: "active",
            });
          }
        }
        return { creator_id: "creator_one", ...payload };
      }
      if (url.startsWith("/api/creator-library/") && url.endsWith("/relations")) {
        const creatorId = decodeURIComponent(url.split("/")[3]);
        if (payload.agency_id) {
          const library = state.libraryCreators.find(item => item.creator_id === creatorId) || {};
          if (!state.detail.creators.some(item => item.creator_id === creatorId)) {
            state.detail.creators.push({
              creator_id: creatorId,
              name: library.creator_name || creatorId,
              platform: library.platform || "",
              country: library.country || "",
              status: "active",
            });
          }
          state.libraryCreators = state.libraryCreators.map(item => item.creator_id === creatorId
            ? { ...item, agency_id: payload.agency_id, agency_name: "North Studio" }
            : item);
          const agency = state.agencies.find(item => item.agency_id === "agency_one");
          if (agency) agency.creator_count = state.detail.creators.length;
        }
        return { creator_id: creatorId, ...payload };
      }
      throw new Error(`Unexpected POST ${url}`);
    },
  };
  const notifications = { saved: [], errors: [] };
  const window = {
    AbortController,
    KOLConnectAPI: api,
    confirm() { return state.confirmResult; },
    KOLConnectApp: {
      navigate(page, params) { navigation.push({ page, params }); },
      showSaved(message) { notifications.saved.push(message); },
      showError(error) { notifications.errors.push(error.message); },
      t(key, values = {}) {
        const templates = { agencyCount: "{count} 个 Agency", agencyContacts: "{count} 位联系人", agencyCreators: "{count} 位达人", agencyMore: "更多", agencyDelete: "删除 Agency", agencyListLoadFailed: "Agency 列表加载失败，请稍后重试。", agencyEyebrow: "合作机构", agencyProfileEyebrow: "AGENCY PROFILE", agencyProfileSave: "保存 Agency", agencyProfileSaved: "Agency 资料已保存。", agencyCreateEyebrow: "CREATE AGENCY", agencyCreateTitle: "新增 Agency", agencyCreateFormTitle: "创建 Agency", agencyCreateSubtitle: "创建合作机构后，可继续添加联系人并关联达人。", agencyCreateSave: "创建 Agency", agencyEditEyebrow: "EDIT AGENCY", agencyEditTitle: "编辑 Agency", agencyNameRequired: "请输入 Agency 名称。", agencyCreateFailed: "Agency 创建失败，请稍后重试。", agencyCreated: "Agency 已创建。", agencyDeleteConfirm: "删除 Agency？\n删除后无法恢复。", agencyDeleted: "Agency 已删除。", agencyContactSaved: "联系人资料已保存。", agencyContactDeleted: "联系人已删除。", agencyUnlinked: "已解除达人与 Agency 的关联。", agencyCreatorLink: "关联已有达人", agencyCreatorLinkTitle: "关联已有达人", agencyCreatorLinkHint: "搜索达人库并勾选要关联到此 Agency 的达人。已关联到本 Agency 的达人不会出现在结果中。", agencyCreatorLinkSearch: "搜索达人", agencyCreatorLinkSearchPlaceholder: "名称、邮箱、主页链接或标签", agencyCreatorLinkSelected: "已选 {count} 位", agencyCreatorLinkConfirm: "确认关联", agencyCreatorLinkEmpty: "没有可关联的达人。可先从达人库或插件添加达人。", agencyCreatorLinkNoneSelected: "请至少选择一位达人。", agencyCreatorLinked: "已关联 {count} 位达人。", agencyCreatorLinkPartial: "成功关联 {linked} 位，失败 {failed} 位。", agencyCreatorLinkFailed: "关联达人失败，请稍后重试。" };
        return String(templates[key] || key).replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ""));
      },
    },
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
  };
  const sandbox = { AbortController, console, document, Intl, Promise, URLSearchParams, window };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("webapp/core/page-resources.js"), sandbox);
  vm.runInContext(read("webapp/core/page-registry.js"), sandbox);
  vm.runInContext(read("webapp/pages/agencies.js"), sandbox);
  return { calls, elements, navigation, notifications, state, window };
}

async function run() {
  const { calls, elements, navigation, notifications, state, window } = createEnvironment();

  await window.KOLConnectPages.navigate("agencies");
  assert.equal(elements.get("agency-list-body").children.length, 1);
  assert.equal(elements.get("agency-list-count").textContent, "1 个 Agency");
  assert.equal(elements.get("agency-overview-creators").textContent, "2");
  assert.equal(elements.get("agency-overview-contacts").textContent, "1");
  assert.equal(calls.filter(call => call.url === "/api/local/agencies").length, 1);

  await elements.get("agency-create-open").dispatch("click");
  assert.equal(navigation.at(-1).page, "agency-detail");
  assert.equal(navigation.at(-1).params.mode, "create");

  const detailGetsBeforeCreate = calls.filter(
    call => call.method === "GET" && call.url.startsWith("/api/local/agencies/")
  ).length;
  await window.KOLConnectPages.navigate("agency-detail", { mode: "create" });
  assert.equal(elements.get("agency-edit-mode").hidden, false, "create mode reuses the focused Agency editor");
  assert.equal(elements.get("agency-edit-form").hidden, false);
  assert.equal(elements.get("agency-profile-card").hidden, true);
  assert.equal(elements.get("agency-contacts-card").hidden, true, "contacts are unavailable until the Agency exists");
  assert.equal(elements.get("agency-detail-title").textContent, "新增 Agency");
  assert.equal(elements.get("agency-edit-title").textContent, "创建 Agency");
  assert.equal(elements.get("agency-edit-submit").textContent, "创建 Agency");
  assert.equal(elements.get("agency-edit-form").classList.contains("agency-create-form"), true);
  assert.equal(elements.get("agency-edit-mode").classList.contains("agency-create-card"), true);
  assert.equal(elements.get("agency-edit-name").value, "");
  assert.equal(elements.get("agency-edit-optional-fields").open, false, "create mode should collapse optional fields");
  assert.equal(
    calls.filter(call => call.method === "GET" && call.url.startsWith("/api/local/agencies/")).length,
    detailGetsBeforeCreate,
    "create mode must not fetch or create a placeholder Agency",
  );

  await elements.get("agency-edit-form").dispatch("submit");
  assert.match(notifications.errors.at(-1), /Agency 名称/);
  assert.equal(
    calls.filter(call => call.method === "POST" && call.url === "/api/local/agencies").length,
    0,
    "blank create must fail before persistence",
  );

  elements.get("agency-edit-name").value = "Created Studio";
  elements.get("agency-edit-country").value = "BR";
  elements.get("agency-edit-website").value = "www.created.example";
  elements.get("agency-edit-email").value = "hello@created.example";
  elements.get("agency-edit-whatsapp").value = "+55 11 5555";
  elements.get("agency-edit-stage").value = "prospect";
  elements.get("agency-edit-tags").value = "gaming";
  elements.get("agency-edit-owner").value = "Owner";
  elements.get("agency-edit-note").value = "New partner";
  await elements.get("agency-edit-form").dispatch("submit");
  const createCall = calls.filter(
    call => call.method === "POST" && call.url === "/api/local/agencies"
  ).at(-1);
  assert.equal(Object.hasOwn(createCall.payload, "agency_id"), false, "server owns generated Agency IDs");
  assert.equal(createCall.payload.website, "https://www.created.example");
  assert.equal(createCall.payload.whatsapp, "+55 11 5555");
  assert.equal(createCall.payload.tags, "gaming");
  assert.equal(navigation.at(-1).params.agencyId, "agency_created");
  assert.equal(navigation.at(-1).params.mode, "view");
  assert.match(notifications.saved.at(-1), /Agency 已创建/);

  await window.KOLConnectPages.navigate("agencies");
  assert.equal(elements.get("agency-list-body").children.length, 2, "the created Agency appears without restarting the app");
  assert.equal(elements.get("agency-overview-total").textContent, "2");

  await window.KOLConnectPages.navigate("agency-detail", { mode: "create" });
  elements.get("agency-edit-name").value = "Minimal Studio";
  elements.get("agency-edit-website").value = "";
  await elements.get("agency-edit-form").dispatch("submit");
  const minimalCall = calls.filter(
    call => call.method === "POST" && call.url === "/api/local/agencies"
  ).at(-1);
  assert.equal(minimalCall.payload.name, "Minimal Studio");
  assert.equal(minimalCall.payload.website, "");
  await window.KOLConnectPages.navigate("agencies");

  const detailButton = findByDataset(elements.get("agency-list-body"), "agencyDetailId", "agency_one");
  assert.ok(detailButton, "Agency list must provide a detail action");
  await elements.get("agency-list-body").dispatch("click", { target: detailButton });
  assert.equal(navigation.at(-1).page, "agency-detail");
  assert.equal(navigation.at(-1).params.agencyId, "agency_one");
  assert.equal(navigation.at(-1).params.mode, "view", "View must open the read-only Agency detail");

  const listEditButton = findByDataset(elements.get("agency-list-body"), "agencyEditId", "agency_one");
  assert.ok(listEditButton, "Agency list must provide an edit action");
  await elements.get("agency-list-body").dispatch("click", { target: listEditButton });
  assert.equal(navigation.at(-1).params.mode, "edit", "Edit must explicitly enter the focused editor");

  await window.KOLConnectPages.navigate("agency-detail", { agencyId: "agency_one" });
  assert.equal(elements.get("agency-detail-title").textContent, "North Studio");
  assert.equal(elements.get("agency-contacts-body").children.length, 1, "contacts must use exact agency_id filtering");
  assert.equal(elements.get("agency-creators-body").children.length, 2);
  assert.equal(elements.get("agency-campaigns-body").children.length, 1, "duplicate Campaigns must be deduplicated");
  assert.equal(elements.get("agency-campaign-count").textContent, "1 个");
  assert.ok(calls.some(call => call.url === "/api/local/agencies/agency_one"));
  assert.ok(calls.some(call => call.url === "/api/local/agency-contacts"));
  assert.ok(calls.some(call => call.url === "/api/campaigns?creator_id=creator_one"));
  assert.ok(calls.some(call => call.url === "/api/campaigns?creator_id=creator_two"));
  assert.equal(elements.get("agency-edit-form").hidden, true, "View mode must not expose editable Agency fields");

  await window.KOLConnectPages.navigate("agency-detail", { agencyId: "agency_one", mode: "edit" });
  assert.equal(elements.get("agency-edit-mode").hidden, false, "list Edit opens only the focused editor");
  assert.equal(elements.get("agency-profile-card").hidden, true, "editing hides read-only profile content");
  assert.equal(elements.get("agency-contacts-card").hidden, true, "editing hides contact management");
  assert.equal(elements.get("agency-creators-card").hidden, true, "editing hides related creators");
  assert.equal(elements.get("agency-campaigns-card").hidden, true, "editing hides related campaigns");
  assert.equal(elements.get("agency-edit-title").textContent, "编辑 Agency");
  assert.equal(elements.get("agency-edit-submit").textContent, "保存 Agency");
  assert.equal(elements.get("agency-edit-form").classList.contains("agency-create-form"), false, "edit mode must not retain create layout state");
  assert.equal(elements.get("agency-edit-mode").classList.contains("agency-create-card"), false);
  assert.equal(elements.get("agency-edit-optional-fields").open, true, "edit mode should reveal optional fields");
  assert.equal(elements.get("agency-edit-form").parentNode, elements.get("agency-edit-form-host"));
  await elements.get("agency-edit-cancel").dispatch("click");
  assert.equal(elements.get("agency-edit-mode").hidden, true, "cancel returns to the read-only detail");
  assert.equal(elements.get("agency-profile-card").hidden, false);
  assert.equal(elements.get("agency-edit-form").parentNode, elements.get("agency-edit-form-home"));

  await elements.get("agency-detail-edit").dispatch("click");
  elements.get("agency-edit-name").value = "North Studio Updated";
  await elements.get("agency-edit-form").dispatch("submit");
  assert.ok(calls.some(call => call.method === "POST" && call.url === "/api/local/agencies"));
  assert.equal(elements.get("agency-edit-mode").hidden, true, "saving returns to the read-only detail");
  assert.equal(elements.get("agency-profile-card").hidden, false);
  assert.equal(elements.get("agency-detail-name").textContent, "North Studio Updated");

  const contactEditButton = findByDataset(elements.get("agency-contacts-body"), "agencyContactEditId", "contact_one");
  const contactDeleteButton = findByDataset(elements.get("agency-contacts-body"), "agencyContactDeleteId", "contact_one");
  assert.ok(contactEditButton, "contact rows must provide an edit action");
  assert.ok(contactDeleteButton, "contact rows must provide a delete action");
  await elements.get("agency-contacts-body").dispatch("click", { target: contactEditButton });
  assert.equal(elements.get("agency-contact-edit-form").hidden, false);
  assert.equal(elements.get("agency-profile-readonly").hidden, true, "contact editing must hide read-only Agency details");
  assert.equal(elements.get("agency-creators-card").hidden, true, "contact editing must hide related lists");
  assert.equal(elements.get("agency-contact-edit-name").value, "Sam");
  elements.get("agency-contact-edit-email").value = "updated@example.com";
  await elements.get("agency-contact-edit-form").dispatch("submit");
  assert.ok(calls.some(call => call.method === "POST" && call.url === "/api/local/agency-contacts"));
  assert.equal(state.contacts[0].email, "updated@example.com");
  assert.equal(elements.get("agency-profile-readonly").hidden, false, "saving returns to the Agency view");

  await elements.get("agency-contact-add-open").dispatch("click");
  assert.equal(elements.get("agency-contact-edit-form").hidden, false, "adding a contact opens the focused contact editor");
  assert.equal(elements.get("agency-contact-edit-name").value, "", "new contact editor must not reuse an existing contact");
  elements.get("agency-contact-edit-name").value = "New Contact";
  await elements.get("agency-contact-edit-form").dispatch("submit");
  const newContactCall = calls.filter(call => call.method === "POST" && call.url === "/api/local/agency-contacts").at(-1);
  assert.equal(Object.hasOwn(newContactCall.payload, "contact_id"), false, "new contact uses the existing create-compatible endpoint without inventing an ID");
  assert.equal(elements.get("agency-contact-edit-form").hidden, true, "saving a new contact returns to the contact list");

  const unlinkButton = findByDataset(elements.get("agency-creators-body"), "agencyCreatorUnlinkId", "creator_one");
  assert.ok(unlinkButton, "linked creators must provide an unlink action");
  state.confirmResult = false;
  await elements.get("agency-creators-body").dispatch("click", { target: unlinkButton });
  assert.equal(calls.filter(call => call.url === "/api/creator-library/creator_one/relations").length, 0);
  state.confirmResult = true;
  await elements.get("agency-creators-body").dispatch("click", { target: unlinkButton });
  assert.ok(calls.some(call => call.method === "POST" && call.url === "/api/creator-library/creator_one/relations" && call.payload.agency_id === ""));
  assert.equal(elements.get("agency-creator-count").textContent, "1 位", "unlinking refreshes creator count");

  assert.ok(elements.get("agency-creator-link-open"), "Agency detail must provide link-existing-creators action");
  await elements.get("agency-creator-link-open").dispatch("click");
  assert.equal(elements.get("agency-link-creators-modal").hidden, false, "link modal opens from Agency detail");
  assert.ok(calls.some(call => call.method === "GET" && String(call.url).startsWith("/api/creator-library?")), "link modal searches creator library");
  const linkResults = elements.get("agency-link-creators-results");
  assert.equal(linkResults.children.length, 2, "already-linked creators are hidden from link results");
  const firstChoice = linkResults.children[0];
  const checkbox = firstChoice.children.find(child => child.type === "checkbox") || firstChoice.children[0];
  checkbox.checked = true;
  await checkbox.dispatch("change");
  assert.match(elements.get("agency-link-creators-selection").textContent, /已选 1 位/);
  assert.equal(elements.get("agency-link-creators-submit").disabled, false);
  await elements.get("agency-link-creators-submit").dispatch("click");
  assert.ok(calls.some(call => call.method === "POST" && call.url === "/api/creator-library/creator_three/relations" && call.payload.agency_id === "agency_one"));
  assert.equal(elements.get("agency-link-creators-modal").hidden, true, "successful link closes the modal");
  assert.equal(elements.get("agency-creator-count").textContent, "2 位", "linking refreshes Agency creator count");
  assert.match(notifications.saved.at(-1), /已关联 1 位达人/);

  state.confirmResult = false;
  await elements.get("agency-contacts-body").dispatch("click", { target: contactDeleteButton });
  assert.equal(calls.filter(call => call.url === "/api/local/agency-contacts/contact_one").length, 0, "cancelled contact deletion must not call the API");
  state.confirmResult = true;
  await elements.get("agency-contacts-body").dispatch("click", { target: contactDeleteButton });
  assert.equal(elements.get("agency-contact-count").textContent, "1 位", "contact deletion preserves the independently added contact");
  assert.equal(elements.get("agency-contacts-empty").hidden, true);

  state.detail.creators = [];
  state.contacts = [];
  await window.KOLConnectPages.navigate("agency-detail", { agencyId: "agency_one" });
  assert.equal(elements.get("agency-contacts-empty").hidden, false);
  assert.equal(elements.get("agency-creators-empty").hidden, false);
  assert.equal(elements.get("agency-campaigns-empty").hidden, false);

  state.detailError = true;
  await window.KOLConnectPages.navigate("agency-detail", { agencyId: "agency_one" });
  assert.equal(elements.get("agency-detail-error").hidden, false);
  assert.equal(elements.get("agency-detail-content").hidden, true);
  assert.match(elements.get("agency-detail-error-message").textContent, /未找到 Agency/);

  state.detailError = false;
  await window.KOLConnectPages.navigate("agencies");
  const deleteButton = findByDataset(elements.get("agency-list-body"), "agencyDeleteId", "agency_one");
  assert.ok(deleteButton, "Agency list must place deletion under the More menu");
  state.confirmResult = false;
  await elements.get("agency-list-body").dispatch("click", { target: deleteButton });
  assert.equal(calls.filter(call => call.method === "DELETE" && call.url === "/api/local/agencies/agency_one").length, 0, "cancelled confirmation must not delete");

  state.confirmResult = true;
  state.deleteError = true;
  await elements.get("agency-list-body").dispatch("click", { target: deleteButton });
  assert.match(notifications.errors.at(-1), /暂时无法删除 Agency/, "delete conflicts must explain the next action");
  assert.equal(elements.get("agency-list-body").children.length, 2, "failed deletion must retain the row");

  state.deleteError = false;
  await elements.get("agency-list-body").dispatch("click", { target: deleteButton });
  assert.equal(calls.filter(call => call.method === "DELETE" && call.url === "/api/local/agencies/agency_one").length, 2);
  assert.equal(elements.get("agency-list-body").children.length, 1, "successful deletion must refresh the list");
  assert.match(notifications.saved.at(-1), /Agency 已删除/);

  const source = read("webapp/pages/agencies.js");
  const html = read("webapp/index.html");
  assert.doesNotMatch(source, /\/api\/agencies/);
  assert.doesNotMatch(source, /AgencyRepository/);
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.match(source, /KOLConnectAPI\.post\("\/api\/local\/agencies"/);
  assert.match(source, /KOLConnectAPI\.delete\(`/);
  assert.match(source, /agencyDeleteConfirm/);
  assert.match(source, /确定删除联系人/);
  assert.match(source, /解除该达人与此 Agency 的关联/);
  assert.match(source, /\/api\/local\/agencies/);
  assert.match(source, /KOLConnectAPI\.get\("\/api\/local\/agency-contacts"/);
  assert.match(source, /contact\.agency_id/);
  assert.match(source, /\/api\/campaigns\?creator_id=/);
  assert.match(html, /data-page="agencies"/);
  assert.match(html, /id="agency-create-open"/);
  assert.match(html, /data-i18n="agencyEmpty"[^>]*>暂无 Agency。点击“新增 Agency”/);
  assert.match(html, /data-page="agency-detail"/);
  assert.match(html, /id="agency-detail-edit"/);
  assert.match(html, /id="agency-edit-form"/);
  assert.match(html, /id="agency-edit-optional-fields"/);
  assert.match(html, /data-i18n="agencyMoreOptional"/);
  assert.doesNotMatch(html, /id="agency-edit-website" type="url"/);
  assert.match(html, /id="agency-edit-website" type="text"/);
  assert.match(html, /class="agency-form-actions"/);
  assert.match(html, /id="agency-detail-back"/);
  assert.match(html, /class="field agency-profile-wide"><span>备注<\/span><textarea/);
  assert.match(html, /id="agency-edit-mode"/);
  assert.match(html, /id="agency-edit-form-host"/);
  assert.match(html, /id="agency-detail-delete"/);
  assert.match(html, /id="agency-contact-edit-form"/);
  assert.match(html, /id="agency-contact-add-open"/);
  assert.match(html, /<th>操作<\/th>/);
  assert.match(html, /src="pages\/agencies\.js"/);
  assert.match(read("webapp/pages/creator-library.js"), /get\("\/api\/local\/agencies"/);
  assert.match(read("webapp/pages/creator-library-detail.js"), /get\("\/api\/local\/agencies"/);
  const styles = read("webapp/styles.css");
  assert.match(styles, /\.agency-create-heading,[\s\S]*?max-width: 900px;/);
  assert.match(styles, /\.agency-edit-mode-card\.agency-create-card[\s\S]*?max-width: 860px;/);
  assert.match(styles, /\.agency-edit-form \.agency-profile-wide \{ grid-column: 1 \/ -1; \}/);
  assert.match(styles, /\.agency-form-actions[\s\S]*?grid-column: 1 \/ -1;[\s\S]*?justify-content: flex-end;/);
  assert.match(styles, /\.agency-optional-fields \{\s*grid-column: 1 \/ -1;\s*\}/);

  console.log("M4.3 Agency list and detail UI: OK");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
