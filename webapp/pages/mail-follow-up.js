(function registerMailFollowUpPage(global) {
  "use strict";

  let resources = null;
  let groups = [];
  let queuedGroups = [];
  let filter = "actionable";
  let currentPage = 1;
  let actionPending = false;
  const PAGE_SIZE = 20;

  const element = id => document.getElementById(id);
  const app = () => global.KOLConnectApp;
  const t = (key, values) => {
    const translated = app()?.t?.(key, values);
    const template = translated && translated !== key ? translated : key;
    return String(template).replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? ""));
  };

  function text(value, fallback = "—") {
    const normalized = String(value ?? "").trim();
    return normalized || fallback;
  }

  function waitingLabel(value) {
    return ({ me: "mailFollowupWaitingMe", creator: "mailFollowupWaitingCreator", unknown: "mailFollowupWaitingUnknown" })[value]
      ? t(({ me: "mailFollowupWaitingMe", creator: "mailFollowupWaitingCreator", unknown: "mailFollowupWaitingUnknown" })[value])
      : t("mailFollowupWaitingUnknown");
  }

  function waitingHelp(value) {
    return value === "unknown"
      ? t("mailFollowupUnknownHelp")
      : "";
  }

  function historyLabel(value) {
    if (value === true) return t("mailFollowupHistoryPartial");
    if (value === null || value === undefined) return t("mailFollowupHistoryUnknown") || "--";
    return t("mailFollowupHistorySynced");
  }
  function formatMailTime(value) {
    const raw = String(value ?? "").trim();
    if (!raw) return "--";
    return global.KOLConnectDateTime?.formatBeijingTime?.(raw, "--") || raw.replace("T", " ").replace(/Z$/, "");
  }
  function hasUnknownStatus() {
    return groups.some(group => group.waiting_for === "unknown");
  }

  function historyHelp(value) {
    return value === null || value === undefined
      ? t("mailFollowupHistoryHelp")
      : "";
  }

  function daysLabel(value) {
    return Number.isInteger(value) && value >= 0 ? t("mailFollowupDays", { days: value }) : "—";
  }

  function rowKey(group) {
    return `${group.creator_id}\u0000${group.correspondent_email}`;
  }

  function visibleGroups() {
    return groups.filter(group => {
      if (filter === "actionable") return group.actionability === "normal";
      if (filter === "all") return true;
      return group.waiting_for === filter;
    });
  }

  function actionButton(label, action, group, className = "soft-btn") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `${className} compact-btn`;
    button.textContent = label;
    button.dataset.followupAction = action;
    button.dataset.creatorId = group.creator_id;
    button.dataset.correspondentEmail = group.correspondent_email;
    button.disabled = actionPending;
    return button;
  }

  function appendActionButtons(cell, group) {
    const actions = document.createElement("div");
    actions.className = "mail-followup-actions";
    const compose = actionButton(
      group.latest_direction === "inbound" ? t("mailWorkspaceReply") : t("mailWorkspaceFollowUp"),
      "compose", group, "primary-btn",
    );
    compose.dataset.mailMessageId = group.latest_mail_message_id || "";
    compose.dataset.mailAccountId = group.latest_mail_account_id || "";
    compose.dataset.mailSubject = group.latest_subject || "";
    compose.dataset.creatorName = group.creator_name || "";
    compose.dataset.draftType = group.latest_direction === "inbound" ? "reply" : "follow_up";
    actions.appendChild(compose);
    const history = actionButton(t("mailFollowupViewHistory"), "history", group, "soft-btn");
    history.dataset.followupHistory = "1";
    actions.appendChild(history);
    if (group.actionability === "stopped") {
      actions.appendChild(actionButton(t("mailFollowupResume"), "resume", group, "secondary-btn"));
    } else {
      const defer = document.createElement("details");
      defer.className = "mail-followup-defer-menu";
      const toggle = document.createElement("summary");
      toggle.className = "secondary-btn compact-btn";
      toggle.textContent = t("mailFollowupSnooze");
      const menu = document.createElement("div");
      menu.className = "mail-followup-defer-options";
      [
        [t("mailFollowupTomorrow"), "snooze:1"],
        [t("mailFollowupThreeDays"), "snooze:3"],
        [t("mailFollowupChooseDate"), "snooze:custom"],
        [t("mailFollowupClearSnooze"), "clear_snooze"],
      ].forEach(([label, action]) => menu.appendChild(actionButton(label, action, group, "secondary-btn")));
      defer.append(toggle, menu);
      actions.appendChild(defer);
      actions.appendChild(actionButton(t("mailFollowupStop"), "stop", group));
    }
    actions.appendChild(actionButton(
      group.export_queue_added_at ? t("mailFollowupExportRemove") : t("mailFollowupExportAdd"),
      group.export_queue_added_at ? "export_remove" : "export_add", group,
      "secondary-btn",
    ));
    cell.appendChild(actions);
  }

  function appendGroupRow(body, group, queueOnly = false) {
    const row = document.createElement("tr");
    const creatorCell = document.createElement("td");
    const creatorId = String(group.creator_id || "").trim();
    const creatorName = text(group.creator_name, t("unnamedCreator"));
    if (creatorId && String(group.creator_name || "").trim()) {
      const creatorLink = document.createElement("button");
      creatorLink.type = "button";
      creatorLink.className = "text-link mail-followup-creator-link";
      creatorLink.dataset.followupCreatorId = creatorId;
      creatorLink.textContent = creatorName;
      creatorCell.appendChild(creatorLink);
    } else {
      creatorCell.textContent = creatorName;
    }
    row.appendChild(creatorCell);
    const cells = [
      [text(group.correspondent_email)],
      [waitingLabel(group.waiting_for), waitingHelp(group.waiting_for)],
      [daysLabel(group.days_waiting)],
      [formatMailTime(group.last_mail_at)],
    ];
    if (!queueOnly) cells.push(
      [text(group.synced_inbound_count, "0")],
      [text(group.synced_outbound_count, "0")],
      [historyLabel(group.partial_history), historyHelp(group.partial_history)],
    );
    cells.forEach(([value, help]) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      if (help) cell.title = help;
      row.appendChild(cell);
    });
    const actions = document.createElement("td");
    appendActionButtons(actions, group);
    row.appendChild(actions);
    body.appendChild(row);
  }

  function render() {
    if (filter === "unknown" && !hasUnknownStatus()) filter = "actionable";
    const rows = visibleGroups();
    const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    currentPage = Math.min(Math.max(1, currentPage), totalPages);
    const rangeStart = rows.length ? (currentPage - 1) * PAGE_SIZE : 0;
    const pageRows = rows.slice(rangeStart, rangeStart + PAGE_SIZE);
    const body = element("mail-followup-list");
    const empty = element("mail-followup-empty");
    body.replaceChildren();
    pageRows.forEach(group => appendGroupRow(body, group));
    empty.hidden = rows.length !== 0;
    element("mail-followup-summary").textContent = t("mailFollowupSummary", { visible: rows.length, total: groups.length });
    const pagination = element("mail-followup-pagination");
    pagination.hidden = rows.length === 0;
    element("mail-followup-range").textContent = t("mailFollowupRange", {
      start: rows.length ? rangeStart + 1 : 0,
      end: rangeStart + pageRows.length,
      total: rows.length,
    });
    element("mail-followup-page").textContent = t("mailFollowupPage", { page: currentPage, total: totalPages });
    element("mail-followup-previous").disabled = currentPage <= 1;
    element("mail-followup-next").disabled = currentPage >= totalPages;
    document.querySelectorAll("[data-followup-filter]").forEach(button => {
      const name = button.dataset.followupFilter || "";
      if (name === "unknown") {
        button.hidden = !hasUnknownStatus();
        if (button.hidden && filter === "unknown") filter = "actionable";
      }
      button.classList.toggle("active", button.dataset.followupFilter === filter);
    });
  }

  async function openCreatorHistory(group) {
    const panel = element("mail-followup-history-panel");
    const list = element("mail-followup-history-list");
    const title = element("mail-followup-history-title");
    const meta = element("mail-followup-history-meta");
    if (!panel || !list) return;
    panel.hidden = false;
    if (title) title.textContent = t("mailFollowupHistoryTitleWithName", { name: text(group.creator_name, t("unnamedCreator")) });
    if (meta) meta.textContent = text(group.correspondent_email);
    list.replaceChildren(document.createTextNode(t("mailFollowupLoading")));
    const data = await global.KOLConnectAPI.get(
      `/api/mail/follow-up/history?creator_id=${encodeURIComponent(group.creator_id || "")}`,
      { signal: resources?.signal },
    );
    const messages = Array.isArray(data.messages) ? data.messages : [];
    list.replaceChildren();
    if (!messages.length) {
      list.appendChild(document.createTextNode(t("mailFollowupHistoryEmpty")));
      return;
    }
    messages.forEach(message => {
      const item = document.createElement("article");
      item.className = "mail-history-item";
      const heading = document.createElement("h3");
      heading.textContent = message.subject || "(No subject)";
      const details = document.createElement("p");
      details.className = "hint";
      const direction = message.direction === "outbound" ? t("mailFollowupOutbound") : t("mailFollowupInbound");
      details.textContent = `${direction} · ${text(message.from_email)} → ${text(message.to_email)} · ${formatMailTime(message.message_at || message.observed_at)}`;
      item.append(heading, details);
      list.appendChild(item);
    });
  }

  function renderExportQueue() {
    const body = element("mail-followup-export-list");
    const empty = element("mail-followup-export-empty");
    body.replaceChildren();
    queuedGroups.forEach(group => appendGroupRow(body, group, true));
    empty.hidden = queuedGroups.length !== 0;
  }

  function renderChecklistList(id, items) {
    const node = element(id);
    if (!node) return;
    node.replaceChildren();
    if (!items.length) {
      const empty = document.createElement("li");
      empty.textContent = t("mailAssistEmptyList");
      node.appendChild(empty);
      return;
    }
    items.forEach(item => {
      const row = document.createElement("li");
      const creatorId = String(item.creator_id || "").trim();
      const label = item.creator_name || item.correspondent_email || t("unnamedCreator");
      let name;
      if (creatorId) {
        name = document.createElement("button");
        name.type = "button";
        name.className = "text-link mail-assist-creator-link";
        name.dataset.followupCreatorId = creatorId;
        name.textContent = label;
      } else {
        name = document.createElement("strong");
        name.textContent = label;
      }
      const meta = document.createElement("span");
      const days = Number.isInteger(item.days_waiting) ? t("mailAssistDaysWaiting", { days: item.days_waiting }) : "";
      meta.textContent = [item.correspondent_email, item.last_mail_at, days].filter(Boolean).join(" · ");
      row.append(name, meta);
      node.appendChild(row);
    });
  }

  async function loadChecklist() {
    try {
      const data = await global.KOLConnectAPI.get("/api/mail/assist/checklist", { signal: resources?.signal });
      renderChecklistList("mail-assist-needs-reply", data.needs_reply || []);
      renderChecklistList("mail-assist-long-waiting", data.long_waiting || []);
      renderChecklistList("mail-assist-can-advance", data.can_advance || []);
    } catch (error) {
      ["mail-assist-needs-reply", "mail-assist-long-waiting", "mail-assist-can-advance"].forEach(id => {
        const node = element(id);
        if (node) node.replaceChildren();
      });
    }
  }

  async function loadCampaignOptions() {
    const select = element("mail-assist-campaign");
    if (!select) return;
    const current = select.value;
    const data = await global.KOLConnectAPI.get("/api/mail/assist/campaigns", { signal: resources?.signal });
    select.replaceChildren(new Option(t("mailAssistChooseCampaign"), ""));
    (data.campaigns || []).forEach(item => select.add(new Option(item.name || item.campaign_id, item.campaign_id)));
    if (current) select.value = current;
  }

  function renderAssistDrafts(result) {
    const list = element("mail-assist-drafts-list");
    const status = element("mail-assist-drafts-status");
    if (status) {
      const count = (result.drafts || []).length;
      const skipped = (result.skipped || []).length;
      status.textContent = [t("mailAssistDraftsReady", { count }), skipped ? t("mailAssistDraftsSkipped", { count: skipped }) : ""]
        .filter(Boolean).join(" ");
    }
    if (!list) return;
    list.replaceChildren();
    (result.drafts || []).forEach(draft => {
      const row = document.createElement("div");
      row.className = "mail-assist-draft-item";
      const title = document.createElement("strong");
      title.textContent = `${draft.creator_name || draft.email} · ${draft.subject || ""}`;
      const open = document.createElement("button");
      open.type = "button";
      open.className = "soft-btn compact-btn";
      open.textContent = t("mailAssistOpenDraft");
      open.addEventListener("click", () => {
        global.KOLConnectMailWorkspace?.open({
          creatorId: draft.creator_id,
          creatorName: draft.creator_name,
          recipientEmail: draft.email,
          draftId: draft.draft_id,
          language: draft.language,
          draftType: "initial_outreach",
        });
      });
      row.append(title, open);
      list.appendChild(row);
    });
  }

  async function generateCampaignDrafts() {
    const campaignId = element("mail-assist-campaign")?.value.trim();
    if (!campaignId) throw new Error(t("mailAssistNoCampaign"));
    const data = await global.KOLConnectAPI.post(`/api/campaigns/${encodeURIComponent(campaignId)}/assist/initial-drafts`, { auto_send: false }, { signal: resources?.signal });
    renderAssistDrafts(data);
  }

  async function load() {
    const data = await global.KOLConnectAPI.get("/api/mail/follow-up", { signal: resources?.signal });
    const rawGroups = Array.isArray(data.groups) ? data.groups : [];
    groups = Array.isArray(data.creator_groups) && data.creator_groups.length
      ? data.creator_groups
      : rawGroups;
    render();
    await Promise.all([loadChecklist(), loadCampaignOptions().catch(() => {})]);
  }

  async function loadExportQueue() {
    const data = await global.KOLConnectAPI.get("/api/mail/follow-up/export-queue", { signal: resources?.signal });
    queuedGroups = Array.isArray(data.groups) ? data.groups : [];
    renderExportQueue();
  }

  function futureUtc(days) {
    const value = new Date();
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString();
  }

  function customSnooze() {
    const raw = global.prompt(t("mailFollowupPromptDate"), "");
    if (!raw || !raw.trim()) throw new Error(t("mailFollowupInvalidDate"));
    const value = new Date(raw);
    if (!Number.isFinite(value.getTime())) throw new Error(t("mailFollowupInvalidDateFormat"));
    return value.toISOString();
  }

  async function performAction(button) {
    if (actionPending) return;
    try {
      const action = String(button.dataset.followupAction || "");
      if (action === "compose") {
        global.KOLConnectMailWorkspace.open({
          creatorId: button.dataset.creatorId,
          creatorName: button.dataset.creatorName,
          recipientEmail: button.dataset.correspondentEmail,
          mailMessageId: button.dataset.mailMessageId,
          mailAccountId: button.dataset.mailAccountId,
          subject: button.dataset.mailSubject,
          draftType: button.dataset.draftType || "follow_up",
        });
        return;
      }
      const payload = {
        creator_id: button.dataset.creatorId,
        correspondent_email: button.dataset.correspondentEmail,
        action,
      };
      if (action.startsWith("snooze:")) {
        const choice = action.slice("snooze:".length);
        payload.action = "snooze";
        payload.until = choice === "custom" ? customSnooze() : futureUtc(Number(choice));
      }
      if (payload.action === "stop" && !global.confirm(t("mailFollowupStopConfirm"))) return;
      actionPending = true;
      render();
      await global.KOLConnectAPI.post("/api/mail/follow-up/actions", payload, { signal: resources?.signal });
      await load();
      if (!element("mail-followup-export-panel").hidden) await loadExportQueue();
      app().showSaved(t("mailFollowupUpdated"));
    } catch (error) {
      app().showError(error);
    } finally {
      actionPending = false;
      render();
    }
  }

  async function downloadExport(format) {
    try {
      const response = await global.fetch(`/api/mail/follow-up/export?format=${format}`, { cache: "no-store", signal: resources?.signal });
      if (!response.ok) throw new Error(t("mailFollowupExportFailed"));
      const filename = format === "xlsx" ? "KOLConnect_Mail_Follow_Up_Queue.xlsx" : "KOLConnect_Mail_Follow_Up_Queue.csv";
      if (format === "xlsx" && global.pywebview?.api?.save_xlsx) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        let binary = "";
        for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        const result = await global.pywebview.api.save_xlsx(filename, global.btoa(binary));
        if (result?.canceled) return;
        if (!result?.saved) throw new Error(result?.error || t("mailFollowupFileSaveFailed"));
        app().showSaved(t("mailFollowupExportSaved", { path: result.path }));
        return;
      }
      const objectUrl = global.URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      global.URL.revokeObjectURL(objectUrl);
      app().showSaved(t("mailFollowupExported"));
    } catch (error) {
      app().showError(error);
    }
  }

  const page = {
    async load() {
      resources?.cleanup();
      resources = global.KOLConnectPageResources.create();
      await load();
    },
    bind() {
      resources.listen(element("mail-followup-refresh"), "click", () => load().catch(app().showError));
      resources.listen(element("mail-assist-generate-drafts"), "click", () => generateCampaignDrafts().catch(app().showError));
      resources.listen(element("mail-assist-checklist"), "click", event => {
        const creatorLink = event.target.closest("[data-followup-creator-id]");
        const creatorId = creatorLink?.dataset.followupCreatorId || "";
        if (!creatorId) return;
        global.KOLConnectApp.navigate("creator-library-detail", { creatorId });
      });
      resources.listen(element("mail-followup-list"), "click", event => {
        const actionButton = event.target.closest("[data-followup-action]");
        if (actionButton?.dataset.followupAction === "history") {
          const creatorId = actionButton.dataset.creatorId || "";
          const group = groups.find(item => String(item.creator_id || "") === String(creatorId)) || { creator_id: creatorId };
          openCreatorHistory(group).catch(app().showError);
          return;
        }
        const creatorLink = event.target.closest("[data-followup-creator-id]");
        if (creatorLink?.dataset.followupCreatorId) {
          global.KOLConnectApp.navigate("creator-library-detail", { creatorId: creatorLink.dataset.followupCreatorId });
          return;
        }
        if (actionButton) performAction(actionButton);
      });
      resources.listen(element("mail-followup-history-close"), "click", () => {
        const panel = element("mail-followup-history-panel");
        if (panel) panel.hidden = true;
      });
      resources.listen(element("mail-followup-export-list"), "click", event => {
        const creatorLink = event.target.closest("[data-followup-creator-id]");
        if (creatorLink?.dataset.followupCreatorId) {
          global.KOLConnectApp.navigate("creator-library-detail", { creatorId: creatorLink.dataset.followupCreatorId });
          return;
        }
        const button = event.target.closest("[data-followup-action]");
        if (button) performAction(button);
      });
      resources.listen(element("mail-followup-show-export"), "click", async () => {
        await loadExportQueue();
        element("mail-followup-export-panel").hidden = false;
      });
      resources.listen(element("mail-followup-hide-export"), "click", () => { element("mail-followup-export-panel").hidden = true; });
      resources.listen(element("mail-followup-export-csv"), "click", () => downloadExport("csv"));
      resources.listen(element("mail-followup-export-xlsx"), "click", () => downloadExport("xlsx"));
      document.querySelectorAll("[data-followup-filter]").forEach(button => {
        resources.listen(button, "click", () => {
          filter = button.dataset.followupFilter || "actionable";
          currentPage = 1;
          render();
        });
      });
      resources.listen(element("mail-followup-previous"), "click", () => {
        currentPage = Math.max(1, currentPage - 1);
        render();
      });
      resources.listen(element("mail-followup-next"), "click", () => {
        currentPage += 1;
        render();
      });
    },
    unbind() {
      resources?.cleanup();
      resources = null;
      groups = [];
      queuedGroups = [];
      currentPage = 1;
    },
  };

  global.KOLConnectPages.registerPage("mail-follow-up", page);
})(window);
