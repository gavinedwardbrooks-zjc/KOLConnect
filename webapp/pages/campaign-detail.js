(function registerCampaignDetailPage(global) {
  "use strict";

  const STAGE_KEYS = Object.freeze({
    pending_contact: "campaignDetailStagePendingContact", contacted: "campaignDetailStageContacted",
    quoted: "campaignDetailStageQuoted", negotiating: "campaignDetailStageNegotiating",
    agreed: "campaignDetailStageAgreed", executing: "campaignDetailStageExecuting",
    completed: "campaignDetailStageCompleted", rejected: "campaignDetailStageRejected",
  });
  const STATUS_KEYS = Object.freeze({
    draft: "campaignStatusDraft", sourcing: "campaignStatusSourcing",
    running: "campaignStatusRunning", completed: "campaignStatusCompleted",
  });

  let resources = null;
  let campaignController = null;
  let relationsController = null;
  let creatorsController = null;
  let accountsController = null;
  let campaignId = "";
  let campaign = null;
  let relations = [];
  let missingPublishLinks = [];
  let missingPublishError = "";
  let publicationObservations = new Map();
  let editingPublicationMetric = null;
  let publicationCaptureRequests = new Map();
  let publicationAnalytics = new Map();
  let publicationCaptureCsrf = "";
  let publicationBatch = null;
  let publicationBatchPollTimer = null;
  let campaignPerformance = null;
  let selectedCpmWindow = "3d";
  let briefBlocks = [];
  let briefAttachments = [];
  let briefAiDraft = null;
  let briefAiCapability = null;
  let pendingSubmissionAttachments = [];
  let campaignPerformanceError = false;
  let selectedObservationWindow = null;
  let selectedPerformanceCreatorId = "";
  let fxEditCurrency = "";
  let campaignBrief = null;
  let contentSubmissions = [];
  let fxRates = new Map();
  const CURRENCY_KEYS = Object.freeze({
    USD: "campaignDetailCurrencyUsd", CNY: "campaignDetailCurrencyCny",
    BRL: "campaignDetailCurrencyBrl", EUR: "campaignDetailCurrencyEur",
    GBP: "campaignDetailCurrencyGbp", JPY: "campaignDetailCurrencyJpy",
    KRW: "campaignDetailCurrencyKrw", HKD: "campaignDetailCurrencyHkd",
    TWD: "campaignDetailCurrencyTwd", SGD: "campaignDetailCurrencySgd",
    AUD: "campaignDetailCurrencyAud", CAD: "campaignDetailCurrencyCad",
    MXN: "campaignDetailCurrencyMxn", SAR: "campaignDetailCurrencySar",
    AED: "campaignDetailCurrencyAed", INR: "campaignDetailCurrencyInr",
    IDR: "campaignDetailCurrencyIdr", THB: "campaignDetailCurrencyThb",
    VND: "campaignDetailCurrencyVnd", PHP: "campaignDetailCurrencyPhp",
    MYR: "campaignDetailCurrencyMyr", TRY: "campaignDetailCurrencyTry",
    ZAR: "campaignDetailCurrencyZar",
  });
  let publicationRefreshPending = false;
  let googleSheetsSyncPending = false;
  let creators = [];
  let creatorsLoaded = false;
  let editingRelationId = null;
  let saving = false;
  let deleting = false;
  let lifecycleId = 0;
  let activeDetailTab = "overview";
  let activePerformanceView = "overview";
  let creatorEditorOpen = false;
  const accountCache = new Map();

  function element(id) {
    return document.getElementById(id);
  }

  function setText(id, value) {
    const target = element(id);
    if (target) target.textContent = String(value ?? "");
  }

  function getApp() {
    if (!global.KOLConnectApp) throw new Error("KOLConnect application helpers are unavailable.");
    return global.KOLConnectApp;
  }

  function isArchived() {
    return Boolean(String(campaign?.archived_at || "").trim());
  }

  function valueOrDash(value) {
    if (value === "" || value == null) return "--";
    return String(value);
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

  function formatNumber(value) {
    if (value === "" || value == null) return "--";
    const number = Number(value);
    if (!Number.isFinite(number)) return String(value);
    const locale = global.KOLConnectI18n?.getLocale?.() === "en" ? "en-US" : "zh-CN";
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(number);
  }

  function formatCompactCount(value, empty) {
    const blank = empty === undefined ? "--" : empty;
    if (global.KOLConnectCompactNumber?.formatCompactCount) {
      return global.KOLConnectCompactNumber.formatCompactCount(value, blank);
    }
    return value == null || value === "" ? blank : formatNumber(value);
  }

  function formatExactCount(value, empty) {
    const blank = empty === undefined ? "--" : empty;
    if (global.KOLConnectCompactNumber?.formatExactCount) {
      return global.KOLConnectCompactNumber.formatExactCount(value, blank);
    }
    if (value == null || value === "") return blank;
    const number = Number(value);
    if (!Number.isFinite(number)) return String(value);
    const locale = global.KOLConnectI18n?.getLocale?.() === "en" ? "en-US" : "zh-CN";
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(number);
  }

  function t(key, params) {
    return global.KOLConnectApp?.t?.(key, params)
      || global.KOLConnectI18n?.t?.(key, params)
      || key;
  }

  function captureFailureReason(code) {
    const supported = new Set([
      "AUTH_REQUIRED", "PLATFORM_RESTRICTED", "VIDEO_IDENTITY_MISSING", "VIDEO_IDENTITY_MISMATCH",
      "SOURCE_UNAVAILABLE", "METRICS_NOT_FOUND", "EVIDENCE_NOT_FOUND", "CAPTURE_TIMEOUT",
      "COLLECTOR_NOT_STARTED", "COLLECTOR_UNAVAILABLE", "PLAYBACK_UNAVAILABLE",
      "CAPTURE_REQUEST_EXPIRED", "CAPTURE_CAPABILITY_INVALID", "CAPTURE_TARGET_MISMATCH",
      "CAPTURE_TARGET_STALE", "CAPTURE_CONTRACT_UNSUPPORTED", "CAPTURE_SUBMIT_FAILED",
      "PUBLICATION_URL_UNSUPPORTED", "PUBLICATION_ACCOUNT_REQUIRED", "PUBLICATION_ACCOUNT_MISMATCH",
      "PUBLICATION_PLATFORM_MISMATCH", "PUBLICATION_VIDEO_MISMATCH", "DUPLICATE_VIDEO_IN_BATCH",
      "CAPTURE_ITEM_INTERRUPTED", "BATCH_EXECUTOR_INTERRUPTED", "BATCH_BROWSER_LAUNCH_FAILED",
      "BATCH_CLAIM_EXPIRED", "BATCH_PAUSED",
    ]);
    return supported.has(String(code || "")) ? t(`campaignDetailCaptureReason_${code}`) : (code || "--");
  }

  function captureStatusLabel(value) {
    const normalized = String(value || "failed");
    return t(`campaignDetailCaptureStatus_${normalized}`);
  }

  function captureCompletenessLabel(value) {
    const normalized = String(value || "none");
    return t(`campaignDetailCaptureCompleteness_${normalized}`);
  }

  function stageLabel(value) { return t(STAGE_KEYS[value]) || value || "--"; }
  function statusLabel(value) { return t(STATUS_KEYS[value]) || value || "--"; }
  function normalizeCurrencyCode(value) {
    const code = String(value ?? "").trim().toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : "";
  }
  function currencyLabel(code) {
    const normalized = normalizeCurrencyCode(code);
    if (!normalized) return "";
    const key = CURRENCY_KEYS[normalized];
    const translated = key ? t(key) : "";
    return String(translated || normalized).trim() || normalized;
  }

  function formatMoney(value, currency) {
    const amount = formatNumber(value);
    if (amount === "--") return amount;
    const code = String(currency || "").trim().toUpperCase();
    if (!code || code === "USD") return code ? `${code} ${amount}` : amount;
    const rate = Number(fxRates.get(code));
    const numericValue = Number(value);
    if (!Number.isFinite(rate) || rate <= 0 || !Number.isFinite(numericValue)) return `${code} ${amount}`;
    return `${code} ${amount}\n≈ USD ${formatNumber(numericValue / rate)}`;
  }

  function safeHttpUrl(value) {
    try {
      const url = new URL(String(value || ""));
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch (_error) {
      return "";
    }
  }

  function createCell(value, className = "") {
    const cell = document.createElement("td");
    if (className) cell.className = className;
    cell.textContent = value;
    return cell;
  }

  function createBadge(label, status) {
    const badge = document.createElement("span");
    badge.className = "status-pill";
    badge.dataset.status = status;
    badge.textContent = label;
    return badge;
  }

  function setDetailState(state, message = "") {
    const loading = element("campaign-detail-loading");
    const error = element("campaign-detail-error");
    const content = element("campaign-detail-content");
    if (loading) loading.hidden = state !== "loading";
    if (error) error.hidden = state !== "error";
    if (content) content.hidden = state !== "loaded" && !(state === "error" && campaign);
    if (message && element("campaign-detail-error-message")) {
      element("campaign-detail-error-message").textContent = message;
    }
  }

  function setActiveDetailTab(tab) {
    activeDetailTab = ["overview", "creators", "brief", "performance"].includes(tab) ? tab : "overview";
    const panels = {
      overview: ["campaign-detail-panel-overview", "campaign-detail-panel-overview-risks"],
      creators: ["campaign-detail-panel-creators"],
      brief: ["campaign-detail-panel-brief", "campaign-detail-panel-brief-review"],
      performance: ["campaign-detail-panel-performance"],
    };
    Object.entries(panels).forEach(([name, ids]) => ids.forEach(id => {
      const panel = element(id);
      if (!panel) return;
      if (id === "campaign-detail-panel-overview-risks") {
        panel.hidden = name !== activeDetailTab || !shouldShowMissingPublishPanel();
        return;
      }
      panel.hidden = name !== activeDetailTab;
    }));
    Object.keys(panels).forEach(name => {
      const control = element(`campaign-detail-tab-${name}`);
      if (!control) return;
      const selected = name === activeDetailTab;
      control.classList?.toggle("is-active", selected);
      control.setAttribute?.("aria-selected", String(selected));
    });
  }

  function setActivePerformanceView(view) {
    activePerformanceView = view === "details" ? "details" : "overview";
    ["overview", "details"].forEach(name => {
      const selected = name === activePerformanceView;
      const panel = element(`campaign-performance-${name}`);
      const control = element(`campaign-performance-tab-${name}`);
      if (panel) panel.hidden = !selected;
      if (!control) return;
      control.classList?.toggle("is-active", selected);
      control.setAttribute?.("aria-selected", String(selected));
    });
  }

  function setCreatorEditorVisible(visible) {
    creatorEditorOpen = Boolean(visible);
    ["campaign-creator-list-header", "campaign-creator-list-content"].forEach(id => {
      const target = element(id);
      if (target) target.hidden = creatorEditorOpen;
    });
    const form = element("campaign-creator-form-card");
    if (form) form.hidden = !creatorEditorOpen;
  }

  function appendOverviewItem(label, value) {
    const item = document.createElement("div");
    item.className = "campaign-detail-overview-item";
    const labelElement = document.createElement("span");
    labelElement.textContent = label;
    const valueElement = document.createElement("strong");
    valueElement.textContent = valueOrDash(value);
    item.append(labelElement, valueElement);
    element("campaign-detail-overview").appendChild(item);
  }

  function renderOverview() {
    element("campaign-detail-title").textContent = campaign?.name || t("campaignDetailTitle");
    element("campaign-detail-subtitle").textContent = campaign?.product_name
      ? t("campaignDetailProductSubtitle", { product: campaign.product_name })
      : t("campaignDetailSubtitle");

    const overview = element("campaign-detail-overview");
    overview.replaceChildren();
    appendOverviewItem(t("campaignDetailProduct"), campaign?.product_name);
    appendOverviewItem(t("campaignDetailCountry"), campaign?.country);
    const platforms = Array.isArray(campaign?.platforms) ? campaign.platforms : [];
    appendOverviewItem(t("campaignDetailPlatform"), platforms.length ? platforms.join("、") : t("campaignAnyPlatform"));
    appendOverviewItem(t("campaignDetailStartDate"), campaign?.start_date);
    appendOverviewItem(t("campaignDetailEndDate"), campaign?.end_date);
    appendOverviewItem(t("campaignDetailBudget"), formatNumber(campaign?.budget));
    appendOverviewItem(t("campaignDetailOwner"), campaign?.owner);
    appendOverviewItem(t("campaignDetailCreatedAt"), formatBeijingDisplayTime(campaign?.created_at, campaign?.created_at || "—"));
    element("campaign-detail-goal").textContent = valueOrDash(campaign?.goal);

    const badges = element("campaign-detail-badges");
    badges.replaceChildren();
    const status = String(campaign?.status || "draft");
    badges.appendChild(createBadge(statusLabel(status), status));
    badges.appendChild(createBadge(isArchived() ? t("campaignArchived") : t("campaignActive"), isArchived() ? "archived" : "active"));

    element("campaign-detail-readonly").hidden = !isArchived();
    element("campaign-creator-add-open").disabled = isArchived();
  }

  function parsePublishLinks(value) {
    if (Array.isArray(value)) return value.map(item => String(item || "").trim()).filter(Boolean);
    const text = String(value || "").trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.map(item => String(item || "").trim()).filter(Boolean);
    } catch (_error) {
      // Legacy values may be newline- or comma-separated text.
    }
    return text.split(/\r?\n|,/).map(item => item.trim()).filter(Boolean);
  }

  function appendLinksCell(row, linksValue) {
    const cell = document.createElement("td");
    const links = parsePublishLinks(linksValue)
      .map(safeHttpUrl)
      .filter(Boolean);
    if (!links.length) {
      cell.textContent = "--";
    } else {
      const container = document.createElement("div");
      container.className = "campaign-publish-links";
      links.forEach((url, index) => {
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = links.length === 1 ? t("campaignDetailViewPublication") : t("campaignDetailPublicationNumber", { number: index + 1 });
        container.appendChild(link);
      });
      cell.appendChild(container);
    }
    row.appendChild(cell);
  }

  function numericMetric(value) {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  }

  function relationTrustedPerformance(relation) {
    let viewsSum = 0;
    let likesSum = 0;
    let commentsSum = 0;
    let hasViews = false;
    let engagementBlocked = false;
    relationPublications(relation).forEach(publication => {
      const observation = publicationObservations.get(String(publication.publication_id || "")) || {};
      const views = numericMetric(observation.views);
      const likes = numericMetric(observation.likes);
      const comments = numericMetric(observation.comments);
      if (views !== null) {
        hasViews = true;
        viewsSum += views;
        if (likes === null || comments === null) engagementBlocked = true;
        else {
          likesSum += likes;
          commentsSum += comments;
        }
      } else if (likes !== null || comments !== null) {
        engagementBlocked = true;
      }
    });
    return {
      views: hasViews ? viewsSum : null,
      engagementRate: hasViews && !engagementBlocked && viewsSum > 0
        ? Math.round((likesSum + commentsSum) / viewsSum * 10000) / 100
        : null,
    };
  }

  function renderRelations() {
    const body = element("campaign-creator-list-body");
    const empty = element("campaign-creator-empty");
    const table = element("campaign-creator-table-wrap");
    body.replaceChildren();
    element("campaign-creator-count").textContent = t("campaignDetailCreatorCount", { count: relations.length });
    empty.hidden = relations.length !== 0;
    table.hidden = relations.length === 0;

    relations.forEach(relation => {
      const row = document.createElement("tr");
      row.dataset.campaignCreatorId = String(relation.id || "");
      row.appendChild(createCell(valueOrDash(relation.creator_name), "campaign-creator-name-cell"));
      row.appendChild(createCell(valueOrDash(relation.agency_name)));

      const accountCell = document.createElement("td");
      const accountUrl = safeHttpUrl(relation.account_url);
      if (accountUrl) {
        const accountLink = document.createElement("a");
        accountLink.href = accountUrl;
        accountLink.target = "_blank";
        accountLink.rel = "noopener noreferrer";
        accountLink.textContent = t("campaignDetailViewAccount");
        accountCell.appendChild(accountLink);
      } else {
        accountCell.textContent = "--";
      }
      row.appendChild(accountCell);
      row.appendChild(createCell(valueOrDash(relation.account_platform)));

      const stageCell = document.createElement("td");
      const stage = String(relation.stage || "pending_contact");
      stageCell.appendChild(createBadge(stageLabel(stage), stage));
      row.appendChild(stageCell);
      row.appendChild(createCell(formatMoney(relation.creator_quote, relation.quote_currency)));
      row.appendChild(createCell(formatMoney(relation.cost, relation.cost_currency)));
      appendLinksCell(row, relation.publish_links);
      const performance = relationTrustedPerformance(relation);
      row.appendChild(createCell(formatCompactCount(performance.views, "—")));
      const engagementCell = document.createElement("td");
      engagementCell.textContent = performance.engagementRate == null ? "" : `${performance.engagementRate}%`;
      row.appendChild(engagementCell);

      const actionCell = document.createElement("td");
      const actionRow = document.createElement("div");
      actionRow.className = "campaign-creator-action-row";
      if (!isArchived()) {
        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.className = "mini-btn";
        editButton.dataset.campaignCreatorAction = "edit";
        editButton.dataset.campaignCreatorId = String(relation.id || "");
        editButton.textContent = t("campaignEdit");
        actionRow.appendChild(editButton);
      }
      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "mini-btn danger";
      removeButton.dataset.campaignCreatorAction = "remove";
      removeButton.dataset.campaignCreatorId = String(relation.id || "");
      removeButton.textContent = t("campaignDetailRemove");
      actionRow.appendChild(removeButton);
      actionCell.appendChild(actionRow);
      row.appendChild(actionCell);
      body.appendChild(row);
    });
    setCreatorEditorVisible(creatorEditorOpen);
  }

  function renderExecutionWorkspace() {
    const summary = element("campaign-execution-summary");
    const body = element("campaign-execution-body");
    if (!summary || !body) return;
    const today = new Date().toISOString().slice(0, 10);
    const terminal = new Set(["completed", "rejected", "cancelled"]);
    const cards = [
      [t("campaignDetailDueToday"), relations.filter(item => item.due_date === today).length],
      [t("campaignDetailDueSoon"), relations.filter(item => item.due_date && item.due_date >= today && item.due_date <= new Date(Date.now() + 172800000).toISOString().slice(0, 10) && !terminal.has(item.stage)).length],
      [t("campaignDetailOverdue"), relations.filter(item => item.due_date && item.due_date < today && !terminal.has(item.stage)).length],
      [t("campaignDetailWaitingCreator"), relations.filter(item => item.waiting_on === "creator").length],
      [t("campaignDetailWaitingInternal"), relations.filter(item => item.waiting_on === "internal").length],
      [t("campaignDetailNeedsDecision"), relations.filter(item => item.need_my_decision).length],
    ];
    summary.replaceChildren(...cards.map(([label, count]) => {
      const card = document.createElement("article");
      const small = document.createElement("small");
      const strong = document.createElement("strong");
      small.textContent = label;
      strong.textContent = String(count);
      card.append(small, strong);
      return card;
    }));
    body.replaceChildren();
    relations.forEach(item => {
      const row = document.createElement("tr");
      const overdue = item.due_date && item.due_date < today && !terminal.has(item.stage);
      const stalled = item.last_progress_at && !terminal.has(item.stage)
        && (Date.now() - new Date(item.last_progress_at).getTime()) >= 3 * 86400000;
      [
        item.creator_name || "--", stageLabel(item.stage), item.owner || "--",
        item.next_action || "--", t({ creator: "campaignDetailWaitingCreator", internal: "campaignDetailWaitingInternal", client: "campaignDetailWaitingClient", self: "campaignDetailWaitingSelf", none: "campaignDetailNone" }[item.waiting_on] || "campaignDetailNone"),
        item.due_date || "--", overdue ? t("campaignDetailOverdue") : stalled ? t("campaignDetailStalled") : item.need_my_decision ? t("campaignDetailNeedsDecision") : t("campaignDetailNormal"),
      ].forEach(value => row.appendChild(createCell(value)));
      body.appendChild(row);
    });
  }

  function legacyBriefTitles() {
    return {
      title: t("campaignDetailBriefTitle"),
      core_selling_points: t("campaignDetailCoreSellingPoints"),
      must_include: t("campaignDetailMustInclude"),
      must_avoid: t("campaignDetailMustAvoid"),
      brand_requirements: t("campaignDetailBrandRequirements"),
      content_requirements: t("campaignDetailContentRequirements"),
      publishing_requirements: t("campaignDetailPublishingRequirements"),
      reference_notes: t("campaignDetailReferenceNotes"),
      platform_guidance: t("campaignDetailPlatformGuidance"),
    };
  }

  function isHttpUrl(value) {
    try {
      const url = new URL(String(value || ""));
      return url.protocol === "http:" || url.protocol === "https:";
    } catch (_error) {
      return false;
    }
  }

  function blocksFromBrief(brief) {
    if (Array.isArray(brief?.blocks) && brief.blocks.length) {
      return brief.blocks.map((block, index) => ({
        block_id: block.block_id || "",
        title: block.title || "",
        body: block.body || block.content || "",
        position: block.position || index + 1,
        attachments: Array.isArray(block.attachments) ? block.attachments : [],
      }));
    }
    const blocks = [];
    Object.entries(legacyBriefTitles()).forEach(([field, title]) => {
      const value = String(brief?.[field] || "").trim();
      if (!value) return;
      if (field === "platform_guidance" && isHttpUrl(value)) return;
      blocks.push({ block_id: "", title, body: value, position: blocks.length + 1, attachments: [] });
    });
    return blocks;
  }

  function attachmentsFromBrief(brief) {
    if (Array.isArray(brief?.attachments) && brief.attachments.length) return brief.attachments.slice();
    const guidance = String(brief?.platform_guidance || "").trim();
    return isHttpUrl(guidance) ? [{ kind: "link", link_url: guidance }] : [];
  }

  function renderAttachmentList(container, items, onRemove) {
    if (!container) return;
    container.replaceChildren();
    (items || []).forEach((item, index) => {
      const row = document.createElement("div");
      row.className = "campaign-brief-attachment-item";
      if (item.kind === "image" && item.preview_url) {
        const image = document.createElement("img");
        image.src = item.preview_url;
        image.alt = item.filename || "";
        image.className = item.attachment_id ? "campaign-brief-attachment-open" : "";
        if (item.attachment_id) {
          image.addEventListener("click", () => openCampaignAttachment(item).catch(handleError));
        }
        row.appendChild(image);
      }
      const meta = document.createElement("div");
      meta.className = "campaign-brief-attachment-row";
      if (item.kind === "link" && item.link_url) {
        const link = document.createElement("a");
        link.href = item.link_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = item.link_url;
        meta.appendChild(link);
      } else if (item.attachment_id) {
        const open = document.createElement("button");
        open.type = "button";
        open.className = "campaign-brief-attachment-open";
        open.textContent = item.filename || t("campaignDetailOpenAttachment");
        open.title = t("campaignDetailOpenAttachment");
        open.addEventListener("click", () => openCampaignAttachment(item).catch(handleError));
        meta.appendChild(open);
      } else {
        const label = document.createElement("span");
        label.textContent = item.filename || item.link_url || t("campaignDetailUploadFile");
        meta.appendChild(label);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "soft-btn compact-btn";
      remove.textContent = t("campaignDetailRemoveAttachment");
      remove.addEventListener("click", () => onRemove(index));
      meta.appendChild(remove);
      row.appendChild(meta);
      container.appendChild(row);
    });
  }

  function renderBrief() {
    const brief = campaignBrief || {};
    briefBlocks = blocksFromBrief(brief);
    briefAttachments = attachmentsFromBrief(brief);
    renderBriefEditor();
  }

  function renderBriefEditor() {
    renderAttachmentList(element("campaign-brief-attachment-list"), briefAttachments, index => {
      briefAttachments.splice(index, 1);
      renderBriefEditor();
    });
    const container = element("campaign-brief-blocks");
    if (!container) return;
    container.replaceChildren();
    briefBlocks.forEach((block, index) => {
      const card = document.createElement("article");
      card.className = "campaign-brief-block";
      const title = document.createElement("input");
      title.type = "text";
      title.value = block.title || "";
      title.placeholder = t("campaignDetailBriefBlockTitle");
      title.addEventListener("input", () => { briefBlocks[index].title = title.value; });
      const body = document.createElement("textarea");
      body.rows = 3;
      body.value = block.body || "";
      body.placeholder = t("campaignDetailBriefBlockBody");
      body.addEventListener("input", () => { briefBlocks[index].body = body.value; });
      const tools = document.createElement("div");
      tools.className = "action-row";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "soft-btn compact-btn";
      remove.textContent = t("campaignDetailRemoveBlock");
      remove.addEventListener("click", () => {
        briefBlocks.splice(index, 1);
        renderBriefEditor();
      });
      tools.append(remove);
      card.append(title, body, tools);
      container.appendChild(card);
    });
    renderBriefDraft();
  }

  function renderBriefDraft() {
    const box = element("campaign-brief-ai-draft");
    if (!box) return;
    if (!briefAiDraft?.length) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    box.hidden = false;
    box.replaceChildren();
    const intro = document.createElement("p");
    intro.textContent = t("campaignDetailBriefAiDraftReady");
    box.appendChild(intro);
    briefAiDraft.forEach(block => {
      const preview = document.createElement("article");
      const title = document.createElement("strong");
      title.textContent = block.title || "";
      const body = document.createElement("p");
      body.textContent = block.body || "";
      preview.append(title, body);
      box.appendChild(preview);
    });
    const append = document.createElement("button");
    append.type = "button";
    append.className = "primary-btn compact-btn";
    append.textContent = t("campaignDetailBriefAiAppendDraft");
    append.addEventListener("click", () => {
      briefAiDraft.forEach(block => briefBlocks.push({ ...block, block_id: "", attachments: [] }));
      briefAiDraft = null;
      setBriefAiStatus(t("campaignDetailBriefAiDraftReady"), false);
      renderBriefEditor();
    });
    const discard = document.createElement("button");
    discard.type = "button";
    discard.className = "soft-btn compact-btn";
    discard.textContent = t("campaignDetailBriefAiDiscardDraft");
    discard.addEventListener("click", () => {
      briefAiDraft = null;
      renderBriefEditor();
    });
    box.append(append, discard);
  }

  function setBriefAiStatus(message, isError = false) {
    const status = element("campaign-brief-ai-status");
    if (!status) return;
    status.hidden = !message;
    status.textContent = message || "";
    status.className = `hint${isError ? " is-error" : ""}`;
  }


  function reviewStatusLabel(status) {
    const labels = {
      pending: t("campaignDetailPendingHumanReview"),
      approved: t("campaignDetailReviewApproved"),
      changes_requested: t("campaignDetailReviewChangesRequested"),
      rejected: t("campaignDetailReviewRejected"),
    };
    return labels[status] || status || t("campaignDetailPendingHumanReview");
  }

  function contentTypeLabel(type) {
    const labels = {
      script: t("campaignDetailContentScript"),
      copy: t("campaignDetailContentCopy"),
      video_draft: t("campaignDetailContentVideoDraft"),
      other: t("campaignDetailContentOther"),
    };
    return labels[type] || type || t("campaignDetailContentOther");
  }

  function submissionCreatorName(item) {
    const relation = relations.find(entry => String(entry.id || "") === String(item?.campaign_creator_id || ""));
    return relation?.creator_name || t("unnamedCreator");
  }

  function isRejectedVideoFile(file) {
    const type = String(file?.type || "").toLowerCase();
    const name = String(file?.name || "").toLowerCase();
    if (type.startsWith("video/")) return true;
    return /\.(mp4|mov|m4v|avi|mkv|webm|wmv|flv|mpeg|mpg|3gp)$/.test(name);
  }

  function renderPendingSubmissionAttachments() {
    const list = element("content-submission-pending-list");
    const wrap = element("content-submission-pending");
    renderAttachmentList(list, pendingSubmissionAttachments, index => {
      pendingSubmissionAttachments.splice(index, 1);
      renderPendingSubmissionAttachments();
    });
    if (wrap) wrap.hidden = pendingSubmissionAttachments.length === 0;
  }

  async function addPendingSubmissionFiles(fileList) {
    const files = Array.from(fileList || []);
    for (const file of files) {
      if (isRejectedVideoFile(file)) {
        getApp().showError(new Error(t("campaignDetailVideoFileNotAllowed")));
        continue;
      }
      if (Number(file.size || 0) > 8 * 1024 * 1024) {
        getApp().showError(new Error(t("campaignDetailAttachmentTooLarge")));
        continue;
      }
      await readFilesIntoAttachments([file], pendingSubmissionAttachments);
    }
    renderPendingSubmissionAttachments();
  }

  function addPendingSubmissionLink() {
    const input = element("content-submission-link");
    if (!isHttpUrl(input?.value)) {
      getApp().showError(new Error(t("campaignDetailInvalidLink")));
      return;
    }
    pendingSubmissionAttachments.push({ kind: "link", link_url: input.value.trim() });
    input.value = "";
    renderPendingSubmissionAttachments();
  }

  function publishPlatformLabel(value) {
    const key = {
      tiktok: "campaignDetailPlatformTikTok",
      instagram: "campaignDetailPlatformInstagram",
      youtube: "campaignDetailPlatformYouTube",
    }[String(value || "").trim().toLowerCase()];
    return key ? t(key) : "";
  }

  function fillCreatorFilterSelect(select, includeBlankLabelKey) {
    if (!select) return;
    const current = select.value;
    select.replaceChildren();
    appendOption(select, "", t(includeBlankLabelKey));
    const seen = new Set();
    relations.forEach(relation => {
      const id = String(relation.id || "");
      if (!id || seen.has(id)) return;
      seen.add(id);
      appendOption(select, id, relation.creator_name || t("unnamedCreator"));
    });
    if (current && Array.from(select.options || select.children || []).some(option => option.value === current)) select.value = current;
  }

  function visibleContentSubmissions() {
    const creatorId = element("content-submission-filter-creator")?.value || "";
    const platform = element("content-submission-filter-platform")?.value || "";
    return contentSubmissions.filter(item => {
      if (creatorId && String(item.campaign_creator_id || "") !== creatorId) return false;
      const itemPlatform = String(item.publish_platform || "").trim().toLowerCase();
      if (platform === "unset") return !itemPlatform;
      if (platform) return itemPlatform === platform;
      return true;
    });
  }

  function renderSubmissions() {
    const select = element("content-submission-relation");
    const list = element("content-submission-list");
    if (select) {
      const current = select.value;
      select.replaceChildren();
      relations.forEach(relation => appendOption(select, relation.id, relation.creator_name || relation.id));
      if (current && Array.from(select.options || select.children || []).some(option => option.value === current)) select.value = current;
    }
    fillCreatorFilterSelect(element("content-submission-filter-creator"), "campaignDetailFilterAllCreators");
    if (!list) return;
    list.replaceChildren();
    visibleContentSubmissions().forEach(item => {
      const card = document.createElement("article");
      card.className = "campaign-publication-performance-card";
      const title = document.createElement("strong");
      const platform = publishPlatformLabel(item.publish_platform);
      title.textContent = platform
        ? `${submissionCreatorName(item)} · ${contentTypeLabel(item.content_type)} · ${reviewStatusLabel(item.review_status)} · ${platform}`
        : `${submissionCreatorName(item)} · ${contentTypeLabel(item.content_type)} · ${reviewStatusLabel(item.review_status)}`;
      const reference = document.createElement("div");
      const refText = String(item.content_reference || "").trim();
      const attachments = item.attachments || [];
      if (isHttpUrl(refText)) {
        const link = document.createElement("a");
        link.href = refText;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = refText;
        reference.appendChild(link);
      } else if (refText) {
        reference.textContent = refText;
      } else if (!attachments.length) {
        reference.textContent = t("campaignDetailMissingContentReference");
      }
      attachments.forEach(attachment => {
        const line = document.createElement("div");
        if (attachment.kind === "link" && attachment.link_url) {
          const link = document.createElement("a");
          link.href = attachment.link_url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = attachment.link_url;
          line.appendChild(link);
        } else if (attachment.attachment_id) {
          const open = document.createElement("button");
          open.type = "button";
          open.className = "campaign-brief-attachment-open";
          open.textContent = attachment.filename || t("campaignDetailOpenAttachment");
          open.title = t("campaignDetailOpenAttachment");
          open.addEventListener("click", () => openCampaignAttachment(attachment).catch(handleError));
          line.appendChild(open);
        } else {
          line.textContent = attachment.filename || attachment.link_url || "";
        }
        if (line.textContent) reference.appendChild(line);
      });
      const note = document.createElement("small");
      note.textContent = item.review_note || t("campaignDetailAiReviewUnavailable");
      const actions = document.createElement("div");
      ["approved", "changes_requested", "rejected"].forEach(status => {
        const button = document.createElement("button");
        button.className = "soft-btn compact-btn";
        button.type = "button";
        button.dataset.submissionReview = item.submission_id;
        button.dataset.reviewStatus = status;
        button.textContent = t({ approved: "campaignDetailReviewApproved", changes_requested: "campaignDetailReviewChangesRequested", rejected: "campaignDetailReviewRejected" }[status]);
        actions.appendChild(button);
      });
      card.append(title, reference, note, actions);
      list.appendChild(card);
    });
  }

  async function reloadBriefAndSubmissions() {
    if (!resources || !campaignId) return;
    const briefData = await global.KOLConnectAPI.get(`/api/campaigns/${encodeURIComponent(campaignId)}/brief`, { signal: resources.signal });
    campaignBrief = briefData.brief || null;
    const batches = await Promise.all(relations.map(relation => global.KOLConnectAPI.get(`/api/campaign-creators/${encodeURIComponent(relation.id)}/submissions`, { signal: resources.signal }).catch(() => ({ submissions: [] }))));
    contentSubmissions = batches.flatMap((data, index) => {
      const relationId = relations[index]?.id;
      return (Array.isArray(data.submissions) ? data.submissions : []).map(item => ({
        ...item,
        campaign_creator_id: item.campaign_creator_id || relationId,
      }));
    });
    renderBrief();
    renderSubmissions();
    loadBriefAiCapability().catch(() => applyBriefAiCapability(briefAiCapability));
  }

  async function readFilesIntoAttachments(fileList, bucket) {
    const files = Array.from(fileList || []);
    for (const file of files) {
      const content_base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || "");
          resolve(result.includes(",") ? result.split(",")[1] : result);
        };
        reader.onerror = () => reject(reader.error || new Error("read failed"));
        reader.readAsDataURL(file);
      });
      const kind = String(file.type || "").startsWith("image/") ? "image" : "file";
      bucket.push({
        kind,
        filename: file.name,
        mime_type: file.type || "application/octet-stream",
        content_base64,
        preview_url: kind === "image" ? URL.createObjectURL(file) : "",
      });
    }
  }

  async function saveBrief() {
    const payload = {
      blocks: briefBlocks.map((block, index) => ({
        block_id: block.block_id || undefined,
        title: String(block.title || "").trim(),
        body: String(block.body || "").trim(),
        position: index + 1,
        attachments: (block.attachments || []).map(item => ({ ...item })),
      })),
      attachments: briefAttachments.map(item => ({ ...item })),
    };
    const data = await global.KOLConnectAPI.request("PUT", `/api/campaigns/${encodeURIComponent(campaignId)}/brief`, { payload, signal: resources.signal });
    campaignBrief = data.brief || null;
    renderBrief();
    getApp().showSaved(t("campaignDetailBriefSaved"));
  }

  function briefAiErrorMessage(error) {
    const code = String(error?.responseData?.error?.code || error?.responseData?.error || "");
    if (code === "BRIEF_SOURCE_MISSING") return t("campaignDetailBriefSourceMissing");
    if (code === "AI_PROVIDER_DISABLED") return t("creatorAiProviderDisabled");
    if (code === "AI_PROVIDER_UNAVAILABLE") return t("creatorAiDecisionPrompt");
    if (code === "AI_PROVIDER_AUTHENTICATION_FAILED") return t("creatorAiProviderAuthFailed");
    if (code === "AI_PROVIDER_RATE_LIMITED") return t("creatorAiProviderRateLimited");
    if (code === "AI_PROVIDER_TIMEOUT") return t("creatorAiProviderTimeout");
    if (code === "AI_PROVIDER_CONNECTION_FAILED") return t("creatorAiProviderConnectionFailed");
    if (code === "AI_PROVIDER_INVALID_OUTPUT") return t("creatorAiProviderInvalidOutput");
    return t("campaignDetailBriefAiFailed");
  }

  function applyBriefAiCapability(capability) {
    briefAiCapability = capability && typeof capability === "object" ? capability : null;
    if (!briefAiCapability) {
      setBriefAiStatus(t("creatorAiProviderUnavailable"), true);
      return;
    }
    if (briefAiCapability.error_code) setBriefAiStatus(t("creatorAiProviderUnavailable"), true);
    else if (!briefAiCapability.key_configured) setBriefAiStatus(t("creatorAiDecisionPrompt"), true);
    else if (!briefAiCapability.enabled) setBriefAiStatus(t("creatorAiProviderDisabled"), true);
    else setBriefAiStatus(t("campaignDetailBriefAiReady"), false);
  }

  async function loadBriefAiCapability() {
    if (!campaignId || !resources) return;
    setBriefAiStatus(t("campaignDetailBriefAiChecking"), false);
    try {
      const data = await global.KOLConnectAPI.get(`/api/campaigns/${encodeURIComponent(campaignId)}/brief/ai`, { signal: resources.signal });
      applyBriefAiCapability(data?.capability);
    } catch (error) {
      if (error?.name === "AbortError") {
        if ((element("campaign-brief-ai-status")?.textContent || "") === t("campaignDetailBriefAiChecking")) {
          setBriefAiStatus(t("campaignDetailBriefAiAborted"), true);
        }
        return;
      }
      applyBriefAiCapability(null);
    }
    const current = element("campaign-brief-ai-status")?.textContent || "";
    if (current === t("campaignDetailBriefAiChecking")) applyBriefAiCapability(briefAiCapability);
  }

  async function extractBriefWithAi() {
    if (!campaignId) return;
    if (!(briefAttachments.length || briefBlocks.some(block => (block.attachments || []).length))) {
      setBriefAiStatus(t("campaignDetailBriefSourceMissing"), true);
      return;
    }
    if (!(briefAiCapability?.enabled && briefAiCapability?.key_configured)) {
      applyBriefAiCapability(briefAiCapability);
      if (!briefAiCapability) await loadBriefAiCapability();
      if (!(briefAiCapability?.enabled && briefAiCapability?.key_configured)) return;
    }
    setBriefAiStatus(t("campaignDetailBriefAiGenerating"), false);
    try {
      const data = await global.KOLConnectAPI.post(`/api/campaigns/${encodeURIComponent(campaignId)}/brief/ai`, {}, { signal: resources.signal });
      briefAiDraft = Array.isArray(data?.draft?.blocks) ? data.draft.blocks : [];
      if (!briefAiDraft.length) {
        setBriefAiStatus(t("campaignDetailBriefAiFailed"), true);
        return;
      }
      setBriefAiStatus(t("campaignDetailBriefAiDraftReady"), false);
      renderBriefDraft();
    } catch (error) {
      if (error?.name === "AbortError") {
        setBriefAiStatus(t("campaignDetailBriefAiAborted"), true);
        return;
      }
      setBriefAiStatus(briefAiErrorMessage(error), true);
    }
  }

  async function createSubmission() {
    const relationId = element("content-submission-relation")?.value;
    if (!relationId) return;
    await addPendingSubmissionFiles(element("content-submission-file")?.files);
    const attachments = pendingSubmissionAttachments.map(item => ({ ...item }));
    const reference = element("content-submission-reference")?.value.trim() || "";
    if (isHttpUrl(reference) && !attachments.some(item => item.kind === "link" && item.link_url === reference)) {
      attachments.push({ kind: "link", link_url: reference });
    }
    await global.KOLConnectAPI.post(`/api/campaign-creators/${encodeURIComponent(relationId)}/submissions`, {
      content_type: element("content-submission-type")?.value,
      content_reference: reference,
      publish_platform: element("content-submission-platform")?.value || "",
      attachments,
      source: "manual",
    }, { signal: resources.signal });
    pendingSubmissionAttachments = [];
    if (element("content-submission-reference")) element("content-submission-reference").value = "";
    if (element("content-submission-file")) element("content-submission-file").value = "";
    if (element("content-submission-link")) element("content-submission-link").value = "";
    if (element("content-submission-platform")) element("content-submission-platform").value = "";
    renderPendingSubmissionAttachments();
    await reloadBriefAndSubmissions();
  }

  async function reviewSubmission(event) {
    const button = event.target?.closest?.("[data-submission-review]");
    if (!button) return;
    await global.KOLConnectAPI.patch(`/api/content-submissions/${encodeURIComponent(button.dataset.submissionReview)}/review`, {
      review_status: button.dataset.reviewStatus,
      review_note: "",
    }, { signal: resources.signal });
    await reloadBriefAndSubmissions();
  }

  function shouldShowMissingPublishPanel() {
    return Boolean(missingPublishError) || missingPublishLinks.length > 0;
  }

  function isMissingPublishOverdue(record) {
    const flag = String(record?.overdue || "").trim().toLowerCase();
    if (flag === "true") return true;
    if (flag === "false") return false;
    return String(record?.risk_level || "").toLowerCase() === "high";
  }

  function renderMissingPublishLinks() {
    const body = element("campaign-missing-publish-body");
    const empty = element("campaign-missing-publish-empty");
    const table = element("campaign-missing-publish-table-wrap");
    const count = element("campaign-missing-publish-count");
    const panel = element("campaign-detail-panel-overview-risks");
    if (!body || !empty || !table || !count) return;
    body.replaceChildren();
    const visible = shouldShowMissingPublishPanel();
    if (panel && activeDetailTab === "overview") panel.hidden = !visible;
    else if (panel && activeDetailTab !== "overview") panel.hidden = true;
    count.textContent = missingPublishError ? "--" : t("campaignDetailRecordCount", { count: missingPublishLinks.length });
    empty.textContent = missingPublishError ? t("campaignDetailMissingPublishUnavailable") : "";
    empty.hidden = !missingPublishError;
    table.hidden = missingPublishLinks.length === 0;
    missingPublishLinks.forEach(record => {
      const row = document.createElement("tr");
      row.appendChild(createCell(valueOrDash(record.campaign_name || record.campaign_id)));
      row.appendChild(createCell(valueOrDash(record.creator_name || record.creator_id)));
      row.appendChild(createCell(stageLabel(record.stage)));
      row.appendChild(createCell(valueOrDash(record.publish_date)));
      row.appendChild(createCell(valueOrDash(record.publish_links)));
      row.appendChild(createCell(
        isMissingPublishOverdue(record)
          ? t("campaignDetailMissingPublishOverdue")
          : t("campaignDetailMissingPublishPending")
      ));
      body.appendChild(row);
    });
  }

  function metricText(value, metric) {
    if (value === null || value === undefined || value === "") return "—";
    if (metric === "views") return formatCompactCount(value, "—");
    if (metric === "likes" || metric === "comments" || metric === "shares") return formatExactCount(value, "—");
    return formatNumber(value);
  }

  function startEditPublicationMetric(publicationId, campaignCreatorId, metric, currentValue) {
    editingPublicationMetric = {
      publicationId: String(publicationId || ""),
      campaignCreatorId: String(campaignCreatorId || ""),
      metric: metric === "shares" ? "shares" : "views",
      draft: currentValue == null || currentValue === "" ? "" : String(currentValue),
    };
    renderPublicationPerformance();
    const input = element(`campaign-publication-${editingPublicationMetric.metric}-input`);
    if (input) {
      input.focus();
      input.select();
    }
  }

  async function saveManualPublicationMetric() {
    if (!editingPublicationMetric || !resources) return;
    const publicationId = editingPublicationMetric.publicationId;
    const campaignCreatorId = editingPublicationMetric.campaignCreatorId;
    const metric = editingPublicationMetric.metric === "shares" ? "shares" : "views";
    const raw = String(editingPublicationMetric.draft ?? "");
    try {
      const result = await global.KOLConnectAPI.post(
        `/api/campaign-creators/${encodeURIComponent(campaignCreatorId)}/publications/${encodeURIComponent(publicationId)}/performance/${metric}`,
        { [metric]: raw },
        { signal: resources.signal },
      );
      if (result?.observation) {
        const current = publicationObservations.get(publicationId) || {};
        publicationObservations.set(publicationId, {
          ...current,
          [metric]: result.observation[metric],
          engagement_rate: result.observation.engagement_rate,
        });
      }
      editingPublicationMetric = null;
      await reloadCampaignPerformanceAnalytics();
      setPublicationStatus(t(metric === "shares" ? "campaignDetailSharesSaved" : "campaignDetailViewsSaved"));
    } catch (error) {
      if (error?.name !== "AbortError") {
        setPublicationStatus(error.message || t(metric === "shares" ? "campaignDetailInvalidShares" : "campaignDetailInvalidViews"), true);
      }
    } finally {
      renderPublicationPerformance();
      renderRelations();
    }
  }

  function renderEditableMetric(valueNode, context) {
    const publicationId = String(context.publicationId || "");
    const metric = context.metric === "shares" ? "shares" : "views";
    if (editingPublicationMetric?.publicationId === publicationId && editingPublicationMetric?.metric === metric) {
      valueNode.className = "campaign-publication-views-edit";
      const input = document.createElement("input");
      input.type = "text";
      input.id = `campaign-publication-${metric}-input`;
      input.value = editingPublicationMetric.draft || "";
      input.setAttribute("aria-label", t(metric === "shares" ? "campaignDetailShares" : "campaignDetailViews"));
      input.addEventListener("input", () => {
        if (editingPublicationMetric?.publicationId === publicationId && editingPublicationMetric?.metric === metric) {
          editingPublicationMetric.draft = input.value;
        }
      });
      input.addEventListener("keydown", event => {
        if (event.key === "Enter") {
          event.preventDefault();
          saveManualPublicationMetric().catch(handleError);
        }
        if (event.key === "Escape") {
          event.preventDefault();
          editingPublicationMetric = null;
          renderPublicationPerformance();
        }
      });
      const save = document.createElement("button");
      save.type = "button";
      save.className = "primary-btn compact-btn";
      save.textContent = t(metric === "shares" ? "campaignDetailSaveShares" : "campaignDetailSaveViews");
      save.addEventListener("click", () => saveManualPublicationMetric().catch(handleError));
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "soft-btn compact-btn";
      cancel.textContent = t("commonCancel");
      cancel.addEventListener("click", () => {
        editingPublicationMetric = null;
        renderPublicationPerformance();
      });
      valueNode.append(input, save, cancel);
      return;
    }
    valueNode.className = "campaign-publication-views-value";
    valueNode.tabIndex = 0;
    valueNode.setAttribute("role", "button");
    valueNode.title = t(metric === "shares" ? "campaignDetailEditSharesHint" : "campaignDetailEditViewsHint");
    valueNode.textContent = metricText(context.value, metric);
    const begin = () => startEditPublicationMetric(publicationId, context.campaignCreatorId, metric, context.value);
    valueNode.addEventListener("click", begin);
    valueNode.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        begin();
      }
    });
  }

  async function openCampaignAttachment(item) {
    const attachmentId = String(item?.attachment_id || "").trim();
    if (!attachmentId) return;
    try {
      await global.KOLConnectAPI.post(
        `/api/campaign-assets/${encodeURIComponent(attachmentId)}/open`,
        {},
        { signal: resources?.signal },
      );
    } catch (error) {
      if (error?.name !== "AbortError") {
        throw new Error(error.message || t("campaignDetailOpenAttachmentFailed"));
      }
    }
  }

  function coverageText(coverage) {
    if (campaignPerformanceError || !coverage) return t("campaignDetailCoverageUnavailable");
    const total = Number(coverage.total_publications || 0);
    if (!total) return t("campaignDetailNoStatisticalPublications");
    const valid = Number(coverage.valid_count || 0);
    const base = t("campaignDetailCoverage", { valid, total });
    return valid < total ? `${base} · ${t("campaignDetailPartialData")}` : base;
  }

  function currencyGroupsText(groups) {
    const entries = Object.entries(groups || {});
    return entries.length
      ? entries.map(([currency, amount]) => `${currency} ${formatNumber(amount)}`).join(" · ")
      : "—";
  }

  function appendPerformanceHighlight(label, value, detail = "", url = "") {
    const container = element("campaign-performance-highlights");
    if (!container) return;
    const item = document.createElement("article");
    const title = document.createElement("small");
    const primary = document.createElement("strong");
    const context = document.createElement("span");
    title.textContent = label;
    primary.textContent = value || "—";
    context.textContent = detail;
    item.append(title, primary, context);
    if (url) {
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = t("campaignDetailViewVideo");
      item.appendChild(link);
    }
    container.appendChild(item);
  }

  function formatCampaignCpmSummary(windows) {
    const order = ["12h", "24h", "3d"];
    const labels = { "12h": t("cpmWindow12h"), "24h": t("cpmWindow24h"), "3d": t("cpmWindow3d") };
    if (!windows) return t("cpmUnavailable");
    return order.map(id => {
      const row = windows[id] || {};
      const byCurrency = row.by_currency || {};
      const currencies = Object.keys(byCurrency);
      if (!currencies.length) return `${labels[id] || id}：—`;
      if (currencies.length > 1 && row.cpm == null) {
        const parts = currencies.map(currency => {
          const item = byCurrency[currency] || {};
          return item.cpm == null ? `${currency} —` : `${currency} ${formatNumber(item.cpm)}`;
        });
        const reason = row.reason === "MIXED_CURRENCY" ? t("cpmMixedCurrency") : "";
        return `${labels[id] || id}：${parts.join(" · ")}${reason ? `（${reason}）` : ""}`;
      }
      const only = byCurrency[currencies[0]] || {};
      if (only.cpm == null) return `${labels[id] || id}：—${row.reason || only.reason ? `（${t("cpmUnavailableReason")}）` : ""}`;
      return `${labels[id] || id}：${currencies[0]} ${formatNumber(only.cpm)}`;
    }).join("  ·  ");
  }

  function cycleCampaignCpmWindow() {
    const order = ["12h", "24h", "3d"];
    const current = order.includes(selectedCpmWindow) ? selectedCpmWindow : "3d";
    selectedCpmWindow = order[(order.indexOf(current) + 1) % order.length];
    renderCampaignCpmCell(campaignPerformance?.cpm_windows);
  }

  function renderCampaignCpmCell(windows) {
    const label = element("campaign-performance-cpm-label");
    const value = element("campaign-performance-cpm");
    const windowId = ["12h", "24h", "3d"].includes(selectedCpmWindow) ? selectedCpmWindow : "3d";
    const labels = { "12h": t("cpmWindow12h"), "24h": t("cpmWindow24h"), "3d": t("cpmWindow3d") };
    if (label) label.textContent = labels[windowId] || windowId;
    if (!value) return;
    const row = windows?.[windowId] || {};
    const byCurrency = row.by_currency || {};
    const currencies = Object.keys(byCurrency);
    if (!windows || !currencies.length) {
      value.textContent = "—";
      return;
    }
    if (currencies.length > 1 && row.cpm == null) {
      const parts = currencies.map(currency => {
        const item = byCurrency[currency] || {};
        return item.cpm == null ? `${currency} —` : `${currency} ${formatNumber(item.cpm)}`;
      });
      value.textContent = parts.join(" · ");
      return;
    }
    const only = byCurrency[currencies[0]] || {};
    value.textContent = only.cpm == null ? "—" : `${currencies[0]} ${formatNumber(only.cpm)}`;
  }


  function observationWindowLabel(windowDef, count) {
    const rawLabel = t(windowDef.labelKey, { count });
    const usable = typeof rawLabel === "string" && rawLabel && rawLabel !== windowDef.labelKey && !String(rawLabel).includes("{count}");
    return usable ? rawLabel : `${windowDef.fallback || ""}（${count}）`;
  }

  function renderPublicationObservationRows(body, series) {
    const history = global.KOLConnectObservationHistory;
    const windows = history?.WINDOWS || [];
    const now = Date.now();
    const counts = history?.countObservationsByWindow?.(series, now) || {};
    const recentWindow = history?.RECENT_WINDOW || { id: "recent", labelKey: "observationWindowRecent", fallback: "Recent records" };
    const autoDefault = history?.defaultObservationWindow?.(series, now) || recentWindow.id;
    const selected = selectedObservationWindow || autoDefault;
    const switcherWindows = [...windows, recentWindow];
    if (switcherWindows.length) {
      const switcherRow = document.createElement("tr");
      const switcherCell = document.createElement("td");
      switcherCell.colSpan = 5;
      switcherCell.className = "campaign-observation-window-switcher";
      switcherWindows.forEach(windowDef => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = selected === windowDef.id ? "soft-btn compact-btn is-selected" : "soft-btn compact-btn";
        const count = windowDef.id === recentWindow.id
          ? (counts[recentWindow.id] ?? (Array.isArray(series) ? series.length : 0))
          : (counts[windowDef.id] || 0);
        button.textContent = observationWindowLabel(windowDef, count);
        button.addEventListener("click", () => {
          selectedObservationWindow = windowDef.id;
          renderCampaignPerformanceAnalytics();
        });
        switcherCell.appendChild(button);
      });
      switcherRow.appendChild(switcherCell);
      body.appendChild(switcherRow);
    }
    const bucket = history?.observationsInWindow?.(series, selected, now) || {
      items: series,
      expanded: (series || []).slice(0, 3),
      collapsed: (series || []).slice(3),
    };
    const appendPoint = (point, hidden = false) => {
      const row = document.createElement("tr");
      if (hidden) {
        row.hidden = true;
        row.className = "campaign-observation-collapsed";
      }
      [formatBeijingDisplayTime(point.observed_at, point.observed_at), point.views, point.likes, point.comments, point.engagement_rate == null ? null : `${point.engagement_rate}%`]
        .forEach((value, index) => {
          const metric = [null, "views", "likes", "comments", "engagement_rate"][index];
          row.appendChild(createCell(index === 0 ? (value || "—") : metricText(value, metric)));
        });
      body.appendChild(row);
      return row;
    };
    (bucket.expanded || []).forEach(point => appendPoint(point));
    const hiddenCount = (bucket.collapsed || []).length;
    if (hiddenCount) {
      const extraRows = [];
      const toggleRow = document.createElement("tr");
      const toggleCell = document.createElement("td");
      toggleCell.colSpan = 5;
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "soft-btn compact-btn";
      toggle.textContent = t("observationShowEarlier", { count: hiddenCount });
      toggle.addEventListener("click", () => {
        const open = toggle.dataset.open === "true";
        extraRows.forEach(row => { row.hidden = open; });
        toggle.dataset.open = open ? "false" : "true";
        toggle.textContent = open ? t("observationShowEarlier", { count: hiddenCount }) : t("observationHideEarlier");
      });
      toggleCell.appendChild(toggle);
      toggleRow.appendChild(toggleCell);
      body.appendChild(toggleRow);
      bucket.collapsed.forEach(point => extraRows.push(appendPoint(point, true)));
    }
  }

  function renderCampaignPerformanceAnalytics() {
    const data = campaignPerformance;
    const totals = data?.totals || {};
    ["views", "likes", "comments"].forEach(metric => {
      setText(`campaign-performance-total-${metric}`, metricText(totals[metric]?.total, metric));
    });
    setText("campaign-performance-average-er", data?.average_er == null ? "—" : `${formatNumber(data.average_er)}%`);
    const topVideo = data?.top_video;
    setText("campaign-performance-top-video", topVideo?.creator_name || t("campaignDetailNoViews"));
    setText("campaign-performance-top-video-detail", topVideo ? `${topVideo.platform || t("creatorUnknownPlatform")} · ${t("campaignDetailKnownViews", { count: metricText(topVideo.views, "views") })}` : "");
    const topLink = element("campaign-performance-top-video-link");
    if (topLink) {
      topLink.hidden = !topVideo?.publication_url;
      topLink.href = topVideo?.publication_url || "";
    }
    const highest = data?.highest_er;
    setText("campaign-performance-highest-er", highest ? `${formatNumber(highest.engagement_rate)}%` : t("campaignDetailNoEngagement"));
    setText("campaign-performance-highest-er-detail", highest ? `${highest.creator_name || t("unnamedCreator")} · ${highest.platform || t("creatorUnknownPlatform")}` : "");
    const erLink = element("campaign-performance-highest-er-link");
    if (erLink) {
      erLink.hidden = !highest?.publication_url;
      erLink.href = highest?.publication_url || "";
    }
    setText("campaign-performance-cost", currencyGroupsText(data?.total_cost_by_currency));
    renderCampaignCpmCell(data?.cpm_windows);

    const trends = element("campaign-performance-trends");
    if (!trends) return;
    trends.replaceChildren();
    (Array.isArray(data?.publications) ? data.publications : [])
      .filter(publication => !selectedPerformanceCreatorId || String(publication.campaign_creator_id || "") === selectedPerformanceCreatorId)
      .forEach(publication => {
      const series = Array.isArray(publication.series) ? publication.series : [];
      if (!series.length) return;
      const section = document.createElement("section");
      const heading = document.createElement("h3");
      heading.textContent = `${publication.creator_name || t("unnamedCreator")} · ${publication.platform || t("creatorUnknownPlatform")}`;
      const identity = document.createElement("small");
      identity.textContent = publication.publication_url ? t("campaignDetailVerifiedPublicationLink") : t("campaignDetailVideoLinkPending");
      if (publication.publication_url) {
        const link = document.createElement("a");
        link.href = publication.publication_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = t("campaignDetailViewVideo");
        identity.append(" · ", link);
      }
      const table = document.createElement("table");
      table.className = "campaign-performance-trend-table";
      const head = document.createElement("thead");
      const headRow = document.createElement("tr");
      ["campaignDetailObservedAt", "campaignDetailViews", "campaignDetailLikes", "campaignDetailComments", "campaignDetailEngagementRate"].forEach(key => headRow.appendChild(createCell(t(key))));
      head.appendChild(headRow);
      const body = document.createElement("tbody");
      renderPublicationObservationRows(body, series);
      table.append(head, body);
      section.append(heading, identity, table);
      const growth = document.createElement("p");
      growth.className = "hint";
      growth.textContent = [["views", "campaignDetailViews"], ["likes", "campaignDetailLikes"], ["comments", "campaignDetailComments"], ["engagement_rate", "campaignDetailEngagementRatePoints"]]
        .map(([metric, label]) => {
          const delta = publication.growth?.[metric];
          if (!delta) return t("campaignDetailGrowthUnavailable", { label: t(label) });
          const percentage = delta.percentage == null ? t("campaignDetailPercentageUnavailable") : `${formatNumber(delta.percentage)}%`;
          return t("campaignDetailGrowthValue", { label: t(label), value: metricText(delta.absolute, metric), percentage, start: formatBeijingDisplayTime(delta.start_observed_at, delta.start_observed_at), end: formatBeijingDisplayTime(delta.end_observed_at, delta.end_observed_at), decrease: delta.status === "decrease" ? t("campaignDetailObservationDecreased") : "" });
        }).join("；");
      section.appendChild(growth);
      trends.appendChild(section);
    });
  }

  async function reloadCampaignPerformanceAnalytics() {
    if (!resources || !campaignId) return;
    const currentLifecycle = lifecycleId;
    try {
      const params = selectedPerformanceCreatorId
        ? `?campaign_creator_id=${encodeURIComponent(selectedPerformanceCreatorId)}`
        : "";
      const data = await global.KOLConnectAPI.get(
        `/api/campaigns/${encodeURIComponent(campaignId)}/performance${params}`,
        { signal: resources.signal },
      );
      if (!resources || currentLifecycle !== lifecycleId) return;
      campaignPerformance = data;
      campaignPerformanceError = false;
    } catch (error) {
      if (!resources || currentLifecycle !== lifecycleId) return;
      if (error?.name === "AbortError") throw error;
      campaignPerformance = null;
      campaignPerformanceError = true;
    }
    renderCampaignPerformanceAnalytics();
    hydrateLatestPublicationObservations();
    renderPublicationPerformance();
    renderRelations();
  }

  function relationPublications(relation) {
    const raw = relation?.publications;
    if (Array.isArray(raw)) return raw.filter(item => item && typeof item === "object");
    if (typeof raw === "string" && raw.trim().startsWith("[")) {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter(item => item && typeof item === "object") : [];
      } catch (_error) {
        return [];
      }
    }
    return [];
  }

  function allPublications() {
    return relations.flatMap(relation => (
      relationPublications(relation).map(publication => ({ relation, publication }))
    ));
  }

  function renderPublicationPerformance() {
    const list = element("campaign-publication-performance-list");
    const empty = element("campaign-publication-performance-empty");
    const count = element("campaign-publication-performance-count");
    const refreshAll = element("campaign-publications-refresh-all");
    if (!list || !empty || !count || !refreshAll) return;
    fillCreatorFilterSelect(element("campaign-performance-creator-filter"), "campaignPerformanceAllCreators");
    const filterSelect = element("campaign-performance-creator-filter");
    if (filterSelect && filterSelect.value !== selectedPerformanceCreatorId) {
      filterSelect.value = selectedPerformanceCreatorId;
    }
    const publications = allPublications().filter(({ relation }) => (
      !selectedPerformanceCreatorId || String(relation.id || "") === selectedPerformanceCreatorId
    ));
    const performancePublications = (Array.isArray(campaignPerformance?.publications)
      ? campaignPerformance.publications
      : []).filter(item => !selectedPerformanceCreatorId || String(item.campaign_creator_id || "") === selectedPerformanceCreatorId);
    const displayCount = Math.max(
      publications.length,
      performancePublications.length,
      selectedPerformanceCreatorId ? 0 : (Number(campaignPerformance?.publication_count) || 0),
    );
    list.replaceChildren();
    count.textContent = t("campaignDetailRecordCount", { count: displayCount });
    empty.hidden = publications.length !== 0;
    refreshAll.disabled = publicationRefreshPending || publications.length === 0;
    renderPublicationBatch();
    publications.forEach(({ relation, publication }) => {
      const publicationId = String(publication.publication_id || "");
      const observation = publicationObservations.get(publicationId) || null;
      const analytics = publicationAnalytics.get(publicationId) || null;
      const card = document.createElement("article");
      card.className = "campaign-publication-performance-card";
      card.dataset.publicationPerformance = publicationId;

      const heading = document.createElement("div");
      heading.className = "campaign-publication-performance-heading";
      const identity = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = relation.creator_name || t("unnamedCreator");
      const meta = document.createElement("small");
      const latestMetricTime = Object.values(analytics?.latest_metrics || {}).map(item => item?.observed_at).filter(Boolean).sort().at(-1);
      meta.textContent = `${publication.platform || t("creatorUnknownPlatform")} · ${latestMetricTime ? t("campaignDetailLastSuccessfulCapture", { observedAt: formatBeijingDisplayTime(latestMetricTime, latestMetricTime) }) : t("campaignDetailNotChecked")}`;
      identity.append(title, meta);
      const refresh = document.createElement("button");
      refresh.type = "button";
      refresh.className = "soft-btn compact-btn";
      refresh.dataset.publicationRefresh = publicationId;
      refresh.dataset.campaignCreatorId = String(relation.id || "");
      refresh.disabled = publicationRefreshPending;
      refresh.textContent = t("campaignDetailRefresh");
      const capture = document.createElement("button");
      capture.type = "button";
      capture.className = "primary-btn compact-btn";
      capture.dataset.publicationCapture = publicationId;
      capture.dataset.campaignCreatorId = String(relation.id || "");
      capture.disabled = publicationRefreshPending;
      capture.textContent = t("campaignDetailCaptureVideo");
      const actions = document.createElement("div");
      actions.className = "campaign-publication-actions";
      actions.append(refresh, capture);
      heading.append(identity, actions);

      const metrics = document.createElement("div");
      metrics.className = "campaign-publication-metrics";
      [
        [t("campaignDetailViews"), observation?.views], [t("campaignDetailLikes"), observation?.likes],
        [t("campaignDetailComments"), observation?.comments], [t("campaignDetailShares"), observation?.shares],
        [t("campaignDetailEngagementRate"), observation?.engagement_rate == null ? null : `${observation.engagement_rate}%`],
      ].forEach(([label, value], index) => {
        const item = document.createElement("span");
        const labelNode = document.createElement("small");
        labelNode.textContent = label;
        const metricName = ["views", "likes", "comments", "shares", "engagement_rate"][index];
        const valueNode = document.createElement("b");
        if (metricName === "views" || metricName === "shares") {
          renderEditableMetric(valueNode, {
            publicationId,
            campaignCreatorId: String(relation.id || ""),
            metric: metricName,
            value: observation?.[metricName],
          });
        } else {
          valueNode.textContent = metricText(value, metricName);
        }
        item.append(labelNode, valueNode);
        const metricObservedAt = analytics?.latest_metrics?.[metricName]?.observed_at;
        if (metricObservedAt && !((metricName === "views" || metricName === "shares") && editingPublicationMetric?.publicationId === publicationId && editingPublicationMetric?.metric === metricName)) {
          const measured = document.createElement("small");
          measured.textContent = t("campaignDetailMetricObservedAt", { observedAt: formatBeijingDisplayTime(metricObservedAt, metricObservedAt) });
          item.appendChild(measured);
        }
        metrics.appendChild(item);
      });
      const source = document.createElement("small");
      source.className = "hint";
      source.hidden = true;
      source.textContent = "";
      const request = publicationCaptureRequests.get(publicationId) || analytics?.latest_capture_attempt;
      const capturePanel = document.createElement("div");
      capturePanel.className = "campaign-publication-capture-state";
      if (request?.capture_status === "pending" && request.capture_code) {
        const instructions = document.createElement("p");
        instructions.textContent = t("campaignDetailCaptureInstructions");
        const code = document.createElement("code");
        code.textContent = request.capture_code || "";
        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "soft-btn compact-btn";
        copy.dataset.captureCopy = request.capture_code || "";
        copy.textContent = t("campaignDetailCopyCaptureCode");
        const open = document.createElement("a");
        open.href = request.canonical_url;
        open.target = "_blank";
        open.rel = "noopener noreferrer";
        open.textContent = t("campaignDetailOpenVideoInChrome");
        const check = document.createElement("button");
        check.type = "button";
        check.className = "soft-btn compact-btn";
        check.dataset.captureCheck = request.request_id;
        check.dataset.publicationId = publicationId;
        check.textContent = t("campaignDetailCheckCaptureResult");
        capturePanel.append(instructions, code, copy, open, check);
      } else if (request) {
        if (request.capture_status === "pending" && request.request_id) {
          const check = document.createElement("button");
          check.type = "button";
          check.className = "soft-btn compact-btn";
          check.dataset.captureCheck = request.request_id;
          check.dataset.publicationId = publicationId;
          check.textContent = t("campaignDetailCheckCaptureResult");
          capturePanel.append(check);
        }
        if (["expired", "failed", "insufficient"].includes(request.capture_status)) {
          const retry = document.createElement("small");
          retry.textContent = t("campaignDetailCaptureRetryHint");
          capturePanel.append(retry);
        }
      }
      card.append(heading, metrics, capturePanel);
      list.appendChild(card);
    });
  }

  function hydrateLatestPublicationObservations() {
    const publications = Array.isArray(campaignPerformance?.publications) ? campaignPerformance.publications : [];
    publicationAnalytics = new Map(publications.map(publication => [String(publication.publication_id || ""), publication]));
    publicationObservations = new Map(publications.map(publication => {
      const latest = publication.latest_metrics || {};
      return [String(publication.publication_id || ""), Object.fromEntries(
        ["views", "likes", "comments", "shares", "engagement_rate"].map(metric => [metric, latest[metric]?.value ?? null])
      )];
    }));
  }

  function setPublicationStatus(message, isError = false) {
    const status = element("campaign-publication-performance-status");
    if (!status) return;
    status.hidden = !message;
    status.textContent = message || "";
    status.className = `campaign-form-error${isError ? "" : " is-success"}`;
  }

  function refreshUnavailableMessage(result) {
    const reason = String(result?.reason || result?.status || "").trim();
    if (reason === "TIKTOK_DEFERRED") return t("campaignDetailTikTokRefreshUnavailable");
    if (reason === "UNSUPPORTED_PLATFORM") return t("campaignDetailUnsupportedRefresh");
    if (reason === "SERVER_CAPTURE_UNAVAILABLE" || reason === "CAPTURE_UNAVAILABLE" || /^[A-Z][A-Z0-9_]*$/.test(reason)) {
      return t("campaignDetailInAppRefreshUnavailable");
    }
    return t("campaignDetailInAppRefreshUnavailable");
  }

  async function refreshPublication(relationId, publicationId) {
    if (publicationRefreshPending || !resources) return;
    publicationRefreshPending = true;
    setPublicationStatus("");
    renderPublicationPerformance();
    try {
      const result = await global.KOLConnectAPI.post(
        `/api/campaign-creators/${encodeURIComponent(relationId)}/publications/${encodeURIComponent(publicationId)}/refresh`,
        {}, { signal: resources.signal },
      );
      if (result.observation) publicationObservations.set(publicationId, result.observation);
      await reloadCampaignPerformanceAnalytics();
      setPublicationStatus(
        result.status === "SUCCESS" ? t("campaignDetailPublicationRefreshed") : refreshUnavailableMessage(result),
        result.status !== "SUCCESS",
      );
    } catch (error) {
      if (error?.name !== "AbortError") setPublicationStatus(error.message || t("campaignDetailRefreshFailed"), true);
    } finally {
      publicationRefreshPending = false;
      renderPublicationPerformance();
      await reloadBriefAndSubmissions();
    }
  }

  function renderPublicationBatch() {
    const panel = element("campaign-publication-batch");
    const summary = element("campaign-publication-batch-summary");
    const itemsNode = element("campaign-publication-batch-items");
    if (!panel || !summary || !itemsNode) return;
    panel.hidden = !publicationBatch?.batch;
    if (panel.hidden) return;
    const batch = publicationBatch.batch;
    const counts = publicationBatch.counts || {};
    const processed = ["success", "partial", "insufficient", "failed", "skipped", "cancelled"]
      .reduce((total, key) => total + Number(counts[key] || 0), 0);
    const pending = ["pending", "opening", "collecting"]
      .reduce((total, key) => total + Number(counts[key] || 0), 0);
    const latestCompletedRaw = (publicationBatch.items || [])
      .map(item => String(item.completed_at || "")).filter(Boolean).sort().at(-1);
    const latestCompletedAt = latestCompletedRaw ? formatBeijingDisplayTime(latestCompletedRaw, "--") : "--";
    summary.textContent = t("campaignBatchSummary", {
      processed, total: publicationBatch.total || 0, success: counts.success || 0,
      partial: counts.partial || 0, insufficient: counts.insufficient || 0, failed: counts.failed || 0,
      skipped: counts.skipped || 0, pending, interrupted: counts.interrupted || 0,
      cancelled: counts.cancelled || 0, status: t(`campaignBatchStatus_${batch.status}`), completedAt: latestCompletedAt,
    });
    element("campaign-publication-batch-pause").hidden = batch.status !== "running" && batch.status !== "pending_claim";
    element("campaign-publication-batch-resume").hidden = !["paused", "interrupted"].includes(batch.status);
    element("campaign-publication-batch-cancel").hidden = ["completed", "cancelled"].includes(batch.status);
    const publications = new Map(allPublications().map(row => [String(row.publication.publication_id || ""), row]));
    itemsNode.replaceChildren(...(publicationBatch.items || []).map(item => {
      const row = document.createElement("div");
      row.className = "campaign-publication-batch-item";
      const known = publications.get(String(item.publication_id || ""));
      const identity = document.createElement("span");
      identity.textContent = `${known?.relation?.creator_name || t("unnamedCreator")} · ${item.platform || t("creatorUnknownPlatform")}`;
      const state = document.createElement("span");
      state.textContent = `${t(`campaignBatchItemStatus_${item.status}`)}${item.safe_error_code ? ` · ${captureFailureReason(item.safe_error_code)}` : ""}`;
      row.append(identity, state);
      if (item.canonical_url) {
        const link = document.createElement("a");
        link.href = item.canonical_url; link.target = "_blank"; link.rel = "noopener noreferrer";
        link.textContent = t("campaignBatchOpenVideo");
        row.appendChild(link);
      }
      if (["failed", "insufficient", "interrupted"].includes(item.status)) {
        const retry = document.createElement("button");
        retry.type = "button"; retry.className = "soft-btn compact-btn";
        retry.dataset.batchRetryItem = item.item_id; retry.textContent = t("campaignBatchRetryItem");
        row.appendChild(retry);
      }
      return row;
    }));
  }

  function schedulePublicationBatchPoll() {
    global.clearTimeout?.(publicationBatchPollTimer);
    if (!publicationBatch?.batch || ["completed", "cancelled"].includes(publicationBatch.batch.status)) return;
    publicationBatchPollTimer = global.setTimeout?.(() => loadPublicationBatch(false).catch(() => {}), 1500) || null;
  }

  async function loadPublicationBatch(activeOnly = false) {
    if (!campaignId || !resources) return;
    const path = activeOnly
      ? `/api/campaigns/${encodeURIComponent(campaignId)}/publication-capture-batches/active`
      : `/api/publication-capture/batches/${encodeURIComponent(publicationBatch?.batch?.batch_run_id || "")}`;
    if (!activeOnly && !publicationBatch?.batch?.batch_run_id) return;
    const result = await captureRequestApi("GET", path);
    publicationBatch = activeOnly ? result.active : result;
    renderPublicationBatch();
    if (publicationBatch) {
      await reloadCampaignPerformanceAnalytics();
      hydrateLatestPublicationObservations();
      renderCampaignPerformanceAnalytics();
      renderPublicationPerformance();
    }
    schedulePublicationBatchPoll();
  }

  async function refreshAllPublications() {
    if (publicationRefreshPending || !resources || !campaignId) return;
    publicationRefreshPending = true;
    setPublicationStatus("");
    renderPublicationPerformance();
    try {
      const result = await captureRequestApi("POST", `/api/campaigns/${encodeURIComponent(campaignId)}/publication-capture-batches`, {});
      publicationBatch = result;
      setPublicationStatus(t("campaignBatchStarted"));
      schedulePublicationBatchPoll();
    } catch (error) {
      if (error?.name !== "AbortError") setPublicationStatus(error.message || t("campaignDetailBatchRefreshFailed"), true);
    } finally {
      publicationRefreshPending = false;
      renderPublicationPerformance();
    }
  }

  async function publicationBatchAction(action) {
    const id = publicationBatch?.batch?.batch_run_id;
    if (!id) return;
    publicationBatch = await captureRequestApi("POST", `/api/publication-capture/batches/${encodeURIComponent(id)}/${action}`, {});
    renderPublicationBatch();
    schedulePublicationBatchPoll();
  }

  async function retryPublicationBatchItem(itemId) {
    const id = publicationBatch?.batch?.batch_run_id;
    if (!id || !itemId) return;
    publicationBatch = await captureRequestApi("POST", `/api/publication-capture/batches/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}/retry`, {});
    renderPublicationBatch();
    schedulePublicationBatchPoll();
  }

  async function ensurePublicationCaptureSession() {
    if (publicationCaptureCsrf) return publicationCaptureCsrf;
    const result = await global.KOLConnectAPI.get("/api/publication-capture/security/session", { signal: resources?.signal });
    publicationCaptureCsrf = String(result.csrf_token || "");
    if (!publicationCaptureCsrf) throw new Error(t("campaignDetailCaptureSessionFailed"));
    return publicationCaptureCsrf;
  }

  async function captureRequestApi(method, url, payload) {
    const csrf = await ensurePublicationCaptureSession();
    return global.KOLConnectAPI.request(method, url, {
      ...(method === "GET" ? {} : { payload }), signal: resources?.signal,
      headers: { "X-KOLConnect-Publication-Capture-CSRF": csrf },
    });
  }

  async function createPublicationCapture(relationId, publicationId) {
    if (publicationRefreshPending || !resources) return;
    publicationRefreshPending = true;
    renderPublicationPerformance();
    try {
      const result = await captureRequestApi("POST", `/api/campaign-creators/${encodeURIComponent(relationId)}/publications/${encodeURIComponent(publicationId)}/capture-request`, {});
      publicationCaptureRequests.set(publicationId, result.capture_request);
      setPublicationStatus(t("campaignDetailCaptureRequestReady"));
    } catch (error) {
      setPublicationStatus(error.message || t("campaignDetailCaptureRequestFailed"), true);
    } finally {
      publicationRefreshPending = false;
      renderPublicationPerformance();
    }
  }

  async function checkPublicationCapture(requestId, publicationId) {
    try {
      const result = await captureRequestApi("GET", `/api/publication-capture/requests/${encodeURIComponent(requestId)}`);
      publicationCaptureRequests.set(publicationId, {
        ...(publicationCaptureRequests.get(publicationId) || {}),
        ...(result.attempt || {}),
      });
      if (result.observation) publicationObservations.set(publicationId, result.observation);
      if (result.observation) await reloadCampaignPerformanceAnalytics();
      setPublicationStatus(result.attempt?.capture_status === "pending" ? t("campaignDetailCaptureStillWaiting") : t("campaignDetailCaptureResultLoaded"));
      renderPublicationPerformance();
    } catch (error) {
      setPublicationStatus(error.message || t("campaignDetailCaptureCheckFailed"), true);
    }
  }

  function handlePublicationPerformanceClick(event) {
    const refresh = event.target?.closest?.("[data-publication-refresh]");
    if (refresh) return refreshPublication(refresh.dataset.campaignCreatorId, refresh.dataset.publicationRefresh);
    const capture = event.target?.closest?.("[data-publication-capture]");
    if (capture) return createPublicationCapture(capture.dataset.campaignCreatorId, capture.dataset.publicationCapture);
    const copy = event.target?.closest?.("[data-capture-copy]");
    if (copy) {
      const value = copy.dataset.captureCopy || "";
      const writeText = navigator.clipboard?.writeText?.bind(navigator.clipboard);
      if (!writeText) return setPublicationStatus(t("campaignDetailCaptureCodeCopyFailed"), true);
      return writeText(value)
        .then(() => setPublicationStatus(t("campaignDetailCaptureCodeCopied")))
        .catch(() => setPublicationStatus(t("campaignDetailCaptureCodeCopyFailed"), true));
    }
    const check = event.target?.closest?.("[data-capture-check]");
    if (check) return checkPublicationCapture(check.dataset.captureCheck, check.dataset.publicationId);
    const retry = event.target?.closest?.("[data-batch-retry-item]");
    if (retry) return retryPublicationBatchItem(retry.dataset.batchRetryItem).catch(error => setPublicationStatus(error.message, true));
  }

  async function loadDetail() {
    if (!resources || !campaignId) return;
    const currentLifecycle = lifecycleId;
    campaignController?.abort();
    relationsController?.abort();
    campaignController = resources.createAbortController();
    relationsController = resources.createAbortController();
    setDetailState("loading");
    missingPublishError = "";

    try {
      const [campaignData, relationsData, publishingData, performanceData, fxData] = await Promise.all([
        global.KOLConnectAPI.get(`/api/campaigns/${encodeURIComponent(campaignId)}`, {
          signal: campaignController.signal,
        }),
        global.KOLConnectAPI.get(`/api/campaigns/${encodeURIComponent(campaignId)}/creators`, {
          signal: relationsController.signal,
        }),
        global.KOLConnectAPI.get(`/api/campaigns/${encodeURIComponent(campaignId)}/missing-publish-links`, {
          signal: relationsController.signal,
        }).catch(error => {
          if (error?.name === "AbortError") throw error;
          missingPublishError = "missing_publish_links_unavailable";
          return { missing_publish_links: [] };
        }),
        global.KOLConnectAPI.get(`/api/campaigns/${encodeURIComponent(campaignId)}/performance`, {
          signal: relationsController.signal,
        }).catch(error => {
          if (error?.name === "AbortError") throw error;
          return null;
        }),
        global.KOLConnectAPI.get("/api/settings/fx", {
          signal: relationsController.signal,
        }).catch(error => {
          if (error?.name === "AbortError") throw error;
          return { rates: [] };
        }),
      ]);
      if (!resources || currentLifecycle !== lifecycleId) return;
      campaign = campaignData.campaign || null;
      relations = Array.isArray(relationsData.campaign_creators)
        ? relationsData.campaign_creators
        : [];
      missingPublishLinks = Array.isArray(publishingData.missing_publish_links)
        ? publishingData.missing_publish_links
        : [];
      campaignPerformance = performanceData;
      campaignPerformanceError = performanceData === null;
      fxRates = new Map(
        (Array.isArray(fxData?.rates) ? fxData.rates : [])
          .map(rate => [normalizeCurrencyCode(rate?.currency_code), rate?.rate_per_usd])
          .filter(([code]) => code),
      );
      renderCurrencyOptions();
      hydrateLatestPublicationObservations();
      if (!campaign) throw new Error(t("campaignDetailCampaignMissing"));
      if (isArchived()) closeCreatorForm();
      renderOverview();
      renderRelations();
      renderExecutionWorkspace();
      renderMissingPublishLinks();
      renderCampaignPerformanceAnalytics();
      renderPublicationPerformance();
      await loadPublicationBatch(true).catch(() => {});
      await reloadBriefAndSubmissions();
      setDetailState("loaded");
    } catch (error) {
      if (error?.name === "AbortError" || currentLifecycle !== lifecycleId) return;
      if (!campaign) {
        relations = [];
        missingPublishLinks = [];
      }
      setDetailState(
        "error",
        error?.status === 404
          ? t("campaignDetailNotFound")
          : t("campaignDetailLoadFailed"),
      );
    }
  }

  function appendOption(select, value, label) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.appendChild(option);
  }

  function renderCreatorOptions(selectedId = "") {
    const select = element("campaign-creator-id");
    select.replaceChildren();
    appendOption(select, "", t("campaignDetailSelectCreator"));
    const assigned = new Set(relations.map(item => String(item.creator_id || "")));
    creators
      .filter(creator => !assigned.has(String(creator.creator_id || "")) || String(creator.creator_id) === String(selectedId))
      .forEach(creator => {
        const name = creator.creator_name || t("unnamedCreator");
        const platform = creator.platform ? ` · ${creator.platform}` : "";
        appendOption(select, String(creator.creator_id || ""), `${name}${platform}`);
      });
    select.value = String(selectedId || "");
  }

  async function loadCreatorOptions() {
    if (creatorsLoaded || !resources) return;
    const currentLifecycle = lifecycleId;
    creatorsController?.abort();
    creatorsController = resources.createAbortController();
    const select = element("campaign-creator-id");
    select.disabled = true;
    select.replaceChildren();
    appendOption(select, "", t("campaignDetailLoadingCreators"));
    try {
      const data = await global.KOLConnectAPI.get("/api/creator-library", {
        signal: creatorsController.signal,
      });
      if (!resources || currentLifecycle !== lifecycleId) return;
      creators = Array.isArray(data.records) ? data.records : [];
      creatorsLoaded = true;
      renderCreatorOptions();
      select.disabled = false;
    } catch (error) {
      if (error?.name === "AbortError" || currentLifecycle !== lifecycleId) return;
      select.replaceChildren();
      appendOption(select, "", t("campaignDetailCreatorListLoadFailed"));
      showFormError(error.message || t("campaignDetailCreatorListLoadFailedRetry"));
    }
  }

  function campaignPlatforms() {
    if (Array.isArray(campaign?.platforms)) return campaign.platforms;
    return campaign?.platform ? [campaign.platform] : [];
  }

  function eligibleAccounts(accounts) {
    const platforms = campaignPlatforms();
    return platforms.length
      ? accounts.filter(account => platforms.includes(String(account?.platform || "")))
      : accounts;
  }

  function renderAccountOptions(accounts, selectedIds = []) {
    const select = element("campaign-creator-account-id");
    const picker = element("campaign-account-picker");
    const optionsContainer = element("campaign-account-options");
    const selected = new Set(
      Array.isArray(selectedIds) ? selectedIds.map(String) : [String(selectedIds || "")],
    );
    const eligible = eligibleAccounts(accounts);
    select.replaceChildren();
    optionsContainer?.replaceChildren();
    eligible.forEach(account => {
      const platform = account.platform || t("creatorUnknownPlatform");
      const profile = account.username
        ? `@${String(account.username).replace(/^@/, "")}`
        : account.profile_url || account.account_uid || account.account_id || "";
      const accountId = String(account.account_id || "");
      const labelText = `${platform} · ${profile}`;
      appendOption(select, accountId, labelText);
      const option = select.options?.[select.options.length - 1];
      if (option) option.selected = selected.has(accountId);
      if (optionsContainer) {
        const label = document.createElement("label");
        label.className = "campaign-account-option";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.value = accountId;
        checkbox.checked = selected.has(accountId);
        checkbox.addEventListener("change", () => {
          if (option) option.selected = checkbox.checked;
          label.className = `campaign-account-option${checkbox.checked ? " is-selected" : ""}`;
          updateAccountSelectionSummary();
        });
        const text = document.createElement("span");
        text.textContent = labelText;
        label.className = `campaign-account-option${checkbox.checked ? " is-selected" : ""}`;
        label.append(checkbox, text);
        optionsContainer.appendChild(label);
      }
    });
    if (!Array.isArray(selectedIds) && selectedIds) select.value = String(selectedIds);
    select.disabled = eligible.length === 0;
    if (optionsContainer) optionsContainer.hidden = eligible.length === 0;
    if (picker) {
      picker.classList.toggle("is-disabled", eligible.length === 0);
      picker.setAttribute("aria-disabled", eligible.length === 0 ? "true" : "false");
      if (!eligible.length) {
        picker.open = false;
        optionsContainer?.replaceChildren();
      }
    }
    updateAccountSelectionSummary(eligible.length);
  }

  function updateAccountSelectionSummary(eligibleCount = null) {
    const select = element("campaign-creator-account-id");
    const summary = element("campaign-account-summary");
    if (!summary) return;
    const selected = Array.from(select?.selectedOptions || []);
    if (selected.length === 1) {
      summary.textContent = t("campaignDetailSelectedAccount", { account: selected[0].textContent || selected[0].text || selected[0].value });
    } else if (selected.length > 1) {
      summary.textContent = t("campaignDetailSelectedAccounts", { count: selected.length });
    } else {
      const count = eligibleCount == null ? Number(select?.options?.length || 0) : eligibleCount;
      summary.textContent = count ? t("campaignDetailSelectPlannedAccount") : t("campaignDetailNoEligibleAccounts");
    }
  }

  function handleAccountPickerClickOutside(event) {
    const picker = element("campaign-account-picker");
    if (picker?.open && !picker.contains(event.target)) picker.open = false;
  }

  function keepDisabledAccountPickerClosed(event) {
    const picker = element("campaign-account-picker");
    if (!picker?.classList.contains("is-disabled")) return;
    event?.preventDefault?.();
    picker.open = false;
  }

  async function loadAccounts(creatorId, selectedId = "") {
    const normalizedId = String(creatorId || "");
    if (!normalizedId) {
      renderAccountOptions([]);
      return;
    }
    if (accountCache.has(normalizedId)) {
      renderAccountOptions(accountCache.get(normalizedId), selectedId);
      return;
    }

    const currentLifecycle = lifecycleId;
    accountsController?.abort();
    accountsController = resources.createAbortController();
    const select = element("campaign-creator-account-id");
    renderAccountOptions([]);
    const summary = element("campaign-account-summary");
    if (summary) summary.textContent = t("campaignDetailLoadingAccounts");
    appendOption(select, "", t("campaignDetailLoadingAccounts"));
    try {
      const data = await global.KOLConnectAPI.get(
        `/api/creator-library/${encodeURIComponent(normalizedId)}`,
        { signal: accountsController.signal },
      );
      if (!resources || currentLifecycle !== lifecycleId) return;
      const accounts = Array.isArray(data.accounts) ? data.accounts : [];
      accountCache.set(normalizedId, accounts);
      if (String(element("campaign-creator-id").value || "") !== normalizedId) return;
      renderAccountOptions(accounts, selectedId);
    } catch (error) {
      if (error?.name === "AbortError" || currentLifecycle !== lifecycleId) return;
      renderAccountOptions([]);
      showFormError(error.message || t("campaignDetailAccountLoadFailed"));
    }
  }

  const DEFAULT_QUOTE_UNITS = Object.freeze(["video", "post", "package", "other"]);
  const QUOTE_UNIT_LABELS = Object.freeze({
    video: "campaignDetailUnitVideo",
    post: "campaignDetailUnitPost",
    reel: "campaignDetailUnitReel",
    short: "campaignDetailUnitShort",
    story: "campaignDetailUnitStory",
    package: "campaignDetailUnitPackage",
    other: "campaignDetailUnitOther",
  });

  function syncQuoteUnitOptions(currentValue) {
    const select = element("campaign-creator-quote-unit");
    if (!select) return;
    const selected = String(currentValue || "").trim();
    select.replaceChildren();
    appendOption(select, "", t("campaignDetailSelect"));
    const units = [...DEFAULT_QUOTE_UNITS];
    if (selected && !units.includes(selected)) units.push(selected);
    units.forEach((unit) => {
      const labelKey = QUOTE_UNIT_LABELS[unit];
      appendOption(select, unit, labelKey ? t(labelKey) : unit);
    });
    select.value = selected;
  }

  function resetFormValues() {
    element("campaign-creator-stage").value = "pending_contact";
    element("campaign-creator-quote-currency").value = "";
    element("campaign-creator-quote-unit-amount").value = "";
    element("campaign-creator-quote-quantity").value = "";
    syncQuoteUnitOptions("");
    element("campaign-creator-quote").value = "";
    element("campaign-creator-cost").value = "";
    element("campaign-creator-cost-currency").value = "";
    updateCampaignFxPreview();
    element("campaign-creator-publish-links").value = "";
    setPublicationRows([]);
    setPlannedDates([]);
    const executionOwner = element("campaign-creator-execution-owner");
    const nextAction = element("campaign-creator-next-action");
    const dueDate = element("campaign-creator-due-date");
    const waitingOn = element("campaign-creator-waiting-on");
    const decision = element("campaign-creator-need-my-decision");
    if (executionOwner) executionOwner.value = "";
    if (nextAction) nextAction.value = "";
    if (dueDate) dueDate.value = "";
    if (waitingOn) waitingOn.value = "none";
    if (decision) decision.checked = false;
    element("campaign-creator-form-error").hidden = true;
    element("campaign-creator-form-error").textContent = "";
  }

  function closeCreatorForm() {
    editingRelationId = null;
    resetFormValues();
    const creatorSelect = element("campaign-creator-id");
    creatorSelect.replaceChildren();
    appendOption(creatorSelect, "", t("campaignDetailSelectCreator"));
    creatorSelect.disabled = false;
    renderAccountOptions([]);
    setCreatorEditorVisible(false);
  }

  async function openAddForm() {
    if (isArchived()) return;
    closeCreatorForm();
    element("campaign-creator-form-title").textContent = t("campaignDetailAddCreator");
    setCreatorEditorVisible(true);
    await loadCreatorOptions();
    renderCreatorOptions();
  }

  function assignFormValue(id, value) {
    const target = element(id);
    if (target) target.value = value === "" || value == null ? "" : String(value);
  }

  function renderCurrencyOptions() {
    const codes = [...new Set(["USD", ...fxRates.keys()].map(normalizeCurrencyCode).filter(Boolean))].sort();
    ["campaign-creator-quote-currency", "campaign-creator-cost-currency"].forEach(id => {
      const select = element(id);
      if (!select) return;
      const selected = normalizeCurrencyCode(select.value);
      select.replaceChildren();
      appendOption(select, "", id.includes("cost") ? t("campaignDetailCostCurrencyDefault") : t("campaignDetailSelectCurrency"));
      codes.forEach(code => appendOption(select, code, currencyLabel(code)));
      if (selected && !codes.includes(selected)) appendOption(select, selected, currencyLabel(selected));
      select.value = selected;
    });
  }

  function fxHelper(amountId, currencyId) {
    const rawAmount = element(amountId)?.value;
    const amount = Number(rawAmount);
    const code = String(element(currencyId)?.value || "").trim().toUpperCase();
    if (!code || rawAmount === "") return "--";
    if (!Number.isFinite(amount) || amount < 0) return "--";
    if (code === "USD") return `≈ USD ${formatNumber(amount)}`;
    const rate = Number(fxRates.get(code));
    return Number.isFinite(rate) && rate > 0 ? `≈ USD ${formatNumber(amount / rate)}` : t("campaignDetailRateUnset", { currency: code });
  }

  function currencyForAmount(currencyId) {
    return String(element(currencyId)?.value || "").trim().toUpperCase();
  }

  function inlineFxCurrency() {
    if (fxEditCurrency) return fxEditCurrency;
    const quote = currencyForAmount("campaign-creator-quote-currency");
    const cost = currencyForAmount("campaign-creator-cost-currency");
    return [quote, cost].find(code => code && code !== "USD" && !(Number(fxRates.get(code)) > 0)) || "";
  }

  function syncFxEditButton(buttonId, currencyId) {
    const button = element(buttonId);
    if (!button) return;
    const code = currencyForAmount(currencyId);
    const hasRate = code && code !== "USD" && Number(fxRates.get(code)) > 0;
    button.hidden = !hasRate;
    button.dataset.fxCurrency = hasRate ? code : "";
  }

  function startEditFxRate(currency) {
    const code = String(currency || "").trim().toUpperCase();
    if (!code || code === "USD") return;
    fxEditCurrency = code;
    updateCampaignFxPreview();
    element("campaign-inline-fx-rate")?.focus?.();
  }

  function updateCampaignFxPreview() {
    const costCurrency = element("campaign-creator-cost-currency");
    if (costCurrency && !costCurrency.value) costCurrency.value = element("campaign-creator-quote-currency")?.value || "";
    setText("campaign-creator-quote-unit-usd", fxHelper("campaign-creator-quote-unit-amount", "campaign-creator-quote-currency"));
    setText("campaign-creator-quote-usd", fxHelper("campaign-creator-quote", "campaign-creator-quote-currency"));
    setText("campaign-creator-cost-usd", fxHelper("campaign-creator-cost", "campaign-creator-cost-currency"));
    syncFxEditButton("campaign-creator-quote-unit-edit-fx", "campaign-creator-quote-currency");
    syncFxEditButton("campaign-creator-quote-edit-fx", "campaign-creator-quote-currency");
    syncFxEditButton("campaign-creator-cost-edit-fx", "campaign-creator-cost-currency");
    const missing = (() => {
      const quote = currencyForAmount("campaign-creator-quote-currency");
      const cost = currencyForAmount("campaign-creator-cost-currency");
      return [quote, cost].find(code => code && code !== "USD" && !(Number(fxRates.get(code)) > 0)) || "";
    })();
    if (fxEditCurrency && fxEditCurrency !== missing && !(Number(fxRates.get(fxEditCurrency)) > 0) && fxEditCurrency !== currencyForAmount("campaign-creator-quote-currency") && fxEditCurrency !== currencyForAmount("campaign-creator-cost-currency")) {
      fxEditCurrency = "";
    }
    const code = inlineFxCurrency();
    const panel = element("campaign-inline-fx");
    if (!panel) return;
    panel.hidden = !code;
    const editingSavedRate = Boolean(fxEditCurrency && Number(fxRates.get(fxEditCurrency)) > 0);
    setText("campaign-inline-fx-label", code ? t(editingSavedRate ? "campaignDetailEditRate" : "campaignDetailSetCurrencyRate", { currency: code }) : t("campaignDetailSetRate"));
    if (code && editingSavedRate) {
      setText("campaign-inline-fx-label", t("campaignDetailSetCurrencyRate", { currency: code }));
    }
    setText("campaign-inline-fx-currency", code || "--");
    const input = element("campaign-inline-fx-rate");
    if (input) input.value = code && fxRates.get(code) != null ? String(fxRates.get(code)) : "";
  }

  async function saveInlineFx() {
    const code = inlineFxCurrency();
    const rate = Number(element("campaign-inline-fx-rate")?.value);
    if (!code || !Number.isFinite(rate) || rate <= 0) return showFormError(t("campaignDetailRateInvalid"));
    const data = await global.KOLConnectAPI.post("/api/settings/fx", { rates: { [code]: rate } }, { signal: resources?.signal });
    fxRates = new Map((Array.isArray(data?.rates) ? data.rates : []).map(item => [String(item.currency_code || "").toUpperCase(), item.rate_per_usd]));
    fxEditCurrency = "";
    renderCurrencyOptions();
    updateCampaignFxPreview();
  }

  function updateStructuredQuoteTotal() {
    const amount = Number(element("campaign-creator-quote-unit-amount").value);
    const quantity = Number(element("campaign-creator-quote-quantity").value);
    element("campaign-creator-quote").value = (
      Number.isFinite(amount) && amount >= 0 && Number.isInteger(quantity) && quantity > 0
    ) ? String(amount * quantity) : "";
    updateCampaignFxPreview();
  }

  function createPlannedDateRow(value = "", removable = true) {
    const row = document.createElement("div");
    row.className = "campaign-planned-date-row";
    const input = document.createElement("input");
    input.type = "date";
    if (!removable) input.id = "campaign-creator-publish-date";
    input.value = String(value || "");
    input.dataset.plannedPublishDate = "";
    row.appendChild(input);
    if (removable) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "soft-btn compact-btn";
      remove.dataset.removePlannedDate = "";
      remove.textContent = t("campaignDetailRemove");
      row.appendChild(remove);
    }
    return row;
  }

  function setPlannedDates(values) {
    const list = element("campaign-planned-date-list");
    if (!list) {
      if (element("campaign-creator-publish-date")) {
        element("campaign-creator-publish-date").value = values?.[0] || "";
      }
      return;
    }
    const dates = Array.isArray(values) && values.length ? values : [""];
    list.replaceChildren(...dates.map((value, index) => createPlannedDateRow(value, index > 0)));
  }

  function plannedDates() {
    const list = element("campaign-planned-date-list");
    const inputs = list?.querySelectorAll?.("[data-planned-publish-date]");
    if (inputs?.length) return [...inputs].map(input => input.value).filter(Boolean);
    const legacy = element("campaign-creator-publish-date")?.value || "";
    return legacy ? [legacy] : [];
  }

  function selectedAccountIds() {
    const select = element("campaign-creator-account-id");
    const selected = Array.from(select?.selectedOptions || [])
      .map(option => String(option.value || ""))
      .filter(Boolean);
    if (selected.length) return selected;
    return select?.value ? [String(select.value)] : [];
  }

  function createPublicationRow(publication = {}) {
    const row = document.createElement("div");
    row.className = "campaign-publication-row";
    row.dataset.publicationRow = "";

    const url = document.createElement("input");
    url.type = "url";
    url.placeholder = "https://...";
    url.value = publication.actual_publish_url || "";
    url.dataset.publicationUrl = "";

    const account = document.createElement("select");
    account.dataset.publicationAccount = "";
    appendOption(account, "", t("campaignDetailActualAccountUnknown"));
    const creatorId = String(element("campaign-creator-id")?.value || "");
    (accountCache.get(creatorId) || []).forEach(item => {
      const accountId = String(item.account_id || "");
      appendOption(account, accountId, `${item.platform || t("creatorUnknownPlatform")} · ${item.username || item.profile_url || accountId}`);
    });
    account.value = publication.actual_account_id || "";

    const publishedAt = document.createElement("input");
    publishedAt.type = "datetime-local";
    publishedAt.value = String(publication.actual_published_at || "").replace(/Z$/, "");
    publishedAt.dataset.publicationPublishedAt = "";

    const observed = document.createElement("small");
    observed.className = "hint";
    observed.textContent = publication.observed_at
      ? t("campaignDetailRecordedAt", { observedAt: formatBeijingDisplayTime(publication.observed_at, publication.observed_at) })
      : t("campaignDetailObservationAtSave");

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "soft-btn compact-btn";
    remove.dataset.removePublication = "";
    remove.textContent = t("campaignDetailRemove");
    row.dataset.publicationId = publication.publication_id || "";
    row.append(url, account, publishedAt, observed, remove);
    return row;
  }

  function setPublicationRows(publications) {
    const list = element("campaign-publication-list");
    if (!list) return;
    const values = Array.isArray(publications) ? publications : [];
    list.replaceChildren(...values.map(createPublicationRow));
  }

  function publicationPayload() {
    const list = element("campaign-publication-list");
    const rows = list?.querySelectorAll?.("[data-publication-row]");
    if (!rows) {
      return parsePublishLinks(element("campaign-creator-publish-links").value).map(url => ({
        actual_publish_url: url,
        actual_account_id: "",
        actual_published_at: "",
        observed_at: "",
        source: "legacy",
      }));
    }
    return [...rows].map(row => ({
      publication_id: row.dataset.publicationId || "",
      actual_publish_url: row.querySelector?.("[data-publication-url]")?.value?.trim() || "",
      actual_account_id: row.querySelector?.("[data-publication-account]")?.value || "",
      actual_published_at: row.querySelector?.("[data-publication-published-at]")?.value || "",
      source: "manual",
    })).filter(item => item.actual_publish_url);
  }

  async function openEditForm(relationId) {
    if (isArchived()) return;
    const relation = relations.find(item => String(item.id) === String(relationId));
    if (!relation) return;
    closeCreatorForm();
    editingRelationId = String(relation.id);
    element("campaign-creator-form-title").textContent = t("campaignDetailEditRelation", { creator: relation.creator_name || t("campaignDetailCreator") });
    const creatorSelect = element("campaign-creator-id");
    creatorSelect.replaceChildren();
    appendOption(creatorSelect, String(relation.creator_id || ""), relation.creator_name || t("unnamedCreator"));
    creatorSelect.value = String(relation.creator_id || "");
    creatorSelect.disabled = true;
    assignFormValue("campaign-creator-stage", relation.stage || "pending_contact");
    assignFormValue("campaign-creator-quote-currency", relation.quote_currency);
    assignFormValue("campaign-creator-quote-unit-amount", relation.quote_unit_amount);
    assignFormValue("campaign-creator-quote-quantity", relation.quote_quantity);
    syncQuoteUnitOptions(relation.quote_unit);
    assignFormValue("campaign-creator-quote", relation.creator_quote);
    assignFormValue("campaign-creator-cost", relation.cost);
    assignFormValue("campaign-creator-cost-currency", relation.cost_currency);
    updateCampaignFxPreview();
    assignFormValue("campaign-creator-publish-links", parsePublishLinks(relation.publish_links).join("\n"));
    setPlannedDates(
      Array.isArray(relation.planned_publish_dates)
        ? relation.planned_publish_dates
        : [relation.publish_date].filter(Boolean),
    );
    assignFormValue("campaign-creator-execution-owner", relation.owner);
    assignFormValue("campaign-creator-next-action", relation.next_action);
    assignFormValue("campaign-creator-due-date", relation.due_date);
    assignFormValue("campaign-creator-waiting-on", relation.waiting_on || "none");
    const decision = element("campaign-creator-need-my-decision");
    if (decision) decision.checked = Boolean(relation.need_my_decision);
    setCreatorEditorVisible(true);
    await loadAccounts(
      relation.creator_id,
      Array.isArray(relation.account_ids) ? relation.account_ids : relation.account_id,
    );
    setPublicationRows(Array.isArray(relation.publications) ? relation.publications : []);
  }

  function showFormError(message) {
    const error = element("campaign-creator-form-error");
    error.textContent = message;
    error.hidden = false;
  }

  function formPayload() {
    const accountIds = selectedAccountIds();
    const dates = plannedDates();
    const publications = publicationPayload();
    return {
      account_id: accountIds[0] || "",
      account_ids: accountIds,
      stage: element("campaign-creator-stage").value || "pending_contact",
      quote_currency: element("campaign-creator-quote-currency").value.trim().toUpperCase(),
      quote_unit_amount: element("campaign-creator-quote-unit-amount").value.trim(),
      quote_quantity: element("campaign-creator-quote-quantity").value.trim(),
      quote_unit: element("campaign-creator-quote-unit").value,
      creator_quote: element("campaign-creator-quote").value.trim(),
      cost: element("campaign-creator-cost").value.trim(),
      cost_currency: element("campaign-creator-cost-currency").value.trim().toUpperCase(),
      publications,
      publish_links: publications.map(item => item.actual_publish_url),
      publish_date: dates[0] || "",
      planned_publish_dates: dates,
    };
  }

  function executionPayload() {
    return {
      next_action: element("campaign-creator-next-action")?.value.trim() || "",
      due_date: element("campaign-creator-due-date")?.value || "",
      waiting_on: element("campaign-creator-waiting-on")?.value || "none",
      need_my_decision: Boolean(element("campaign-creator-need-my-decision")?.checked),
    };
  }

  function executionChanged(relation, payload) {
    return (relation?.next_action || "") !== payload.next_action
      || (relation?.due_date || "") !== payload.due_date
      || (relation?.waiting_on || "none") !== payload.waiting_on
      || Boolean(relation?.need_my_decision) !== payload.need_my_decision;
  }

  function setSaving(value) {
    saving = value;
    const button = element("campaign-creator-form-save");
    button.disabled = value;
    button.textContent = value ? t("campaignSaving") : t("campaignDetailSaveRelation");
  }

  async function saveRelation(event) {
    event.preventDefault();
    if (saving || !resources || isArchived()) return;
    const payload = formPayload();
    const execution = executionPayload();
    const priorRelation = relations.find(item => String(item.id) === String(editingRelationId));
    const saveExecution = executionChanged(priorRelation, execution);
    const wasEditing = Boolean(editingRelationId);
    if (!payload.account_ids.length) return showFormError(t("campaignDetailExecutionAccountRequired"));
    if (!editingRelationId && !element("campaign-creator-id").value) {
      return showFormError(t("campaignDetailCreatorRequired"));
    }

    setSaving(true);
    let executionPending = false;
    try {
      let savedRelation;
      if (editingRelationId) {
        savedRelation = await global.KOLConnectAPI.patch(
          `/api/campaign-creators/${encodeURIComponent(editingRelationId)}`,
          payload,
          { signal: resources.signal },
        );
      } else {
        savedRelation = await global.KOLConnectAPI.post(
          `/api/campaigns/${encodeURIComponent(campaignId)}/creators`,
          { ...payload, creator_id: element("campaign-creator-id").value },
          { signal: resources.signal },
        );
      }
      const relationId = savedRelation?.campaign_creator?.id;
      if (!relationId) throw new Error(t("campaignDetailRelationSaveFailed"));
      if (!wasEditing) {
        editingRelationId = String(relationId);
        element("campaign-creator-id").disabled = true;
      }
      if (saveExecution) {
        executionPending = true;
        await global.KOLConnectAPI.patch(
          `/api/campaign-creators/${encodeURIComponent(relationId)}/execution`,
          execution,
          { signal: resources.signal },
        );
        executionPending = false;
      }
      getApp().showSaved(t(wasEditing ? "campaignDetailRelationUpdated" : "campaignDetailCreatorAdded"));
      closeCreatorForm();
      await loadDetail();
    } catch (error) {
      if (error?.name !== "AbortError") {
        showFormError(executionPending
          ? t("campaignDetailExecutionPartialSave", { reason: error.message || t("campaignDetailRelationSaveFailed") })
          : error.message || t("campaignDetailRelationSaveFailed"));
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleCreatorChange() {
    await loadAccounts(element("campaign-creator-id").value);
  }

  function handlePlannedDateClick(event) {
    if (event.target?.id === "campaign-planned-date-add") {
      element("campaign-planned-date-list")?.appendChild(createPlannedDateRow("", true));
      return;
    }
    const remove = event.target?.closest?.("[data-remove-planned-date]");
    if (remove) remove.parentElement?.remove();
  }

  function handlePublicationClick(event) {
    if (event.target?.id === "campaign-publication-add") {
      element("campaign-publication-list")?.appendChild(createPublicationRow());
      return;
    }
    const remove = event.target?.closest?.("[data-remove-publication]");
    if (remove) remove.parentElement?.remove();
  }

  async function removeRelation(relationId) {
    if (deleting || !resources) return;
    const relation = relations.find(item => String(item.id || "") === String(relationId || ""));
    const creatorName = relation?.creator_name || t("campaignDetailCreator");
    if (!global.confirm(t("campaignDetailRemoveCreatorConfirm", { creator: creatorName }))) return;
    deleting = true;
    try {
      await global.KOLConnectAPI.delete(
        `/api/campaign-creators/${encodeURIComponent(relationId)}`,
        { signal: resources.signal },
      );
      getApp().showSaved(t("campaignDetailCreatorRemoved"));
      closeCreatorForm();
      await loadDetail();
    } catch (error) {
      if (error?.name !== "AbortError") getApp().showError(error);
    } finally {
      deleting = false;
    }
  }

  async function deleteCampaign() {
    if (deleting || !resources || !campaignId) return;
    if (!global.confirm(t("campaignDetailDeleteConfirm"))) return;
    deleting = true;
    try {
      await global.KOLConnectAPI.delete(
        `/api/campaigns/${encodeURIComponent(campaignId)}`,
        { signal: resources.signal },
      );
      getApp().showSaved(t("campaignDetailDeleted"));
      await global.KOLConnectPages.navigate("campaigns");
    } catch (error) {
      if (error?.name !== "AbortError") getApp().showError(error);
    } finally {
      deleting = false;
    }
  }

  async function syncGoogleSheetsReport() {
    if (googleSheetsSyncPending || !campaignId || !resources) return;
    googleSheetsSyncPending = true;
    const button = element("campaign-google-sheets-sync");
    if (button) {
      button.disabled = true;
      button.textContent = t("campaignSaving");
    }
    const requestedCampaignId = campaignId;
    const requestedLifecycle = lifecycleId;
    try {
      const result = await global.KOLConnectAPI.post(
        `/api/campaigns/${encodeURIComponent(campaignId)}/google-sheets-sync`,
        {}, { signal: resources.signal },
      );
      if (!resources || requestedLifecycle !== lifecycleId || requestedCampaignId !== campaignId) return;
      if (result.status !== "SUCCESS") {
        throw new Error(
          result.status === "PARTIAL"
            ? t("campaignDetailGoogleSheetsPartial")
            : t("campaignDetailGoogleSheetsFailed", { reason: result.error || result.status || "UNKNOWN" }),
        );
      }
      const detail = (result.worksheets || [])
        .map(item => t("campaignDetailWorksheetRows", { worksheet: item.worksheet, count: item.row_count ?? 0 })).join("; ");
      getApp().showSaved(t("campaignDetailGoogleSheetsSynced", { detail }));
    } catch (error) {
      if (error?.name !== "AbortError") getApp().showError(error);
    } finally {
      googleSheetsSyncPending = false;
      if (button) {
        button.disabled = false;
        button.textContent = t("campaignDetailGoogleSheetsSync");
      }
    }
  }

  async function handleListAction(event) {
    const button = event.target.closest("[data-campaign-creator-action]");
    if (!button) return;
    if (button.dataset.campaignCreatorAction === "edit") {
      await openEditForm(button.dataset.campaignCreatorId);
    } else if (button.dataset.campaignCreatorAction === "remove") {
      await removeRelation(button.dataset.campaignCreatorId);
    }
  }

  function listen(id, type, listener) {
    const target = element(id);
    if (target) resources.listen(target, type, listener);
  }

  function handleError(error) {
    if (error?.name !== "AbortError") getApp().showError(error);
  }

  const campaignDetailPage = {
    async load(context) {
      resources?.cleanup();
      resources = global.KOLConnectPageResources.create();
      lifecycleId += 1;
      campaignId = String(context?.campaignId || "").trim();
      campaign = null;
      relations = [];
      missingPublishLinks = [];
      missingPublishError = "";
      publicationObservations = new Map();
      publicationAnalytics = new Map();
      campaignPerformance = null;
      campaignPerformanceError = false;
      selectedObservationWindow = null;
      selectedPerformanceCreatorId = "";
      fxEditCurrency = "";
      campaignBrief = null;
      contentSubmissions = [];
      pendingSubmissionAttachments = [];
      fxRates = new Map();
      activeDetailTab = "overview";
      activePerformanceView = "overview";
      creatorEditorOpen = false;
      publicationRefreshPending = false;
      publicationCaptureCsrf = "";
      publicationCaptureRequests = new Map();
      publicationBatch = null;
      global.clearTimeout?.(publicationBatchPollTimer);
      publicationBatchPollTimer = null;
      googleSheetsSyncPending = false;
      creators = [];
      creatorsLoaded = false;
      accountCache.clear();
      closeCreatorForm();
      setActiveDetailTab("overview");
      setActivePerformanceView("overview");
      if (!campaignId) {
        setDetailState("error", t("campaignDetailMissingId"));
        return;
      }
      await loadDetail();
    },

    bind() {
      listen("campaign-detail-back", "click", () => global.KOLConnectPages.navigate("campaigns"));
      listen("campaign-detail-delete", "click", deleteCampaign);
      listen("campaign-google-sheets-sync", "click", syncGoogleSheetsReport);
      listen("campaign-detail-retry", "click", loadDetail);
      ["overview", "creators", "brief", "performance"].forEach(tab => {
        listen(`campaign-detail-tab-${tab}`, "click", () => setActiveDetailTab(tab));
      });
      ["overview", "details"].forEach(view => {
        listen(`campaign-performance-tab-${view}`, "click", () => setActivePerformanceView(view));
      });
      listen("campaign-creator-add-open", "click", openAddForm);
      listen("campaign-creator-form-cancel", "click", closeCreatorForm);
      listen("campaign-creator-form", "submit", saveRelation);
      listen("campaign-creator-id", "change", handleCreatorChange);
      listen("campaign-account-picker", "toggle", keepDisabledAccountPickerClosed);
      listen("campaign-account-picker", "click", keepDisabledAccountPickerClosed);
      listen("campaign-creator-quote-unit-amount", "input", updateStructuredQuoteTotal);
      listen("campaign-creator-quote-quantity", "input", updateStructuredQuoteTotal);
      ["campaign-creator-quote-currency", "campaign-creator-cost-currency", "campaign-creator-cost"].forEach(id => {
        listen(id, "input", updateCampaignFxPreview);
        listen(id, "change", updateCampaignFxPreview);
      });
      listen("campaign-inline-fx-save", "click", () => saveInlineFx().catch(handleError));
      [
        ["campaign-creator-quote-unit-edit-fx", "campaign-creator-quote-currency"],
        ["campaign-creator-quote-edit-fx", "campaign-creator-quote-currency"],
        ["campaign-creator-cost-edit-fx", "campaign-creator-cost-currency"],
      ].forEach(([buttonId, currencyId]) => {
        listen(buttonId, "click", () => startEditFxRate(element(buttonId)?.dataset.fxCurrency || element(currencyId)?.value));
      });
      listen("campaign-performance-creator-filter", "change", () => {
        selectedPerformanceCreatorId = element("campaign-performance-creator-filter")?.value || "";
        reloadCampaignPerformanceAnalytics().catch(handleError);
      });
      listen("content-submission-filter-creator", "change", renderSubmissions);
      listen("content-submission-filter-platform", "change", renderSubmissions);
      listen("campaign-planned-date-add", "click", handlePlannedDateClick);
      listen("campaign-planned-date-list", "click", handlePlannedDateClick);
      listen("campaign-publication-add", "click", handlePublicationClick);
      listen("campaign-publication-list", "click", handlePublicationClick);
      listen("campaign-publication-performance-list", "click", handlePublicationPerformanceClick);
      listen("campaign-publications-refresh-all", "click", refreshAllPublications);
      listen("campaign-publication-batch-pause", "click", () => publicationBatchAction("pause").catch(error => setPublicationStatus(error.message, true)));
      listen("campaign-publication-batch-resume", "click", () => publicationBatchAction("resume").catch(error => setPublicationStatus(error.message, true)));
      listen("campaign-publication-batch-cancel", "click", () => publicationBatchAction("cancel").catch(error => setPublicationStatus(error.message, true)));
      listen("campaign-publication-batch-items", "click", handlePublicationPerformanceClick);
      listen("campaign-creator-list-body", "click", handleListAction);
      listen("campaign-brief-save", "click", () => saveBrief().catch(handleError));
      listen("campaign-brief-add-block", "click", () => {
        briefBlocks.push({ block_id: "", title: "", body: "", position: briefBlocks.length + 1, attachments: [] });
        renderBriefEditor();
      });
      listen("campaign-brief-attachment-add-file", "click", () => {
        element("campaign-brief-attachment-file")?.click();
      });
      listen("content-submission-add-file", "click", () => {
        element("content-submission-file")?.click();
      });
      listen("content-submission-file", "change", () => {
        const input = element("content-submission-file");
        addPendingSubmissionFiles(input?.files).then(() => {
          if (input) input.value = "";
        }).catch(handleError);
      });
      listen("content-submission-add-link", "click", () => {
        try {
          addPendingSubmissionLink();
        } catch (error) {
          handleError(error);
        }
      });
      listen("campaign-brief-attachment-add-link", "click", () => {
        const input = element("campaign-brief-attachment-link");
        if (!isHttpUrl(input?.value)) {
          getApp().showError(new Error(t("campaignDetailInvalidLink")));
          return;
        }
        briefAttachments.push({ kind: "link", link_url: input.value.trim() });
        input.value = "";
        renderBriefEditor();
      });
      listen("campaign-brief-attachment-file", "change", () => {
        const input = element("campaign-brief-attachment-file");
        readFilesIntoAttachments(input?.files, briefAttachments).then(() => {
          if (input) input.value = "";
          renderBriefEditor();
        }).catch(handleError);
      });
      listen("campaign-brief-ai-extract", "click", () => extractBriefWithAi().catch(handleError));
      listen("campaign-performance-cpm-card", "click", () => cycleCampaignCpmWindow());
      element("campaign-performance-cpm-card")?.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          cycleCampaignCpmWindow();
        }
      });

      listen("content-submission-create", "click", () => createSubmission().catch(handleError));
      listen("content-submission-list", "click", event => reviewSubmission(event).catch(handleError));
      if (document?.addEventListener) resources.listen(document, "click", handleAccountPickerClickOutside);
    },

    unbind() {
      lifecycleId += 1;
      resources?.cleanup();
      resources = null;
      campaignController = null;
      relationsController = null;
      creatorsController = null;
      accountsController = null;
      campaignId = "";
      campaign = null;
      relations = [];
      missingPublishLinks = [];
      publicationObservations = new Map();
      publicationAnalytics = new Map();
      campaignPerformance = null;
      campaignPerformanceError = false;
      publicationRefreshPending = false;
      global.clearTimeout?.(publicationBatchPollTimer);
      publicationBatchPollTimer = null;
      publicationBatch = null;
      creators = [];
      creatorsLoaded = false;
      accountCache.clear();
      saving = false;
      deleting = false;
      googleSheetsSyncPending = false;
      closeCreatorForm();
    },
  };

  global.KOLConnectPages.registerPage("campaign-detail", campaignDetailPage);
})(window);
