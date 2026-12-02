(function createMailWorkspace(global) {
  "use strict";

  const $ = id => document.getElementById(id);
  const state = { generation: 0, csrf: "", context: null, options: null, templates: [], rankedTemplates: [], draft: null, aiCandidate: null, preview: null, authorization: null, dirty: false, busy: false, mode: "compose" };
  const t = (key, values) => {
    const translated = global.KOLConnectApp?.t?.(key, values);
    const template = translated && translated !== key ? translated : key;
    return String(template).replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? ""));
  };
  const selector = () => global.KOLConnectMailTemplateSelect;

  async function session() {
    const data = await global.KOLConnectAPI.get("/api/mail/send-security/session");
    state.csrf = data.csrf_token;
  }

  function secure(method, url, payload, signal) {
    const options = { signal, headers: { "X-KOLConnect-Mail-CSRF": state.csrf } };
    if (method !== "GET") options.payload = payload;
    return global.KOLConnectAPI.request(method, url, options);
  }

  function setStatus(value) { $("mail-workspace-status").textContent = String(value || ""); }
  function clearSendResult() {
    const result = $("mail-workspace-result");
    if (!result) return;
    result.hidden = true;
    result.dataset.tone = "";
    $("mail-workspace-result-title").textContent = "";
    $("mail-workspace-result-detail").textContent = "";
  }
  function setSendResult(tone, title, detail) {
    const result = $("mail-workspace-result");
    if (!result) { setStatus([title, detail].filter(Boolean).join(" ")); return; }
    result.hidden = false;
    result.dataset.tone = tone || "";
    $("mail-workspace-result-title").textContent = String(title || "");
    $("mail-workspace-result-detail").textContent = String(detail || "");
    if (tone === "success") global.KOLConnectApp?.showSaved?.(title);
  }
  function isManageMode() { return state.mode === "manage_templates"; }
  function profileFilters() {
    const context = state.context || {};
    const language = isManageMode() ? "" : String(context.language || "").trim();
    const audience = String(context.creatorTier || context.audienceType || "").trim().toLowerCase();
    return { language, audienceType: audience === "kol" || audience === "koc" ? audience : "", country: String(context.country || "").trim() };
  }
  function catalogLanguageOptions() {
    const api = global.KOLConnectCreatorLanguage;
    const ui = global.KOLConnectI18n?.getLocale?.() || "zh";
    if (api && typeof api.options === "function") return api.options(ui);
    if (api && typeof api.creatorLanguageOptions === "function") return api.creatorLanguageOptions(ui);
    return (global.KOLConnectMailTemplateSelect?.MAIL_LANGUAGES || []).map(value => ({
      value,
      label: api?.format?.(value, ui) || value,
    }));
  }
  function fillLanguageSelect(node, { includeAll = false, selected = "" } = {}) {
    if (!node) return;
    const api = global.KOLConnectCreatorLanguage;
    const ui = global.KOLConnectI18n?.getLocale?.() || "zh";
    const current = selected || node.value || "";
    const preserved = api?.preserved?.(current) || current;
    node.replaceChildren();
    const addOption = option => {
      if (typeof node.add === "function") node.add(option);
      else node.appendChild(option);
    };
    const optionValues = () => [...(node.options || [])].map(option => option.value);
    if (includeAll) addOption(new Option(t("mailWorkspaceLanguageAll"), ""));
    catalogLanguageOptions().forEach(item => addOption(new Option(item.label, item.value)));
    if (preserved && !optionValues().includes(preserved)) {
      addOption(new Option(api?.format?.(preserved, ui) || preserved, preserved));
    }
    if (preserved && optionValues().includes(preserved)) node.value = preserved;
    else node.value = includeAll ? "" : (optionValues().includes("en") ? "en" : (optionValues()[0] || ""));
  }
  function syncModeUi() {
    const manage = isManageMode();
    $("mail-workspace-modal")?.classList.toggle("is-manage", manage);
    const managePanel = $("mail-workspace-manage-panel");
    if (managePanel) managePanel.hidden = !manage;
    const composeExtras = $("mail-workspace-compose-template");
    if (composeExtras) composeExtras.hidden = manage;
    ["mail-workspace-account", "mail-workspace-recipient"].forEach(id => {
      const node = $(id);
      const field = node && typeof node.closest === "function" ? node.closest(".field") : node;
      if (field) field.hidden = manage;
    });
    const sendFooter = $("mail-workspace-footer");
    if (sendFooter) sendFooter.hidden = manage;
    const ai = document.querySelector(".mail-workspace-ai");
    if (ai) ai.hidden = manage;
    const preview = $("mail-workspace-preview");
    if (preview && manage) preview.hidden = true;
    const readBody = $("mail-workspace-read-body");
    if (readBody) readBody.hidden = manage;
    const title = $("mail-workspace-title");
    if (title) title.textContent = manage ? t("mailWorkspaceManageTemplates") : t("mailWorkspaceTitle");
    const returnButton = $("mail-workspace-return-compose");
    if (returnButton) returnButton.hidden = !manage;
    const context = $("mail-workspace-context");
    if (manage && context) context.textContent = t("mailWorkspaceManageReady");
  }
  function setBusy(value) {
    state.busy = value;
    $("mail-workspace-modal").querySelectorAll("button,select,input,textarea").forEach(node => {
      node.disabled = value;
    });
    if (!value) {
      $("mail-workspace-send").disabled = !state.preview || !$("mail-workspace-confirm").checked;
      updateTemplateActions();
      $("mail-workspace-ai-adopt").disabled = state.aiCandidate?.status !== "ready";
    }
  }

  function account() {
    return state.options?.mail_accounts?.find(item => item.mail_account_id === $("mail-workspace-account").value);
  }

  function draftType() { return state.context?.draftType || "initial_outreach"; }

  function resetTransient() {
    state.preview = null;
    state.authorization = null;
    $("mail-workspace-preview").hidden = true;
    $("mail-workspace-confirm").checked = false;
    $("mail-workspace-send").disabled = true;
    clearSendResult();
  }

  function clearAICandidate() {
    state.aiCandidate = null;
    $("mail-workspace-ai-candidate").hidden = true;
    $("mail-workspace-ai-candidate-subject").textContent = "";
    $("mail-workspace-ai-candidate-body").textContent = "";
  }

  function markDirty() {
    state.dirty = true;
    clearAICandidate();
    resetTransient();
  }

  function populateOptions() {
    fillLanguageSelect($("mail-workspace-language"), { includeAll: true, selected: $("mail-workspace-language")?.value || "" });
    fillLanguageSelect($("mail-workspace-template-language"), { selected: $("mail-workspace-template-language")?.value || "en" });
    const aiLanguage = selectedTemplate()?.language || state.context?.language || "en";
    fillLanguageSelect($("mail-workspace-ai-language"), { includeAll: false, selected: $("mail-workspace-ai-language")?.value || aiLanguage });
    const accountSelect = $("mail-workspace-account");
    accountSelect.replaceChildren(new Option(t("mailWorkspaceChooseAccount"), ""));
    (state.options.mail_accounts || []).forEach(item => accountSelect.add(new Option(`${item.name} · ${item.email}`, item.mail_account_id)));
    const recipientSelect = $("mail-workspace-recipient");
    recipientSelect.replaceChildren(new Option(t("mailWorkspaceChooseRecipient"), ""));
    const seen = new Set();
    (state.options.creator_contacts || []).forEach(item => {
      const email = String(item.account_email || "").trim().toLowerCase();
      if (!email || seen.has(email)) return;
      seen.add(email);
      recipientSelect.add(new Option(`${email} · ${item.platform || "--"} ${item.username || ""}`, email));
    });
    const contextEmail = String(state.context.recipientEmail || "").trim().toLowerCase();
    if (contextEmail && !seen.has(contextEmail)) recipientSelect.add(new Option(`${contextEmail} · ${t("mailWorkspaceObservedEmail")}`, contextEmail));
    const ai = state.options.ai_provider || {};
    $("mail-workspace-ai-provider").textContent = ai.enabled
      ? t("mailWorkspaceAIProvider", { provider: ai.provider, model: ai.model })
      : t("mailWorkspaceAIDisabled");
    $("mail-workspace-ai-generate").hidden = !ai.enabled;
  }

  async function loadTemplates(generation) {
    const filters = profileFilters();
    const manage = isManageMode();
    const language = manage ? $("mail-workspace-language")?.value.trim() || "" : filters.language;
    const audience = manage ? $("mail-workspace-template-audience")?.value.trim().toLowerCase() : "";
    const query = new URLSearchParams({ draft_type: draftType() });
    if (manage && audience && audience !== "all") query.set("audience_type", audience);
    if (manage && language) query.set("language", language);
    const data = await global.KOLConnectAPI.get(`/api/mail/templates?${query.toString()}`);
    if (generation !== state.generation) return;
    let templates = data.templates || [];
    if (manage) {
      const match = global.KOLConnectMailTemplateSelect?.languagesMatch;
      templates = templates.filter(item => !language || (match ? match(item.language, language) : String(item.language) === language));
      state.templates = templates;
      state.rankedTemplates = templates;
    } else {
      state.templates = templates;
      state.rankedTemplates = selector()?.rankMailTemplates(templates, filters) || templates;
    }
    const select = $("mail-workspace-template");
    select.replaceChildren(new Option(t(manage ? "mailWorkspaceSelectTemplateToEdit" : "mailWorkspaceChooseTemplate"), ""));
    (manage ? state.templates : state.rankedTemplates).forEach(item => select.add(new Option(`${item.name} · ${templateLanguageLabel(item.language)}`, item.template_id)));
    updateSelectedTemplateLabel();
    updateTemplateActions();
  }
  function templateLanguageLabel(language) {
    const value = String(language || "").trim();
    const api = global.KOLConnectCreatorLanguage;
    const ui = global.KOLConnectI18n?.getLocale?.() || "zh";
    const formatted = api?.format?.(value, ui);
    if (formatted) return formatted;
    const preserved = api?.preserved?.(value) || value;
    const canonical = global.KOLConnectMailTemplateSelect?.canonicalMailLanguage?.(value) || value;
    const option = catalogLanguageOptions().find(item => item.value === preserved || item.value === canonical);
    if (option?.label) return option.label;
    return preserved || canonical || t("mailWorkspaceLanguageEnglish");
  }
  function updateSelectedTemplateLabel() {
    const selected = selectedTemplate();
    const label = $("mail-workspace-selected-template");
    if (label) {
      label.textContent = selected
        ? t("mailWorkspaceCurrentTemplate", { name: selected.name, language: templateLanguageLabel(selected.language) })
        : t("mailWorkspaceChooseTemplate");
    }
    const switchButton = $("mail-workspace-switch-template");
    if (switchButton) switchButton.disabled = (state.rankedTemplates || []).length < 2 || state.busy;
  }
  function openManageTemplates() {
    state.returnContext = { ...(state.context || {}), mode: isManageMode() ? "compose" : (state.mode || "compose") };
    state.mode = "manage_templates";
    syncModeUi();
    const title = $("mail-workspace-title");
    if (title) title.textContent = t("mailWorkspaceManageTemplates");
    setStatus(t("mailWorkspaceManageReady"));
    return loadTemplates(state.generation);
  }
  function returnToCompose() {
    const context = { ...(state.returnContext || state.context || {}) };
    if (!context.mode || context.mode === "manage_templates") context.mode = "compose";
    return open(context);
  }
  function autoSelectTemplate() {
    const chosen = selector()?.selectMailTemplate(state.templates, profileFilters()) || state.rankedTemplates[0] || null;
    if (chosen) $("mail-workspace-template").value = chosen.template_id;
    updateSelectedTemplateLabel();
    updateTemplateActions();
    return chosen;
  }
  function switchTemplate() {
    const next = selector()?.cycleMailTemplates(state.templates, $("mail-workspace-template").value, profileFilters());
    if (!next) return Promise.resolve();
    $("mail-workspace-template").value = next.template_id;
    updateSelectedTemplateLabel();
    updateTemplateActions();
    return applyTemplate();
  }

  function selectedTemplate() {
    const id = $("mail-workspace-template").value;
    return (state.rankedTemplates || []).find(item => item.template_id === id)
      || state.templates.find(item => item.template_id === id);
  }
  function requiredTemplateVariables(...values) {
    const names = new Set();
    const pattern = /{{\s*([a-z][a-z0-9_]*)\s*}}/g;
    values.forEach(value => {
      for (const match of String(value || "").matchAll(pattern)) names.add(match[1]);
    });
    return Array.from(names).sort();
  }
  function selectTemplate(template) {
    if (!template) return;
    if ($("mail-workspace-template-name")) $("mail-workspace-template-name").value = template.name || "";
    if ($("mail-workspace-template-language")) fillLanguageSelect($("mail-workspace-template-language"), { selected: template.language || "en" });
    if ($("mail-workspace-ai-language")) fillLanguageSelect($("mail-workspace-ai-language"), { selected: template.language || "en" });
    if ($("mail-workspace-template-audience")) $("mail-workspace-template-audience").value = template.audience_type || "all";
    return loadTemplates(state.generation).then(() => {
      if (state.templates.some(item => item.template_id === template.template_id)) {
        $("mail-workspace-template").value = template.template_id;
      }
      updateTemplateActions();
    });
  }
  function updateTemplateActions() {
    const selected = selectedTemplate();
    const editable = selected?.template_source === "user";
    $("mail-workspace-update-template").disabled = !editable || state.busy;
    $("mail-workspace-deactivate-template").disabled = !editable || state.busy;
  }

  async function open(context = {}) {
    state.generation += 1;
    const generation = state.generation;
    state.context = { ...context };
    state.mode = context.mode === "manage_templates" ? "manage_templates"
      : (context.draftType === "reply" || context.mode === "reply") ? "reply" : "compose";
    state.dirty = false;
    state.draft = null;
    clearAICandidate();
    state.preview = null;
    state.authorization = null;
    $("mail-workspace-modal").hidden = false;
    syncModeUi();
    $("mail-workspace-context").textContent = isManageMode()
      ? t("mailWorkspaceManageReady")
      : (context.creatorName || context.recipientEmail || t("mailWorkspaceNewMessage"));
    $("mail-workspace-subject").value = context.subject ? `Re: ${context.subject}` : "";
    $("mail-workspace-body").value = "";
    $("mail-workspace-source").hidden = true;
    $("mail-workspace-source-body").textContent = "";
    $("mail-workspace-read-body").hidden = !context.mailMessageId;
    if (context.language && $("mail-workspace-language")) $("mail-workspace-language").value = context.language;
    resetTransient();
    setStatus(t("mailWorkspaceLoading"));
    try {
      await session();
      const data = await secure("GET", `/api/mail/workspace/options?creator_id=${encodeURIComponent(context.creatorId || "")}`, undefined);
      if (generation !== state.generation) return;
      state.options = data;
      populateOptions();
      await loadTemplates(generation);
      if (context.draftId) {
        const draftData = await secure("GET", `/api/mail/drafts/${encodeURIComponent(context.draftId)}`, undefined);
        if (generation !== state.generation) return;
        const draft = draftData.draft;
        const recipient = String(draft.to_addresses?.[0] || "").trim().toLowerCase();
        const recipientSelect = $("mail-workspace-recipient");
        if (recipient && !Array.from(recipientSelect.options).some(option => option.value === recipient)) {
          recipientSelect.add(new Option(`${recipient} · ${t("mailWorkspaceObservedEmail")}`, recipient));
        }
        $("mail-workspace-account").value = draft.mail_account_id || "";
        recipientSelect.value = recipient;
        $("mail-workspace-subject").value = draft.subject || "";
        $("mail-workspace-body").value = draft.body_text || "";
        state.draft = draft;
        state.dirty = false;
        $("mail-workspace-context").textContent = context.templateName
          ? `${context.creatorName || recipient} · ${context.templateName}`
          : context.creatorName || recipient || t("mailWorkspaceNewMessage");
      } else {
        if (context.mailAccountId) $("mail-workspace-account").value = context.mailAccountId;
        if (context.recipientEmail) $("mail-workspace-recipient").value = String(context.recipientEmail).trim().toLowerCase();
        const chosen = autoSelectTemplate();
        if (chosen && !isManageMode() && !context.mailMessageId) await applyTemplate();
      }
      setStatus(isManageMode() ? t("mailWorkspaceManageReady") : t("mailWorkspaceReady"));
    } catch (error) {
      if (generation === state.generation) global.KOLConnectApp.showError(error);
    }
  }

  function close() {
    if (state.dirty && !global.confirm(t("mailWorkspaceDiscardConfirm"))) return;
    state.generation += 1;
    $("mail-workspace-modal").hidden = true;
    state.context = null;
  }

  function draftPayload() {
    const selected = account();
    return {
      context_type: state.context.mailMessageId ? "reply" : "initial",
      reply_mail_message_id: state.context.mailMessageId || null,
      mail_account_id: selected?.mail_account_id || "",
      from_address: selected?.email || "",
      to_addresses: [$("mail-workspace-recipient").value],
      cc_addresses: [],
      subject: $("mail-workspace-subject").value,
      body_text: $("mail-workspace-body").value,
    };
  }

  async function saveDraft() {
    const payload = draftPayload();
    const data = state.draft
      ? await secure("PUT", `/api/mail/drafts/${encodeURIComponent(state.draft.draft_id)}`, { ...payload, version: state.draft.version })
      : await secure("POST", "/api/mail/drafts", payload);
    state.draft = data.draft;
    state.dirty = false;
    return state.draft;
  }

  async function readBody() {
    if (!state.context.mailMessageId) return;
    const generation = state.generation;
    setBusy(true);
    try {
      const data = await secure("POST", `/api/mail/messages/${encodeURIComponent(state.context.mailMessageId)}/body`, {});
      if (generation !== state.generation) return;
      $("mail-workspace-source-body").textContent = data.message.body_text || t("mailWorkspaceBodyEmpty");
      $("mail-workspace-source").hidden = false;
      setStatus(t("mailWorkspaceBodyLoaded"));
    } finally { setBusy(false); }
  }

  async function applyTemplate() {
    const templateId = $("mail-workspace-template").value;
    if (!templateId) return;
    const creatorName = state.context.creatorName || "Creator";
    const senderName = account()?.sender_name || account()?.name || "KOLConnect";
    const variables = {
      creator_name: creatorName, sender_name: senderName, brand_name: "KOLConnect",
      collaboration_type: "creator", campaign_name: "", game_name: "",
    };
    setBusy(true);
    try {
      const data = await secure("POST", `/api/mail/templates/${encodeURIComponent(templateId)}/render`, { variables });
      $("mail-workspace-subject").value = data.rendered.subject;
      $("mail-workspace-body").value = data.rendered.body;
      markDirty();
    } finally { setBusy(false); }
  }

  async function saveTemplate() {
    const name = $("mail-workspace-template-name")?.value.trim() || global.prompt(t("mailWorkspaceTemplateName"), "")?.trim();
    if (!name) return;
    const subject = $("mail-workspace-subject").value;
    const body = $("mail-workspace-body").value;
    setBusy(true);
    try {
      const data = await secure("POST", "/api/mail/templates", {
        draft_type: draftType(),
        language: $("mail-workspace-template-language")?.value.trim() || $("mail-workspace-language")?.value.trim() || "en",
        name,
        audience_type: $("mail-workspace-template-audience")?.value || "all",
        subject_template: subject, body_template: body,
        required_variables: requiredTemplateVariables(subject, body),
      });
      await selectTemplate(data.template);
      setStatus(t("mailWorkspaceTemplateSaved"));
    } finally { setBusy(false); }
  }

  async function updateTemplate() {
    const template = selectedTemplate();
    if (!template || template.template_source !== "user") return;
    const subject = $("mail-workspace-subject").value;
    const body = $("mail-workspace-body").value;
    setBusy(true);
    try {
      const data = await secure("PUT", `/api/mail/templates/${encodeURIComponent(template.template_id)}`, {
        template_version: template.template_version,
        draft_type: template.draft_type,
        language: $("mail-workspace-template-language")?.value.trim() || template.language,
        name: $("mail-workspace-template-name")?.value.trim() || template.name,
        audience_type: $("mail-workspace-template-audience")?.value || template.audience_type || "all",
        subject_template: subject,
        body_template: body,
        required_variables: requiredTemplateVariables(subject, body),
      });
      await selectTemplate(data.template);
      setStatus(t("mailWorkspaceTemplateUpdated"));
    } finally { setBusy(false); updateTemplateActions(); }
  }

  async function deactivateTemplate() {
    const template = selectedTemplate();
    if (!template || template.template_source !== "user" || !global.confirm(t("mailWorkspaceDeactivateConfirm"))) return;
    setBusy(true);
    try {
      await secure("DELETE", `/api/mail/templates/${encodeURIComponent(template.template_id)}`, { template_version: template.template_version });
      await loadTemplates(state.generation);
      setStatus(t("mailWorkspaceTemplateDeactivated"));
    } finally { setBusy(false); updateTemplateActions(); }
  }

  async function generateAI() {
    if (!$("mail-workspace-ai-consent").checked) throw new Error(t("mailWorkspaceAIConsentRequired"));
    setBusy(true);
    try {
      const draft = await saveDraft();
      const context = {
        creator_name: String(state.context.creatorName || ""),
        source_subject: String(state.context.subject || ""),
        source_body: $("mail-workspace-source").hidden ? $("mail-workspace-body").value : $("mail-workspace-source-body").textContent,
      };
      Object.keys(context).forEach(key => { if (!context[key]) delete context[key]; });
      const provider = state.options.ai_provider.provider;
      const result = await secure("POST", "/api/mail/ai-draft-candidates", {
        draft_id: draft.draft_id, draft_version: draft.version,
        operation: $("mail-workspace-ai-operation").value, draft_type: draftType(),
        language_selection: { mode: "explicit", target_language: $("mail-workspace-ai-language")?.value.trim() || selectedTemplate()?.language || state.context?.language || "en" },
        context, protected_facts: [],
        consent: { confirmed: true, provider, purpose: "mail_ai_draft", context_fields: Object.keys(context).sort() },
      });
      if (!result.candidate) throw new Error(result.error_code || t("mailWorkspaceAIFailed"));
      state.aiCandidate = result.candidate;
      $("mail-workspace-ai-candidate-subject").textContent = result.candidate.subject || "";
      $("mail-workspace-ai-candidate-body").textContent = result.candidate.body_text || "";
      $("mail-workspace-ai-candidate").hidden = false;
      $("mail-workspace-ai-adopt").disabled = result.candidate.status !== "ready";
      setStatus(t("mailWorkspaceAICandidateReady"));
    } finally { setBusy(false); }
  }

  async function adoptAICandidate() {
    const candidate = state.aiCandidate;
    if (!candidate || !state.draft) return;
    setBusy(true);
    try {
      const adopted = await secure("POST", `/api/mail/ai-draft-candidates/${encodeURIComponent(candidate.candidate_id)}/adopt`, { draft_id: state.draft.draft_id, draft_version: state.draft.version });
      state.draft = adopted.draft;
      state.context.aiAdopted = true;
      $("mail-workspace-subject").value = state.draft.subject;
      $("mail-workspace-body").value = state.draft.body_text;
      state.dirty = true;
      clearAICandidate();
      resetTransient();
      setStatus(t("mailWorkspaceAICandidateAdopted"));
    } finally { setBusy(false); }
  }

  async function preview() {
    setBusy(true);
    try {
      const draft = await saveDraft();
      const data = await secure("POST", `/api/mail/drafts/${encodeURIComponent(draft.draft_id)}/preview`, {});
      state.preview = data.preview;
      $("mail-workspace-preview-envelope").textContent = `${state.preview.from_address} → ${state.preview.to_addresses.join(", ")}`;
      $("mail-workspace-preview-subject").textContent = state.preview.subject;
      $("mail-workspace-preview-body").textContent = state.preview.body_text;
      $("mail-workspace-preview").hidden = false;
      $("mail-workspace-confirm").checked = false;
      setStatus(t("mailWorkspacePreviewReady"));
    } finally { setBusy(false); }
  }

  async function send() {
    if (!state.preview || !$("mail-workspace-confirm").checked) return;
    setBusy(true);
    try {
      const authData = await secure("POST", `/api/mail/drafts/${encodeURIComponent(state.draft.draft_id)}/preview`, {
        confirm: true, preview_id: state.preview.preview_id,
        authorization_source: state.context.aiAdopted ? "human_approved_ai_proposal" : "human_direct",
      });
      state.authorization = authData.authorization;
      const idempotency = global.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const data = await secure("POST", "/api/mail/send", {
        preview_id: state.preview.preview_id,
        confirmation_token: state.authorization.confirmation_token,
        idempotency_key: idempotency,
      });
      const attempt = data.attempt;
      const recipient = ($("mail-workspace-recipient").value || attempt.recipients?.[0]?.recipient_address || "").trim();
      const failed = (attempt.recipients || []).filter(item => item.outcome && item.outcome !== "accepted");
      const reason = [attempt.safe_error_code, attempt.error_message, ...failed.map(item => item.safe_error_code || item.outcome)]
        .filter(Boolean).join(" · ") || t("mailWorkspaceSendFailedFallback");
      if (attempt.outcome === "accepted") {
        setSendResult("success", t("mailWorkspaceSendSuccess", { recipient }), "");
        setStatus("");
      } else if (attempt.outcome === "failed") {
        setSendResult("error", t("mailWorkspaceSendFailed"), reason);
        setStatus("");
      } else {
        setSendResult("warning", t("mailWorkspaceSendUnknown"), reason);
        setStatus("");
      }
      state.dirty = false;
      state.preview = null;
      $("mail-workspace-confirm").checked = false;
      $("mail-workspace-send").disabled = true;
    } catch (error) {
      setSendResult("error", t("mailWorkspaceSendFailed"), error?.message || t("mailWorkspaceSendFailedFallback"));
      throw error;
    } finally { setBusy(false); }
  }

  function bind() {
    $("mail-workspace-close")?.addEventListener("click", close);
    $("mail-workspace-read-body")?.addEventListener("click", () => readBody().catch(global.KOLConnectApp.showError));
    $("mail-workspace-return-compose")?.addEventListener("click", () => returnToCompose().catch(global.KOLConnectApp.showError));
    $("mail-workspace-save-template")?.addEventListener("click", () => saveTemplate().catch(global.KOLConnectApp.showError));
    $("mail-workspace-update-template")?.addEventListener("click", () => updateTemplate().catch(global.KOLConnectApp.showError));
    $("mail-workspace-deactivate-template")?.addEventListener("click", () => deactivateTemplate().catch(global.KOLConnectApp.showError));
    $("mail-workspace-ai-generate")?.addEventListener("click", () => generateAI().catch(global.KOLConnectApp.showError));
    $("mail-workspace-ai-adopt")?.addEventListener("click", () => adoptAICandidate().catch(global.KOLConnectApp.showError));
    $("mail-workspace-preview-button")?.addEventListener("click", () => preview().catch(global.KOLConnectApp.showError));
    $("mail-workspace-send")?.addEventListener("click", () => send().catch(global.KOLConnectApp.showError));
    $("mail-workspace-switch-template")?.addEventListener("click", () => switchTemplate().catch(global.KOLConnectApp.showError));
    $("mail-workspace-open-manage-templates")?.addEventListener("click", () => openManageTemplates().catch(global.KOLConnectApp.showError));
    $("mail-workspace-confirm")?.addEventListener("change", event => { $("mail-workspace-send").disabled = !state.preview || !event.target.checked; });
    ["mail-workspace-language", "mail-workspace-template-audience"].forEach(id => $(id)?.addEventListener("change", () => loadTemplates(state.generation).catch(global.KOLConnectApp.showError)));
    $("mail-workspace-template")?.addEventListener("change", () => {
      updateTemplateActions();
      if (!isManageMode()) return;
      const selected = selectedTemplate();
      if (!selected) return;
      if ($("mail-workspace-template-name")) $("mail-workspace-template-name").value = selected.name || "";
      if ($("mail-workspace-template-language")) fillLanguageSelect($("mail-workspace-template-language"), { selected: selected.language || "en" });
      if ($("mail-workspace-template-audience")) $("mail-workspace-template-audience").value = selected.audience_type || "all";
      $("mail-workspace-subject").value = selected.subject_template || "";
      $("mail-workspace-body").value = selected.body_template || "";
    });
    ["mail-workspace-account", "mail-workspace-recipient", "mail-workspace-subject", "mail-workspace-body"].forEach(id => $(id)?.addEventListener("input", markDirty));
    global.addEventListener("beforeunload", event => { if (state.dirty && !$("mail-workspace-modal").hidden) { event.preventDefault(); event.returnValue = ""; } });
  }

  async function consumeDesktopHandoff() {
    try {
      const data = await global.KOLConnectAPI.get("/api/extension/workspace/mail-handoff");
      if (!data?.context || typeof data.context !== "object") return;
      try { await global.KOLConnectPages?.navigate("mail-follow-up"); } catch (_) {}
      await open(data.context);
    } catch (_) {}
  }

  function startDesktopHandoffPolling() {
    if (state.handoffTimer) return;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      consumeDesktopHandoff();
    };
    state.handoffTimer = setInterval(tick, 2000);
    document.addEventListener("visibilitychange", tick);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind, { once: true }); else bind();
  global.KOLConnectMailWorkspace = Object.freeze({ open, startDesktopHandoffPolling, consumeDesktopHandoff });
  document.addEventListener?.("kolconnect:mail-workspace-handoff", event => {
    const context = event.detail && typeof event.detail === "object" ? event.detail : null;
    if (!context) return;
    if (context.mode !== "manage_templates" && !context.creatorName && !context.recipientEmail && !context.draftId && !context.mailMessageId) return;
    open(context).catch(error => global.KOLConnectApp.showError(error));
  });
})(window);
