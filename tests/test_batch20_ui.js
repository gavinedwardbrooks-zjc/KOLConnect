"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const html = read("webapp/index.html");
const css = read("webapp/styles.css");
const i18n = read("webapp/i18n.js");
const workspace = read("webapp/pages/mail-workspace.js");
const settings = read("webapp/pages/settings.js");
const assistant = read("chrome_extension/content/floating_assistant.js");
const transport = read("app/services/safe_ai_http_transport.py");
const configuration = read("app/services/ai_provider_configuration.py");
const provider = read("app/services/openai_compatible_ai_provider.py");
const bridge = read("app/desktop_file_bridge.py");

assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
assert.match(workspace, /mailWorkspaceCurrentTemplate/);
assert.match(workspace, /mail-workspace-open-manage-templates/);
assert.match(workspace, /function openManageTemplates\(/);
assert.match(html, /id="mail-workspace-open-manage-templates"/);
assert.match(i18n, /mailWorkspaceCurrentTemplate: "当前模板：\{name\} · \{language\}"/);
assert.match(i18n, /mailWorkspaceSourceBody: "所选邮件正文"/);
assert.doesNotMatch(i18n + html + workspace, /仅内存/);
assert.doesNotMatch(i18n + html, /必须兼容 OpenAI/);
assert.doesNotMatch(i18n + html, /JSON object/);
assert.doesNotMatch(html, /settingsAiModelHint/);
assert.match(assistant, /当前模板：\$\{selected\.name\}/);

assert.match(html, /id="ai-network-mode"/);
assert.match(html, /id="ai-proxy-address"/);
assert.match(i18n, /settingsAiNetworkAuto: "自动"/);
assert.match(i18n, /settingsAiNetworkDirect: "始终直连"/);
assert.match(i18n, /settingsAiNetworkSystem: "始终使用系统代理"/);
assert.match(configuration, /"default_model": "claude-opus-5-5"/);
assert.match(configuration, /"default_model": "grok-4.7"/);
assert.match(configuration, /"default_model": "gpt-6.2-astra"/);
assert.match(configuration, /"default_model": "gemini-4-hydrogen"/);
assert.match(configuration, /"default_model": "deepseek-flash"/);
assert.match(configuration, /https:\/\/api\.x\.ai\/v1/);
assert.doesNotMatch(configuration, /"default_model": "grok-4"/);
assert.match(provider, /api\.anthropic.com/);
assert.match(provider, /generativelanguage\.googleapis.com/);
assert.match(transport, /network_mode/);
assert.match(transport, /CONNECT \{hostname\}:\{port\} HTTP\/1\.1/);
assert.match(settings, /profile\.key_configured \? t\("settingsAiKeyReady"\) : t\("settingsNotConfigured"\)/);
assert.match(settings, /status\.removeAttribute\("data-i18n"\)/);
assert.doesNotMatch(html, /id="ai-provider-status" data-i18n="settingsNotConfigured"/);

assert.match(html, /feishu-sync-row/);
assert.match(html, /settingsLocalCreatorsHelp/);
assert.match(html, /settingsUnmanagedLead/);
assert.match(css, /feishu-sync-nowrap/);
assert.match(i18n, /settingsUnmanaged: "飞书里多出来的记录（不会自动删除）"/);
assert.match(settings, /operation === "validate" \|\| operation === "dry-run"/);

assert.match(settings, /Gavin Edward Brooks/);
assert.match(settings, /https:\/\/github.com\/gavinedwardbrooks-zjc/);
assert.match(settings, /open_external_url/);
assert.match(bridge, /def open_system_browser\(/);
assert.match(bridge, /os\.startfile/);
assert.doesNotMatch(bridge, /import webbrowser/);
assert.match(html, /data-i18n="settingsTitle">设置<\/span><span class="app-version" id="settings-app-version">/);

class Element {
  constructor(id = "") {
    this.id = id;
    this.listeners = new Map();
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.classList = {
      add: name => {},
      remove: name => {},
    };
    this.textContent = "";
    this.value = "";
    this.checked = false;
    this.hidden = false;
    this.disabled = false;
    this.readOnly = false;
    this.placeholder = "";
    this.tabIndex = 0;
  }
  replaceChildren(...children) { this.children = children; }
  appendChild(child) { this.children.push(child); return child; }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  async dispatch(type, event = {}) {
    for (const listener of this.listeners.get(type) || []) {
      await listener({ preventDefault() {}, stopPropagation() {}, key: "", ...event });
    }
  }
  click() {
    if (this.disabled) return Promise.resolve();
    return this.dispatch("click");
  }
}

async function runBehavior() {
  const ids = [
    "ai-provider", "ai-endpoint", "ai-model", "ai-enabled", "ai-api-key",
    "ai-clear-key", "ai-model-suggestions", "ai-endpoint-hint", "ai-provider-status",
    "ai-provider-result", "ai-provider-save", "ai-provider-test", "clean-reset-execute",
    "ai-network-mode", "ai-proxy-address", "ai-provider-name", "ai-provider-name-field",
    "feishu-sync-summary", "feishu-sync-connection", "feishu-sync-local-creators",
    "feishu-sync-remote-creators", "feishu-sync-create", "feishu-sync-update",
    "feishu-sync-conflicts", "feishu-sync-unmanaged", "feishu-sync-relation-add",
    "feishu-sync-relation-update", "feishu-sync-relation-remove", "feishu-sync-relation-conflicts",
    "feishu-sync-result", "feishu-sync-validate", "settings-title-text", "settings-app-version",
  ];
  const elements = new Map(ids.map(id => [id, new Element(id)]));
  elements.get("ai-provider-status").textContent = "未配置";
  elements.get("ai-provider-status").attributes["data-i18n"] = "settingsNotConfigured";
  elements.get("feishu-sync-summary").hidden = true;
  elements.get("settings-title-text").textContent = "设置";
  elements.get("settings-title-text").attributes["data-i18n"] = "settingsTitle";
  elements.get("settings-app-version").textContent = "v2.0.2";
  const opened = [];
  const window = {
    crypto: { randomUUID: () => "ui-session" },
    confirm: () => false,
    pywebview: {
      api: {
        open_external_url: async url => { opened.push(url); return { ok: true, url }; },
      },
    },
    KOLConnectAPI: {
      get: async url => {
        if (url === "/api/settings/ai-provider") {
          return {
            configuration: {
              provider: "openai",
              network_mode: "auto",
              proxy_address: "",
              provider_catalog: [
                { id: "openai", label: "GPT", base_url: "https://api.openai.com/v1", custom_endpoint: false, default_model: "gpt-6.2-astra", model_suggestions: ["gpt-6.2-astra"] },
                { id: "custom", label: "自定义服务商", base_url: "", custom_endpoint: true, default_model: "", model_suggestions: [] },
              ],
              profiles: {
                openai: { base_url: "https://api.openai.com/v1", model: "gpt-6.2-astra", enabled: true, key_configured: true },
                custom: { base_url: "", model: "", enabled: false, key_configured: false },
              },
            },
          };
        }
        if (url === "/api/feishu-chat/status") return { state: "disabled" };
        if (url.endsWith("/storage-migration/status")) return { status: "success", authority: "sqlite_active" };
        throw new Error(`unexpected GET ${url}`);
      },
      post: async url => {
        if (url === "/api/feishu-sync/validate") {
          return { status: "success", connection_ok: true, local_creator_count: 3, remote_creator_count: 3 };
        }
        throw new Error(`unexpected POST ${url}`);
      },
    },
    KOLConnectApp: {
      loadSettingsState: async () => ({}),
      valueOf: id => elements.get(id)?.value || "",
      checkedOf: id => Boolean(elements.get(id)?.checked),
      showError: error => { throw error; },
      t: key => ({
        settingsNotConfigured: "未配置",
        settingsAiKeyReady: "API Key 已配置",
        settingsAiKeyConfigured: "已安全保存；留空表示不修改",
        settingsAiKeyMissing: "请输入此服务商的 API Key",
        settingsAiPresetEndpointHint: "preset",
        settingsAiCustomEndpointHint: "custom",
        settingsTitle: "设置",
        settingsAvailable: "可用",
        settingsFeishuValidationPassed: "验证通过",
      }[key] || key),
    },
  };
  const document = {
    getElementById: id => elements.get(id) || null,
    createElement: () => new Element(),
    querySelector: selector => {
      if (String(selector).includes("settingsTitle")) return elements.get("settings-title-text");
      return null;
    },
    querySelectorAll: () => [],
  };
  const sandbox = { AbortController, console, document, Math, Promise, Set, Map, window };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("webapp/core/page-resources.js"), sandbox);
  window.KOLConnectPages = { registerPage: (_name, page) => { sandbox.page = page; } };
  vm.runInContext(read("webapp/pages/settings.js"), sandbox);
  await sandbox.page.load();
  sandbox.page.bind();

  assert.equal(elements.get("ai-provider-status").textContent, "API Key 已配置", "saved key must not remain 未配置");
  assert.equal(elements.get("ai-provider-status").attributes["data-i18n"], undefined);
  assert.equal(elements.get("ai-model").value, "gpt-6.2-astra");
  assert.equal(elements.get("ai-network-mode").value, "auto");
  assert.equal(elements.get("feishu-sync-summary").hidden, true, "unverified preview rows stay collapsed");

  await elements.get("feishu-sync-validate").click();
  assert.equal(elements.get("feishu-sync-summary").hidden, false, "validate expands preview rows");
  assert.equal(String(elements.get("feishu-sync-local-creators").textContent), "3");

  assert.equal(elements.get("settings-title-text").textContent, "设置");
  await elements.get("settings-title-text").click();
  assert.equal(elements.get("settings-title-text").textContent, "Gavin Edward Brooks");
  await elements.get("settings-title-text").click();
  assert.deepEqual(opened, ["https://github.com/gavinedwardbrooks-zjc"]);
  assert.equal(elements.get("settings-title-text").textContent, "Gavin Edward Brooks", "name click must not restore the title");
  await elements.get("settings-app-version").click();
  assert.equal(elements.get("settings-title-text").textContent, "设置");
  assert.equal(opened.length, 1);
}

runBehavior().then(() => {
  console.log("Batch 20 UI contracts and settings behavior: OK");
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
