(function registerSettingsPage(global) {
  "use strict";

  let resources = null;
  let cleanResetPreview = null;
  let storageMigrationPreview = null;
  let feishuChatPollGeneration = 0;
  const FEISHU_CHAT_POLL_INTERVAL_MS = 1000;
  const storageMigrationSession = `settings-${global.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)}`;
  let aiConfiguration = null;
  let aiSaveSequence = 0;
  let settingsTitleShowsAuthor = false;
  const AUTHOR_HOMEPAGE_URL = "https://github.com/gavinedwardbrooks-zjc";
  const AUTHOR_DISPLAY_NAME = "Gavin Edward Brooks";

  function getApp() {
    if (!global.KOLConnectApp) throw new Error("KOLConnect application helpers are unavailable.");
    return global.KOLConnectApp;
  }

  function formatBeijingDisplayTime(value, fallback) {
    const empty = fallback != null ? fallback : "";
    if (global.KOLConnectDateTime?.formatBeijingTime) {
      return global.KOLConnectDateTime.formatBeijingTime(value, empty);
    }
    if (value == null || value === "") return empty;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return empty || String(value);
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const get = type => parts.find(part => part.type === type)?.value || "";
    return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
  }

  function handleError(error) {
    if (error?.name !== "AbortError") getApp().showError(error);
  }

  async function reloadSettings() {
    const app = getApp();
    const result = await app.loadSettingsState({ signal: resources?.signal });
    const currentWorkbook = document.getElementById("creator-library-backup-workbook");
    if (currentWorkbook) {
      currentWorkbook.textContent = app.valueOf("creator-library-workbook-path").trim() || "--";
    }
    return result;
  }

  function t(key, values) {
    return getApp().t(key, values);
  }

  function renderWorkbookPathCapability() {
    const hint = document.getElementById("creator-library-workbook-path-hint");
    if (!hint) return;
    hint.textContent = t("settingsWorkbookPathHint");
  }

  function listen(id, type, listener) {
    const element = document.getElementById(id);
    if (element) resources.listen(element, type, listener);
  }

  function setSyncText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value ?? "--";
  }

  function syncAiProxyFieldVisibility() {
    const field = document.getElementById("ai-proxy-field");
    const mode = document.getElementById("ai-network-mode");
    if (field) field.hidden = (mode?.value || "auto") !== "custom";
  }

  function selectedAiProfile(providerId) {
    return aiConfiguration?.profiles?.[providerId] || {};
  }

  function renderAiProvider(configuration) {
    if (!configuration) return;
    aiConfiguration = configuration;
    const providerSelect = document.getElementById("ai-provider");
    const selected = String(configuration.provider || "openai");
    if (providerSelect) {
      providerSelect.replaceChildren();
      (configuration.provider_catalog || []).forEach(item => {
        const option = document.createElement("option");
        option.value = item.id;
        option.textContent = item.label;
        providerSelect.appendChild(option);
      });
      providerSelect.value = selected;
    }
    renderAiProfile(selected);
  }

  function renderAiProfile(providerId) {
    const catalog = (aiConfiguration?.provider_catalog || []).find(item => item.id === providerId) || {};
    const profile = selectedAiProfile(providerId);
    const endpoint = document.getElementById("ai-endpoint");
    const model = document.getElementById("ai-model");
    const enabled = document.getElementById("ai-enabled");
    const key = document.getElementById("ai-api-key");
    const clear = document.getElementById("ai-clear-key");
    const suggestions = document.getElementById("ai-model-suggestions");
    const nameField = document.getElementById("ai-provider-name-field");
    const nameInput = document.getElementById("ai-provider-name");
    const networkMode = document.getElementById("ai-network-mode");
    const proxyAddress = document.getElementById("ai-proxy-address");
    if (endpoint) {
      endpoint.value = profile.base_url || catalog.base_url || "";
      endpoint.readOnly = !catalog.custom_endpoint;
    }
    if (model) model.value = profile.model || catalog.default_model || "";
    if (enabled) enabled.checked = Boolean(profile.enabled);
    if (key) {
      key.value = "";
      key.placeholder = profile.key_configured ? t("settingsAiKeyConfigured") : t("settingsAiKeyMissing");
    }
    if (clear) {
      clear.checked = false;
      clear.disabled = !profile.key_configured;
    }
    if (nameField) nameField.hidden = !catalog.custom_endpoint;
    if (nameInput) nameInput.value = catalog.custom_endpoint ? (profile.display_name || "") : "";
    if (networkMode) networkMode.value = aiConfiguration?.network_mode || "auto";
    if (proxyAddress) proxyAddress.value = aiConfiguration?.proxy_address || "";
    syncAiProxyFieldVisibility();
    if (suggestions) {
      suggestions.replaceChildren();
      (catalog.model_suggestions || []).forEach(value => {
        const option = document.createElement("option");
        option.value = value;
        suggestions.appendChild(option);
      });
    }
    const hint = document.getElementById("ai-endpoint-hint");
    if (hint) {
      hint.hidden = !catalog.custom_endpoint;
      if (catalog.custom_endpoint) {
        if (typeof hint.setAttribute === "function") hint.setAttribute("data-i18n", "settingsAiCustomEndpointHint");
        hint.textContent = t("settingsAiCustomEndpointHint");
      }
    }
    const status = document.getElementById("ai-provider-status");
    if (status) {
      if (typeof status.removeAttribute === "function") status.removeAttribute("data-i18n");
      status.textContent = profile.key_configured ? t("settingsAiKeyReady") : t("settingsNotConfigured");
    }
  }

  async function loadAiProvider(api, options = {}) {
    const data = await api.get("/api/settings/ai-provider", options);
    renderAiProvider(data?.configuration);
    return data;
  }

  function renderAiResult(message, status = "") {
    const result = document.getElementById("ai-provider-result");
    if (!result) return;
    result.hidden = false;
    result.dataset.status = status;
    result.textContent = message;
  }

  function renderAiError(error) {
    const code = String(error?.responseData?.error?.code || error?.responseData?.error || "");
    const keys = {
      AI_PROVIDER_AUTHENTICATION_FAILED: "settingsAiAuthFailed",
      AI_PROVIDER_RATE_LIMITED: "settingsAiRateLimited",
      AI_PROVIDER_TIMEOUT: "settingsAiTimeout",
      AI_PROVIDER_CONNECTION_FAILED: "settingsAiConnectionFailed",
      AI_PROVIDER_UNSAFE_ENDPOINT: "settingsAiUnsafeEndpoint",
      AI_PROVIDER_INVALID_OUTPUT: "settingsAiIncompatibleOutput",
      AI_PROVIDER_DISABLED: "settingsAiDisabledError",
      AI_PROVIDER_UNAVAILABLE: "settingsAiUnavailable",
      AI_PROVIDER_CONFIGURATION_INVALID: "settingsAiConfigurationInvalid",
      AI_PROVIDER_ENDPOINT_KEY_REBIND_REQUIRED: "settingsAiEndpointKeyRebindRequired",
    };
    renderAiResult(t(keys[code] || "settingsAiOperationFailed"), "failed");
  }

  function renderGoogleSheetsResult(data, message = "") {
    const labels = { CONNECTED: "settingsConnected", AUTH_REQUIRED: "settingsAuthRequired", NOT_CONNECTED: "settingsNotConnected", NOT_CONFIGURED: "settingsNotConfigured" };
    setSyncText("google-sheets-status", labels[data?.status] ? t(labels[data.status]) : data?.status || t("settingsNotConfigured"));
    const result = document.getElementById("google-sheets-result");
    if (result) {
      result.hidden = false;
      result.textContent = message || (data?.error ? t("settingsOperationNotRun", { reason: data.error }) : t("googleSheetsSaved"));
    }
  }

  function renderFeishuChatStatus(data) {
    const labels = {
      disabled: "settingsDisabled",
      connecting: "settingsConnecting",
      connected: "settingsConnected",
      error: "settingsConnectionFailed",
    };
    const state = String(data?.state || "disabled");
    setSyncText("feishu-chat-status", labels[state] ? t(labels[state]) : t("settingsUnknown"));
    setSyncText("feishu-chat-transport", data?.transport === "long_connection" ? t("settingsFeishuLongConnection") : "--");
    setSyncText("feishu-chat-bot", data?.bot_enabled ? t("settingsEnabled") : t("settingsDisabled"));
    setSyncText("feishu-chat-last-connected", data?.last_connected_at || "--");
    setSyncText("feishu-chat-last-error", data?.last_error_code || "--");

    const enable = document.getElementById("feishu-chat-enable");
    const disable = document.getElementById("feishu-chat-disable");
    if (enable) enable.disabled = state === "connecting" || state === "connected";
    if (disable) disable.disabled = state === "disabled";
  }

  async function loadFeishuChatStatus(api, options = {}) {
    const data = await api.get("/api/feishu-chat/status", options);
    renderFeishuChatStatus(data);
    return data;
  }

  function stopFeishuChatPolling() {
    feishuChatPollGeneration += 1;
  }

  function startFeishuChatPolling(api) {
    const generation = ++feishuChatPollGeneration;
    const poll = async () => {
      if (!resources || resources.disposed || generation !== feishuChatPollGeneration) return;
      try {
        const data = await loadFeishuChatStatus(api, { signal: resources.signal });
        if (generation !== feishuChatPollGeneration) return;
        if (data?.state === "connecting") {
          resources.setTimeout(poll, FEISHU_CHAT_POLL_INTERVAL_MS);
          return;
        }
        if (data?.state === "error") renderFeishuChatResult(data, "status");
      } catch (error) {
        handleError(error);
      }
    };
    resources.setTimeout(poll, FEISHU_CHAT_POLL_INTERVAL_MS);
  }

  function renderFeishuChatResult(data, operation) {
    const message = document.getElementById("feishu-chat-result");
    if (!message) return;
    message.hidden = false;
    const ok = operation === "test" ? data?.ok === true : data?.state !== "error";
    message.dataset.status = ok ? "success" : "failed";
    if (ok) {
      message.textContent = operation === "test"
        ? t("settingsFeishuChatTestPassed")
        : operation === "disable"
          ? t("settingsFeishuChatStopped")
          : data?.state === "connected"
            ? t("settingsFeishuChatConnected")
            : t("settingsFeishuChatConnecting");
    } else {
      const code = String(data?.error_code || data?.last_error_code || "LONG_CONNECTION_FAILED");
      const guidance = {
        INVALID_APP_CREDENTIALS: "settingsFeishuCredentialsInvalid",
        FEISHU_CHAT_INVALID_CREDENTIALS: "settingsFeishuCredentialsInvalid",
        SDK_NOT_AVAILABLE: "settingsFeishuSdkUnavailable",
        BOT_CAPABILITY_NOT_ENABLED: "settingsFeishuBotCapabilityMissing",
        BOT_PERMISSION_MISSING: "settingsFeishuBotPermissionMissing",
        FEISHU_CHAT_PERMISSION_DENIED: "settingsFeishuBotPermissionMissing",
        FEISHU_CHAT_AUTH_FAILED: "settingsFeishuCredentialsInvalid",
        FEISHU_CHAT_LONG_CONNECTION_NOT_ENABLED: "settingsFeishuEventConfigurationError",
        EVENT_PERMISSION_MISSING: "settingsFeishuEventPermissionMissing",
        FEISHU_CHAT_EVENT_CONFIGURATION_ERROR: "settingsFeishuEventConfigurationError",
        FEISHU_CHAT_NETWORK_ERROR: "settingsFeishuNetworkError",
        FEISHU_CHAT_TLS_ERROR: "settingsFeishuTlsError",
        FEISHU_CHAT_DNS_ERROR: "settingsFeishuDnsError",
        FEISHU_CHAT_PROXY_ERROR: "settingsFeishuProxyError",
        FEISHU_CHAT_CONNECT_TIMEOUT: "settingsFeishuConnectTimeout",
        FEISHU_CHAT_SDK_ERROR: "settingsFeishuSdkError",
        FEISHU_CHAT_RUNTIME_ERROR: "settingsFeishuSdkError",
        LONG_CONNECTION_FAILED: "settingsFeishuLongConnectionFailed",
      };
      const diagnosticParts = [];
      if (data?.connection_stage) diagnosticParts.push(t("settingsFeishuConnectionStage", { stage: data.connection_stage }));
      if (data?.timeout_stage) diagnosticParts.push(t("settingsFeishuTimeoutStage", { stage: data.timeout_stage }));
      if (data?.feishu_api_code !== null && data?.feishu_api_code !== undefined && data?.feishu_api_code !== "") {
        diagnosticParts.push(t("settingsFeishuApiCode", { code: data.feishu_api_code }));
      }
      const diagnostics = diagnosticParts.length ? `\n${diagnosticParts.join(" · ")}` : "";
      message.textContent = `${t("settingsFeishuChatFailed", { code, guidance: t(guidance[code] || "settingsFeishuReviewLogs") })}${diagnostics}`;
    }
  }

  async function runFeishuChatOperation(api, operation, options = {}) {
    const button = document.getElementById(`feishu-chat-${operation}`);
    if (button) button.disabled = true;
    try {
      const data = await api.post(`/api/feishu-chat/${operation}`, {}, options);
      renderFeishuChatStatus(data);
      renderFeishuChatResult(data, operation);
      if (operation === "enable" && data?.state === "connecting") {
        startFeishuChatPolling(api);
      } else if (operation === "disable" || data?.state !== "connecting") {
        stopFeishuChatPolling();
      }
      return data;
    } finally {
      if (button) button.disabled = false;
    }
  }

  function schemaTableLabel(table) {
    return table === "creator" ? "Creator" : table === "account" ? "Creator Account" : t("settingsUnknown");
  }

  function renderSchemaValidationDetails(data) {
    const missing = Array.isArray(data?.missing_fields) ? data.missing_fields : [];
    const incompatible = Array.isArray(data?.incompatible_fields) ? data.incompatible_fields : [];
    const lines = [t("settingsFeishuSchemaNeedsReview")];
    for (const table of ["creator", "account"]) {
      const fields = missing
        .filter(item => item?.table === table && item?.field)
        .map(item => String(item.field));
      if (fields.length) {
        lines.push("", t("settingsFeishuMissingFields", { table: schemaTableLabel(table) }), ...fields.map(field => `- ${field}`));
      }
    }
    for (const table of ["creator", "account"]) {
      const fields = incompatible.filter(item => item?.table === table && item?.field);
      if (fields.length) {
        lines.push("", t("settingsFeishuIncompatibleFields", { table: schemaTableLabel(table) }));
        lines.push(...fields.map(item => `- ${t("settingsFeishuCurrentType", { field: String(item.field), type: String(item.actual_type ?? t("settingsUnknown")) })}`));
      }
    }
    return lines.join("\n");
  }

  function feishuOperationLabel(context = {}) {
    const labels = {
      authenticate: "settingsFeishuOperationAuthenticate",
      creator_field_list: "settingsFeishuOperationCreatorFieldList",
      account_field_list: "settingsFeishuOperationAccountFieldList",
      creator_record_list: "settingsFeishuOperationCreatorRecordList",
      account_record_list: "settingsFeishuOperationAccountRecordList",
      creator_create: "settingsFeishuOperationCreatorCreate",
      creator_update: "settingsFeishuOperationCreatorUpdate",
      account_create: "settingsFeishuOperationAccountCreate",
      account_update: "settingsFeishuOperationAccountUpdate",
      creator_relation_update: "settingsFeishuOperationCreatorRelationUpdate",
      account_relation_update: "settingsFeishuOperationAccountRelationUpdate",
    };
    const key = labels[String(context.operation || "")];
    return key ? t(key) : t("settingsFeishuOperationUnknown");
  }

  function renderFeishuFailure(data, operation) {
    const reason = String(data?.blocked_reason || data?.error_codes?.[0] || "FEISHU_SYNC_FAILED");
    const context = data?.error_context && typeof data.error_context === "object"
      ? data.error_context
      : {};
    const lines = [t("settingsFeishuOperationFailed", { operation: feishuOperationLabel(context) })];
    const apiCode = Number(context.feishu_api_code) || 0;
    if (apiCode) lines.push(t("settingsFeishuApiCode", { code: apiCode }));
    const diagnosticCode = String(context.code || reason);
    const endpoint = String(context.endpoint_category || "");
    const operationName = String(context.operation || "");
    const isWriteOperation = /(?:create|update)/.test(`${endpoint} ${operationName}`);
    const guidance = {
      PERMISSION_DENIED: isWriteOperation
        ? "settingsFeishuWritePermissionDenied"
        : "settingsFeishuReadPermissionDenied",
      AUTHENTICATION_FAILED: "settingsFeishuAuthenticationFailed",
      RATE_LIMITED: "settingsFeishuRateLimited",
      BASE_NOT_FOUND: "settingsFeishuBaseNotFound",
      TABLE_NOT_FOUND: "settingsFeishuTableNotFound",
      FIELD_NOT_FOUND: "settingsFeishuFieldNotFound",
      RECORD_NOT_FOUND: "settingsFeishuRecordNotFound",
      INVALID_FIELD_VALUE: "settingsFeishuInvalidFieldValue",
      INVALID_RELATION_VALUE: "settingsFeishuInvalidRelationValue",
      WRITE_CONFLICT: "settingsFeishuWriteConflict",
      REMOTE_VALIDATION_ERROR: "settingsFeishuRemoteValidationError",
      REMOTE_ERROR: "settingsFeishuRemoteUnknownError",
      FEISHU_FIELD_FETCH_FAILED: "settingsFeishuFieldFetchFailed",
    }[diagnosticCode];
    lines.push(t(guidance || "settingsFeishuReviewDiagnostics"));
    return lines.join("\n");
  }

  function renderSyncResult(data, operation) {
    const status = String(data?.status || "failed");
    const connectionLabel = data?.connection_ok === false
      ? t("settingsConfigurationError")
      : status === "failed"
        ? t("settingsUnavailable")
        : status === "blocked"
          ? t("settingsNeedsAttention")
          : t("settingsAvailable");
    setSyncText("feishu-sync-connection", connectionLabel);
    setSyncText("feishu-sync-local-creators", data?.local_creator_count);
    setSyncText("feishu-sync-remote-creators", data?.remote_creator_count);
    setSyncText("feishu-sync-create", data?.creator_create_count ?? data?.creator_created);
    setSyncText("feishu-sync-update", data?.creator_update_count ?? data?.creator_updated);
    setSyncText("feishu-sync-conflicts", data?.creator_conflict_count ?? data?.conflicts?.length ?? 0);
    setSyncText("feishu-sync-unmanaged", data?.remote_unmanaged_count);
    setSyncText("feishu-sync-relation-add", data?.relation_add_count ?? data?.relation_added);
    setSyncText("feishu-sync-relation-update", data?.relation_update_count ?? data?.relation_updated);
    setSyncText("feishu-sync-relation-remove", data?.relation_remove_count ?? data?.relation_removed);
    setSyncText("feishu-sync-relation-conflicts", data?.relation_conflict_count ?? 0);
    const summary = document.getElementById("feishu-sync-summary");
    if (summary) {
      const previewed = operation === "validate" || operation === "dry-run" || operation === "full" || operation === "full-sync";
      summary.hidden = !previewed;
    }
    const message = document.getElementById("feishu-sync-result");
    if (!message) return;
    message.hidden = false;
    message.dataset.status = status;
    if (status === "success") {
      message.textContent = operation === "full"
        ? t("settingsFeishuSyncComplete", { creatorCreated: data.creator_created || 0, creatorUpdated: data.creator_updated || 0, accountCreated: data.account_created || 0, accountUpdated: data.account_updated || 0, relationUpdated: data.relation_updated || 0 })
        : operation === "validate" ? t("settingsFeishuValidationPassed") : t("settingsFeishuDryRunComplete");
    } else if (status === "partial") {
      message.textContent = t("settingsFeishuSyncPartial", { count: Number(data.creator_failed || 0) + Number(data.account_failed || 0) });
    } else {
      const reason = data?.blocked_reason || data?.error_codes?.[0] || "FEISHU_SYNC_FAILED";
      const hasSchemaDetails = (data?.missing_fields?.length || 0) + (data?.incompatible_fields?.length || 0) > 0;
      message.textContent = reason === "FEISHU_SCHEMA_INVALID" && hasSchemaDetails
        ? renderSchemaValidationDetails(data)
        : renderFeishuFailure(data, operation);
    }
  }

  async function runSyncOperation(api, operation, options = {}) {
    const button = document.getElementById(`feishu-sync-${operation === "full" ? "full" : operation}`);
    if (button) button.disabled = true;
    try {
      const path = operation === "validate"
        ? "/api/feishu-sync/validate"
        : operation === "dry-run"
          ? "/api/feishu-sync/dry-run"
          : "/api/feishu-sync/full-sync";
      const data = await api.post(path, operation === "full" ? { confirm: true } : {}, options);
      renderSyncResult(data, operation);
      return data;
    } finally {
      if (button) button.disabled = false;
    }
  }

  function renderCleanResetResult(data, operation) {
    const summary = data?.summary || {};
    setSyncText("clean-reset-creators", summary.creators);
    setSyncText("clean-reset-accounts", summary.accounts);
    setSyncText("clean-reset-videos", summary.videos);
    setSyncText("clean-reset-snapshots", summary.snapshots);
    setSyncText("clean-reset-campaigns", summary.campaigns);
    const message = document.getElementById("clean-reset-result");
    if (!message) return;
    message.hidden = false;
    message.dataset.status = String(data?.status || "failed");
    if (operation === "preview" && data?.status === "success") {
      message.textContent = t("settingsResetPreviewDone");
    } else if (data?.status === "success") {
      message.textContent = t("settingsResetDone", { backup: String(data?.backup?.filename || "--") });
    } else {
      const review = Array.isArray(data?.review_items) ? data.review_items.join(t("settingsListSeparator")) : "";
      message.textContent = t("settingsOperationNotRun", { reason: review || data?.error || "CLEAN_RESET_FAILED" });
    }
  }

  async function runCleanReset(api, operation, options = {}) {
    const preview = operation === "preview";
    const button = document.getElementById(preview ? "clean-reset-preview" : "clean-reset-execute");
    if (button) button.disabled = true;
    try {
      const data = await api.post(
        preview ? "/api/settings/clean-reset/preview" : "/api/settings/clean-reset/execute",
        preview ? {} : { confirm: true },
        options,
      );
      renderCleanResetResult(data, operation);
      cleanResetPreview = preview
        && data?.status === "success"
        && Array.isArray(data?.review_items)
        && data.review_items.length === 0
        ? data
        : null;
      const execute = document.getElementById("clean-reset-execute");
      if (execute) execute.disabled = !cleanResetPreview;
      return data;
    } finally {
      if (button && preview) button.disabled = false;
    }
  }

  function renderStorageMigration(data) {
    const authority = String(data?.authority || "legacy_excel");
    const migrationCard = document.getElementById("storage-migration-card");
    const needsAttention = Boolean(
      data?.migration_required
      || data?.migration_status === "activation_recovery_required"
      || data?.migration_status === "migration_in_progress"
      || data?.migration_status === "migration_error"
    );
    // Keep the completed workflow out of the normal surface, but never hide a
    // legacy or interrupted migration that requires explicit user action.
    if (migrationCard) migrationCard.hidden = !needsAttention;
    const labels = { legacy_excel: "Excel", sqlite_active: "SQLite", migration_error: "settingsMigrationError", unsupported_schema: "settingsUnsupportedSchema" };
    setSyncText("storage-migration-authority", labels[authority]?.startsWith("settings") ? t(labels[authority]) : labels[authority] || authority);
    setSyncText("storage-migration-status", data?.migration_status || data?.status || "--");
    setSyncText("storage-migration-id", data?.migration_id || "--");
    setSyncText("storage-migration-backup", data?.backup?.filename || (data?.backup_ready ? t("settingsCreated") : "--"));
    const message = document.getElementById("storage-migration-result");
    if (message) {
      message.hidden = false;
      message.dataset.status = data?.status === "success" || data?.status === "ready_for_activation" ? "success" : String(data?.status || "");
      if (data?.status === "ready_for_activation") {
        const counts = data.counts || {};
        message.textContent = t("settingsMigrationReady", { creators: counts.creators || 0, accounts: counts.creator_accounts || 0, campaigns: counts.campaigns || 0 });
      } else if (authority === "sqlite_active") {
        message.textContent = t("settingsSqliteActive");
      } else if (data?.status === "cancelled") {
        message.textContent = t("settingsMigrationCancelled");
      } else if (data?.error) {
        message.textContent = t("settingsOperationNotRun", { reason: String(data.error) });
      } else {
        message.textContent = data?.migration_required ? t("settingsMigrationDetected") : t("settingsMigrationNotRequired");
      }
    }
    const prepared = data?.status === "ready_for_activation" && data?.confirmation_token;
    storageMigrationPreview = prepared ? data : null;
    const confirm = document.getElementById("storage-migration-confirm");
    const cancel = document.getElementById("storage-migration-cancel");
    const prepare = document.getElementById("storage-migration-prepare");
    const recover = document.getElementById("storage-migration-recover");
    if (confirm) confirm.disabled = !prepared;
    if (cancel) cancel.disabled = !prepared;
    if (prepare) prepare.disabled = authority === "sqlite_active";
    if (recover) recover.hidden = data?.migration_status !== "activation_recovery_required";
  }

  async function loadStorageMigrationStatus(api, options = {}) {
    const data = await api.get("/api/settings/storage-migration/status", options);
    renderStorageMigration(data);
    return data;
  }

  async function postStorageMigration(api, operation, payload = {}) {
    const data = await api.post(`/api/settings/storage-migration/${operation}`, {
      session_id: storageMigrationSession,
      ...payload,
    }, { signal: resources.signal });
    renderStorageMigration(data);
    return data;
  }

  function showSettingsCategory(categories, name) {
    categories.querySelectorAll('.settings-category').forEach(category => {
      category.hidden = category.dataset.settingsCategory !== name;
    });
    categories.querySelectorAll('[data-settings-category-tab]').forEach(button => {
      const active = button.dataset.settingsCategoryTab === name;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
  }


  function querySettingsNode(selector) {
    return typeof document !== "undefined" && typeof document.querySelector === "function"
      ? document.querySelector(selector)
      : null;
  }

  function getSettingsTitleNode() {
    const byId = typeof document !== "undefined" && typeof document.getElementById === "function"
      ? document.getElementById("settings-title-text")
      : null;
    return byId
      || querySettingsNode(".settings-page-title [data-i18n='settingsTitle']")
      || querySettingsNode("#settings-page-title");
  }

  function applySettingsTitleState() {
    const title = getSettingsTitleNode();
    if (!title) return;
    if (settingsTitleShowsAuthor) {
      title.removeAttribute("data-i18n");
      title.textContent = AUTHOR_DISPLAY_NAME;
      title.classList.add("is-author-link");
    } else {
      title.setAttribute("data-i18n", "settingsTitle");
      title.textContent = t("settingsTitle");
      title.classList.remove("is-author-link");
    }
  }

  async function openAuthorHomepage() {
    const desktopApi = global.pywebview?.api;
    if (desktopApi && typeof desktopApi.open_external_url === "function") {
      await desktopApi.open_external_url(AUTHOR_HOMEPAGE_URL);
    }
  }

  function bindSettingsTitleEasterEgg() {
    const title = getSettingsTitleNode();
    const version = typeof document !== "undefined" && typeof document.getElementById === "function"
      ? document.getElementById("settings-app-version")
      : null;
    if (title && !title.dataset.easterBound) {
      title.dataset.easterBound = "1";
      title.id = title.id || "settings-title-text";
      title.setAttribute("role", "button");
      title.tabIndex = 0;
      const activateTitle = event => {
        event.preventDefault();
        if (!settingsTitleShowsAuthor) {
          settingsTitleShowsAuthor = true;
          applySettingsTitleState();
          return;
        }
        openAuthorHomepage().catch(handleError);
      };
      title.addEventListener("click", activateTitle);
      title.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") activateTitle(event);
      });
    }
    if (version && !version.dataset.easterBound) {
      version.dataset.easterBound = "1";
      version.setAttribute("role", "button");
      version.tabIndex = 0;
      const restoreTitle = event => {
        event.preventDefault();
        event.stopPropagation();
        settingsTitleShowsAuthor = false;
        applySettingsTitleState();
      };
      version.addEventListener("click", restoreTitle);
      version.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") restoreTitle(event);
      });
    }
  }

  function organizeSettings() {

    const page = document.querySelector?.('section.page[data-page="settings"]');
    if (!page) return;
    const existingCategories = page.querySelector?.('.settings-categories');
    if (existingCategories) {
      showSettingsCategory(existingCategories, 'General');
      return;
    }
    const header = page.querySelector('.page-header');
    if (!header) return;
    const categories = document.createElement('div');
    categories.className = 'settings-categories';
    const controls = document.createElement('div');
    controls.className = 'settings-category-tabs';
    controls.setAttribute('role', 'tablist');
    const categoryEntries = [
      ['General', 'settingsCategoryGeneral', 'settingsCategoryGeneralHint', ['settings-general-card', 'settings-accounts-card']],
      ['Integrations', 'settingsCategoryIntegrations', 'settingsCategoryIntegrationsHint', ['settings-ai-provider-card', 'settings-feishu-config-card', 'feishu-chat-card']],
      ['Data', 'settingsCategoryData', 'settingsCategoryDataHint', ['settings-workbook-card', 'settings-backup-card', 'google-sheets-card', 'feishu-sync-card']],
      ['Advanced', 'settingsCategoryAdvanced', 'settingsCategoryAdvancedHint', ['settings-advanced-tools-card', 'storage-migration-card', 'clean-reset-card']],
    ];
    categoryEntries.forEach(([name, titleKey, hintKey, ids]) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'settings-category-tab';
      tab.dataset.settingsCategoryTab = name;
      tab.textContent = t(titleKey);
      tab.addEventListener('click', () => showSettingsCategory(categories, name));
      controls.appendChild(tab);
      const category = document.createElement('section');
      category.className = `settings-category settings-category-${name.toLowerCase()}`;
      category.dataset.settingsCategory = name;
      const heading = document.createElement('div');
      heading.className = 'settings-category-heading';
      const title = document.createElement('h2');
      title.dataset.i18n = titleKey;
      title.textContent = t(titleKey);
      const hint = document.createElement('p');
      hint.dataset.i18n = hintKey;
      hint.textContent = t(hintKey);
      heading.append(title, hint);
      const cards = document.createElement('div');
      cards.className = 'settings-category-cards';
      ids.map(id => document.getElementById(id)).filter(Boolean).forEach(card => cards.appendChild(card));
      category.append(heading, cards);
      categories.appendChild(category);
    });
    categories.prepend(controls);
    header.insertAdjacentElement('afterend', categories);
    showSettingsCategory(categories, 'General');
  }
  const settingsPage = {
    async load() {
      resources?.cleanup();
      resources = global.KOLConnectPageResources.create();
      organizeSettings();
      cleanResetPreview = null;
      storageMigrationPreview = null;
      await reloadSettings();
      if (typeof global.KOLConnectAPI?.get === "function") {
        try {
          const chatStatus = await loadFeishuChatStatus(
            global.KOLConnectAPI,
            { signal: resources.signal },
          );
          if (chatStatus?.state === "connecting") startFeishuChatPolling(global.KOLConnectAPI);
          await loadStorageMigrationStatus(global.KOLConnectAPI, { signal: resources.signal });
          await loadAiProvider(global.KOLConnectAPI, { signal: resources.signal });
        } catch (error) {
          handleError(error);
        }
      }
      renderWorkbookPathCapability();
      const resetExecute = document.getElementById("clean-reset-execute");
      if (resetExecute) resetExecute.disabled = true;
      applySettingsTitleState();
    },

    bind() {
      const app = getApp();
      const api = global.KOLConnectAPI;
      bindSettingsTitleEasterEgg();

      listen("save-ui-settings", "click", async () => {
        const language = app.valueOf("ui-language");
        try {
          // Keep the selected locale as the live authority even if a later
          // settings read returns an older persisted snapshot.
          app.setLanguage(language, { refreshCurrent: false });
          await api.post("/api/settings/ui", {
            language,
            debug_mode: app.checkedOf("debug-mode"),
          }, { signal: resources.signal });
          await api.post("/api/settings/profiles", {
            selected: app.valueOf("default-profile"),
          }, { signal: resources.signal });
          app.showSaved();
          await reloadSettings();
        } catch (error) {
          handleError(error);
        }
      });

      listen("settings-open-chrome-accounts", "click", () => global.KOLConnectPages.navigate("accounts"));
      listen("settings-open-mail-accounts", "click", () => global.KOLConnectPages.navigate("mail-accounts"));
      listen("settings-open-logs", "click", () => global.KOLConnectPages.navigate("logs"));

      listen("ai-provider", "change", () => renderAiProfile(app.valueOf("ai-provider")));
      listen("ai-network-mode", "change", () => syncAiProxyFieldVisibility());
      listen("ai-provider-save", "click", async () => {
        const button = document.getElementById("ai-provider-save");
        if (button?.disabled) return;
        const sequence = ++aiSaveSequence;
        const provider = app.valueOf("ai-provider");
        const payload = {
          provider,
          model: app.valueOf("ai-model").trim(),
          base_url: app.valueOf("ai-endpoint").trim(),
          enabled: app.checkedOf("ai-enabled"),
          clear_api_key: app.checkedOf("ai-clear-key"),
          network_mode: app.valueOf("ai-network-mode").trim() || "auto",
          proxy_address: app.valueOf("ai-proxy-address").trim(),
        };
        if (provider === "custom") payload.display_name = app.valueOf("ai-provider-name").trim();
        const key = app.valueOf("ai-api-key").trim();
        if (key) payload.api_key = key;
        if (button) button.disabled = true;
        renderAiResult(t("settingsAiSaving"), "pending");
        try {
          const data = await api.post("/api/settings/ai-provider", payload, { signal: resources.signal });
          if (sequence !== aiSaveSequence) return;
          aiConfiguration = data?.configuration || aiConfiguration;
          if (app.valueOf("ai-provider") === provider) renderAiProvider(data?.configuration);
          else renderAiProfile(app.valueOf("ai-provider"));
          renderAiResult(t("settingsAiSaved"), "success");
        } catch (error) {
          if (sequence === aiSaveSequence) renderAiError(error);
        } finally {
          if (sequence === aiSaveSequence && button) button.disabled = false;
        }
      });
      listen("ai-provider-test", "click", async () => {
        if (!global.confirm(t("settingsAiTestWarning"))) return;
        const button = document.getElementById("ai-provider-test");
        if (button) button.disabled = true;
        try {
          const data = await api.post("/api/settings/ai-provider/health", { remote: true }, { signal: resources.signal });
          renderAiResult(data?.health?.ok ? t("settingsAiTestSuccess") : t("settingsAiTestFailed"), data?.health?.ok ? "success" : "failed");
        } catch (error) { renderAiError(error); }
        finally { if (button) button.disabled = false; }
      });


      listen("system-health-run", "click", async () => {
        try {
          await app.loadSystemHealth({ signal: resources.signal });
        } catch (error) {
          handleError(error);
        }
      });

      listen("debug-mode", "change", () => {
        app.setDebugModeVisible(app.checkedOf("debug-mode"));
      });

      listen("feishu-save", "click", async () => {
        try {
          await api.post("/api/settings/feishu", {
            app_id: app.valueOf("feishu-app-id").trim(),
            app_secret: app.valueOf("feishu-app-secret").trim(),
            app_token: app.valueOf("feishu-app-token").trim(),
            creator_table_id: app.valueOf("feishu-creator-table-id").trim(),
            account_table_id: app.valueOf("feishu-account-table-id").trim(),
            contact_table_id: app.valueOf("feishu-contact-table-id").trim(),
          }, { signal: resources.signal });
          app.showSaved();
          await reloadSettings();
        } catch (error) {
          handleError(error);
        }
      });

      listen("creator-library-save-config", "click", async () => {
        try {
          await api.post("/api/settings/creator-library", {
            workbook_path: app.valueOf("creator-library-workbook-path").trim(),
          }, { signal: resources.signal });
          app.showSaved("\u8fbe\u4eba\u5e93\u6587\u4ef6\u8bbe\u7f6e\u5df2\u4fdd\u5b58\u3002");
          await reloadSettings();
        } catch (error) {
          handleError(error);
        }
      });

      listen("google-sheets-save", "click", async () => {
        try {
          await api.post("/api/settings/google-sheets", {
            client_id: app.valueOf("google-sheets-client-id").trim(),
            client_secret: app.valueOf("google-sheets-client-secret").trim(),
            spreadsheet_id: app.valueOf("google-sheets-spreadsheet-id").trim(),
          }, { signal: resources.signal });
          const data = await reloadSettings();
          renderGoogleSheetsResult(data.google_sheets, app.t("googleSheetsSaved"));
        } catch (error) { handleError(error); }
      });

      listen("google-sheets-connect", "click", async () => {
        try {
          const data = await api.post("/api/google-sheets/connect", {}, { signal: resources.signal });
          renderGoogleSheetsResult(data, app.t("googleSheetsConnected"));
        } catch (error) { handleError(error); }
      });

      listen("google-sheets-disconnect", "click", async () => {
        try {
          const data = await api.post("/api/google-sheets/disconnect", {}, { signal: resources.signal });
          renderGoogleSheetsResult(data, app.t("googleSheetsDisconnected"));
        } catch (error) { handleError(error); }
      });

      listen("google-sheets-sync", "click", async () => {
        try {
          const data = await api.post("/api/google-sheets/sync", {}, { signal: resources.signal });
          const completed = (data.worksheets || []).filter(item => item.status === "SUCCESS").length;
          renderGoogleSheetsResult(data, app.t("googleSheetsSynced", { count: completed }));
        } catch (error) {
          if (error?.responseData?.error === "AUTH_REQUIRED") {
            renderGoogleSheetsResult({ status: "AUTH_REQUIRED" }, app.t("googleSheetsAuthRequired"));
          } else handleError(error);
        }
      });

      listen("feishu-sync-validate", "click", async () => {
        try {
          await runSyncOperation(api, "validate", { signal: resources.signal });
        } catch (error) {
          handleError(error);
        }
      });

      listen("feishu-sync-dry-run", "click", async () => {
        try {
          await runSyncOperation(api, "dry-run", { signal: resources.signal });
        } catch (error) {
          handleError(error);
        }
      });

      listen("feishu-sync-full", "click", async () => {
        const confirmed = global.confirm(
          t("settingsFeishuSyncConfirm"),
        );
        if (!confirmed) return;
        try {
          await runSyncOperation(api, "full", { signal: resources.signal });
        } catch (error) {
          handleError(error);
        }
      });

      for (const operation of ["test", "enable", "disable"]) {
        listen(`feishu-chat-${operation}`, "click", async () => {
          try {
            await runFeishuChatOperation(api, operation, { signal: resources.signal });
          } catch (error) {
            handleError(error);
          }
        });
      }

      listen("clean-reset-preview", "click", async () => {
        cleanResetPreview = null;
        const execute = document.getElementById("clean-reset-execute");
        if (execute) execute.disabled = true;
        try {
          await runCleanReset(api, "preview", { signal: resources.signal });
        } catch (error) {
          handleError(error);
        }
      });
      listen("storage-migration-check", "click", async () => {
        try { await loadStorageMigrationStatus(api, { signal: resources.signal }); } catch (error) { handleError(error); }
      });
      listen("storage-migration-prepare", "click", async () => {
        storageMigrationPreview = null;
        try { await postStorageMigration(api, "prepare"); } catch (error) { handleError(error); }
      });
      listen("storage-migration-confirm", "click", async () => {
        if (!storageMigrationPreview) return;
        const confirmed = global.confirm(t("settingsMigrationConfirmText"));
        if (!confirmed) return;
        const preview = storageMigrationPreview;
        storageMigrationPreview = null;
        try {
          await postStorageMigration(api, "confirm", {
            confirm: true,
            migration_id: preview.migration_id,
            confirmation_token: preview.confirmation_token,
          });
        } catch (error) { handleError(error); }
      });
      listen("storage-migration-cancel", "click", async () => {
        if (!storageMigrationPreview) return;
        const preview = storageMigrationPreview;
        storageMigrationPreview = null;
        try {
          await postStorageMigration(api, "cancel", {
            migration_id: preview.migration_id,
            confirmation_token: preview.confirmation_token,
          });
        } catch (error) { handleError(error); }
      });
      listen("storage-migration-recover", "click", async () => {
        const migrationId = document.getElementById("storage-migration-id")?.textContent || "";
        try { await postStorageMigration(api, "recover", { migration_id: migrationId }); } catch (error) { handleError(error); }
      });

      listen("clean-reset-execute", "click", async () => {
        if (!cleanResetPreview) return;
        const summary = cleanResetPreview.summary || {};
        const confirmed = global.confirm(
          t("settingsResetConfirm", { creators: summary.creators || 0, accounts: summary.accounts || 0, videos: summary.videos || 0, snapshots: summary.snapshots || 0, campaigns: summary.campaigns || 0 }),
        );
        if (!confirmed) return;
        cleanResetPreview = null;
        const execute = document.getElementById("clean-reset-execute");
        if (execute) execute.disabled = true;
        try {
          await runCleanReset(api, "execute", { signal: resources.signal });
        } catch (error) {
          handleError(error);
        }
      });
      listen("creator-library-backup-create", "click", async () => {
        const button = document.getElementById("creator-library-backup-create");
        if (button) button.disabled = true;
        try {
          const data = await api.post(
            "/api/settings/creator-library/backup",
            {},
            { signal: resources.signal },
          );
          const backup = data?.backup || {};
          const latest = document.getElementById("creator-library-backup-latest");
          if (latest) {
            latest.textContent = backup.filename
              ? `${backup.filename} · ${formatBeijingDisplayTime(backup.created_at, "--")}`
              : "--";
          }
          app.showSaved(t("settingsBackupCreated"));
        } catch (error) {
          handleError(error);
        } finally {
          if (button) button.disabled = false;
        }
      });

      listen("ui-language", "change", () => {
        app.setLanguage(app.valueOf("ui-language"), { refreshCurrent: false });
      });
    },

    unbind() {
      stopFeishuChatPolling();
      resources?.cleanup();
      resources = null;
    },
  };

  global.KOLConnectPages.registerPage("settings", settingsPage);
})(window);
