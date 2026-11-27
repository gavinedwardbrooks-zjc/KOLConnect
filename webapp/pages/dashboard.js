(function registerDashboardPage(global) {
  "use strict";

  let resources = null;
  let requestController = null;
  let riskController = null;
  let analyticsController = null;
  let geographyController = null;
  let roiTrendController = null;
  let consoleCpmWindows = null;
  let mailFollowUpController = null;
  let dashboardData = null;
  let lifecycleId = 0;
  const charts = new Map();
  const CHART_COLORS = ["#e56b46", "#2f7d6d", "#e9a23b", "#5574b9", "#b65d7a", "#717171"];
  const DASHBOARD_LAYOUT_KEY = "kolconnect-dashboard-layout-v2";
  const CREATOR_PROFILE_MODULE_ID = "creator_profile_overview";
  const LEGACY_CREATOR_PROFILE_MODULE_IDS = new Set(["creator_overview", "geography"]);
  const MODULES = [
    { id: "today", labelKey: "dashboardModuleToday", descriptionKey: "dashboardModuleTodayDescription", essential: true },
    { id: "mail_follow_up", labelKey: "dashboardModuleMailFollowUp", descriptionKey: "dashboardModuleMailFollowUpDescription" },
    { id: "campaigns", labelKey: "dashboardModuleCampaigns", descriptionKey: "dashboardModuleCampaignsDescription" },
    { id: CREATOR_PROFILE_MODULE_ID, labelKey: "dashboardModuleCreatorProfileOverview", descriptionKey: "dashboardModuleCreatorProfileOverviewDescription" },
    { id: "missing_info", labelKey: "dashboardModuleMissingInfo", descriptionKey: "dashboardModuleMissingInfoDescription" },
  ];

  function defaultLayout() {
    return { version: 3, order: MODULES.map(module => module.id), visible: Object.fromEntries(MODULES.map(module => [module.id, true])) };
  }

  function normalizeLayout(saved) {
    const known = new Set(MODULES.map(module => module.id));
    const normalizeModuleId = id => {
      if (LEGACY_CREATOR_PROFILE_MODULE_IDS.has(id)) return CREATOR_PROFILE_MODULE_ID;
      return id;
    };
    const legacyIdsPresent = saved.order.some(id => LEGACY_CREATOR_PROFILE_MODULE_IDS.has(id));
    const roiLegacyPresent = saved.order.includes("roi") || Object.prototype.hasOwnProperty.call(saved.visible || {}, "roi");
    const order = [];
    saved.order.forEach(id => {
      const normalizedId = normalizeModuleId(id);
      if (normalizedId !== "today" && known.has(normalizedId) && !order.includes(normalizedId)) order.push(normalizedId);
    });
    order.unshift("today");
    MODULES.forEach(module => { if (!order.includes(module.id)) order.push(module.id); });

    const legacyVisibilityPresent = [...LEGACY_CREATOR_PROFILE_MODULE_IDS]
      .some(id => Object.prototype.hasOwnProperty.call(saved.visible, id));
    const compositeVisible = legacyIdsPresent || legacyVisibilityPresent
      ? [...LEGACY_CREATOR_PROFILE_MODULE_IDS].some(id => saved.visible[id] !== false)
      : saved.visible[CREATOR_PROFILE_MODULE_ID] !== false;
    const visibleFor = id => {
      if (Object.prototype.hasOwnProperty.call(saved.visible || {}, id)) return saved.visible[id] !== false;
      if (id === "cpm" && Object.prototype.hasOwnProperty.call(saved.visible || {}, "roi")) return saved.visible.roi !== false;
      return true;
    };
    const visible = Object.fromEntries(MODULES.map(module => [
      module.id,
      module.essential || (module.id === CREATOR_PROFILE_MODULE_ID ? compositeVisible : visibleFor(module.id)),
    ]));
    return {
      layout: { version: 3, order, visible },
      migrated: legacyIdsPresent || legacyVisibilityPresent || roiLegacyPresent || saved.version !== 3,
    };
  }

  function readLayout() {
    const fallback = defaultLayout();
    try {
      const saved = JSON.parse(global.localStorage?.getItem(DASHBOARD_LAYOUT_KEY) || "null");
      if (!saved || !Array.isArray(saved.order) || typeof saved.visible !== "object") return fallback;
      const normalized = normalizeLayout(saved);
      if (normalized.migrated) global.localStorage?.setItem(DASHBOARD_LAYOUT_KEY, JSON.stringify(normalized.layout));
      return normalized.layout;
    } catch (_) { return fallback; }
  }

  function saveLayout(layout) {
    global.localStorage?.setItem(DASHBOARD_LAYOUT_KEY, JSON.stringify(layout));
    global.dispatchEvent?.(new global.Event("kolconnect-dashboard-layout-changed"));
  }

  function applyDashboardLayout() {
    const container = element("dashboard-v2-modules");
    if (!container) return;
    const layout = readLayout();
    const byId = new Map([...container.querySelectorAll("[data-dashboard-v2-module]")].map(node => [node.dataset.dashboardV2Module, node]));
    layout.order.forEach(id => {
      const node = byId.get(id);
      if (!node) return;
      node.hidden = layout.visible[id] === false;
      container.appendChild(node);
    });
  }

  function updateLayout(mutator) {
    const layout = readLayout();
    mutator(layout);
    saveLayout(layout);
    applyDashboardLayout();
  }

  function renderCustomizationDialog() {
    const target = element("dashboard-customization-modules");
    if (!target) return;
    const layout = readLayout();
    const moduleById = new Map(MODULES.map(module => [module.id, module]));
    target.replaceChildren(...layout.order.map((id, index) => {
      const module = moduleById.get(id);
      if (!module) return null;
      const row = document.createElement("div");
      row.className = "dashboard-customization-row";
      if (layout.visible[id] === false) row.classList.add("is-muted");
      const label = document.createElement("label");
      label.className = "dashboard-customization-toggle";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = module.essential || layout.visible[id] !== false;
      input.disabled = Boolean(module.essential);
      input.dataset.dashboardVisible = id;
      const copy = document.createElement("span");
      copy.className = "dashboard-customization-copy";
      const title = document.createElement("strong");
      title.textContent = t(module.labelKey);
      const description = document.createElement("small");
      description.textContent = module.essential ? t("dashboardFixedFirst") : t(module.descriptionKey);
      copy.append(title, description);
      label.append(input, copy);
      const actions = document.createElement("div");
      actions.className = "dashboard-customization-actions";
      for (const [direction, labelText] of [[-1, t("dashboardMoveUp")], [1, t("dashboardMoveDown")]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "soft-btn compact-btn";
        button.textContent = labelText;
        button.dataset.dashboardMove = id;
        button.dataset.dashboardDirection = String(direction);
        button.disabled = module.essential || (direction < 0 ? index === 0 : index === layout.order.length - 1);
        actions.appendChild(button);
      }
      row.append(label, actions);
      return row;
    }).filter(Boolean));
  }

  function closeCustomizationDialog() {
    const dialog = element("dashboard-customization-dialog");
    if (dialog?.open) dialog.close();
  }

  function openCustomizationDialog() {
    const dialog = element("dashboard-customization-dialog");
    if (!dialog) return;
    renderCustomizationDialog();
    if (!dialog.open) dialog.showModal();
  }

  function element(id) {
    return document.getElementById(id);
  }

  function getApp() {
    if (!global.KOLConnectApp) throw new Error("KOLConnect application helpers are unavailable.");
    return global.KOLConnectApp;
  }

  function t(key, values) {
    return getApp().t?.(key, values) || global.KOLConnectI18n?.t(key, values) || key;
  }

  function formatNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "--";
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
    return value == null || value === "" ? blank : formatNumber(value);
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

  function formatTime(value) {
    return formatBeijingDisplayTime(value, value ? String(value) : "--");
  }

  function formatChange(change) {
    if (!change || !change.metric) return t("dashboardNoTrend");
    const metric = change.metric === "median_views" ? t("dashboardMedianViews") : t("dashboardFollowers");
    const direction = change.direction === "growth" ? t("dashboardGrowth") : t("dashboardDecline");
    return `${metric}${direction} ${formatCompactCount(Math.abs(Number(change.delta)))}`;
  }

  function setText(id, value) {
    const target = element(id);
    if (target) target.textContent = value;
  }

  function formatMoneyTotal(total, totalsByCurrency, unknownTotal) {
    const groups = Object.entries(totalsByCurrency || {})
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([currency, amount]) => `${currency} ${formatNumber(amount)}`);
    if (unknownTotal != null) groups.push(`${t("dashboardUnspecifiedCurrency")} ${formatNumber(unknownTotal)}`);
    return groups.length ? groups.join(" · ") : formatNumber(total);
  }

  function formatPercent(value) {
    if (value == null || value === "") return "--";
    const number = Number(value);
    return Number.isFinite(number) ? `${formatNumber(number)}%` : "--";
  }

  function setChartEmpty(id, isEmpty) {
    const target = element(id);
    if (target) target.hidden = !isEmpty;
  }

  function destroyChart(id) {
    const chart = charts.get(id);
    if (chart) chart.destroy();
    charts.delete(id);
  }

  function destroyCharts() {
    [...charts.keys()].forEach(destroyChart);
  }

  function chartRows(rows, labelField) {
    return (Array.isArray(rows) ? rows : [])
      .map(row => ({ label: String(row?.[labelField] || t("dashboardOtherUnknown")), count: Number(row?.count) || 0 }))
      .filter(row => row.count > 0);
  }

  function renderChart(id, emptyId, config, hasData) {
    destroyChart(id);
    setChartEmpty(emptyId, !hasData);
    if (!hasData || typeof global.Chart !== "function") return;
    const canvas = element(id);
    if (!canvas?.getContext) return;
    charts.set(id, new global.Chart(canvas.getContext("2d"), config));
  }

  function renderVisualizations(data) {
    const platform = chartRows(data?.platform_distribution, "platform");
    renderChart("dashboard-platform-chart", "dashboard-platform-chart-empty", {
      type: "doughnut",
      data: {
        labels: platform.map(row => row.label),
        datasets: [{ data: platform.map(row => row.count), backgroundColor: CHART_COLORS, borderWidth: 0 }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } } },
    }, platform.length > 0);

    const statuses = chartRows(data?.creator_status_distribution, "status");
    renderChart("dashboard-status-chart", "dashboard-status-chart-empty", {
      type: "bar",
      data: {
        labels: statuses.map(row => row.label),
        datasets: [{ label: t("dashboardCreatorCount"), data: statuses.map(row => row.count), backgroundColor: "#2f7d6d", borderRadius: 6 }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { grid: { display: false } } },
      },
    }, statuses.length > 0);

    const trend = (Array.isArray(data?.creator_growth_trend) ? data.creator_growth_trend : [])
      .filter(row => typeof row?.date === "string")
      .map(row => ({ date: row.date, count: Number(row.count) || 0 }));
    renderChart("dashboard-growth-chart", "dashboard-growth-chart-empty", {
      type: "line",
      data: {
        labels: trend.map(row => row.date.slice(5)),
        datasets: [{ label: t("dashboardNewCreators"), data: trend.map(row => row.count), borderColor: "#e56b46", backgroundColor: "rgba(229, 107, 70, 0.16)", fill: true, tension: 0.32, pointRadius: 2 }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { grid: { display: false }, ticks: { maxTicksLimit: 6 } } },
      },
    }, trend.some(row => row.count > 0));
  }

  function renderCreatorList(id, records, emptyText, reasonForRecord) {
    const target = element(id);
    if (!target) return;
    target.replaceChildren();
    const values = Array.isArray(records) ? records : [];
    if (!values.length) {
      const empty = document.createElement("p");
      empty.className = "dashboard-empty";
      empty.textContent = emptyText;
      target.appendChild(empty);
      return;
    }

    values.forEach(record => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "dashboard-list-item";
      const creatorId = record.creator_id || record.analysis_id;
      if (creatorId) item.dataset.dashboardCreatorId = String(creatorId);
      const campaignId = record.campaign_id;
      if (campaignId) item.dataset.dashboardCampaignId = String(campaignId);

      const title = document.createElement("strong");
      title.textContent = record.creator_name || t("dashboardUnnamedCreator");
      const detail = document.createElement("span");
      detail.textContent = `${record.platform || "--"} · ${reasonForRecord(record)}`;
      item.append(title, detail);
      target.appendChild(item);
    });
  }

  function renderDashboard(data) {
    const overview = data?.overview || {};
    const health = data?.creator_health || {};
    const cooperation = data?.cooperation_performance || {};
    const actionItems = data?.action_items || {};

    setText("dashboard-total-creators", formatNumber(overview.total_creators));
    setText("dashboard-new-creators", formatNumber(overview.new_creators_7d));
    setText("dashboard-discovered", formatNumber(overview.discovered_count));
    setText("dashboard-cooperating", formatNumber(overview.cooperating_count));
    setText("dashboard-spend", formatMoneyTotal(
      overview.cooperation_spend,
      overview.cooperation_spend_by_currency,
      overview.cooperation_spend_unknown_currency,
    ));
    setText("dashboard-average-roi", formatCpmValue(consoleCpmWindows, "24h"));
    setText("dashboard-campaigns", formatNumber(cooperation.total_campaigns));
    setText("dashboard-total-cost", formatMoneyTotal(
      cooperation.total_cost,
      cooperation.cost_totals_by_currency,
      cooperation.cost_unknown_currency_total,
    ));
    setText("dashboard-total-views", formatCompactCount(cooperation.total_views));
    setText("dashboard-cooperation-cpm", formatCpmValue(consoleCpmWindows, "24h"));
    renderHealthSummary(data?.health_summary);
    renderV2Dashboard(data);

    renderCreatorList("dashboard-rising-creators", health.rising_creators, t("dashboardNoRisingCreators"), record => formatChange(record.change));
    renderCreatorList("dashboard-falling-creators", health.falling_creators, t("dashboardNoFallingCreators"), record => formatChange(record.change));
    renderCreatorList("dashboard-expired-creators", health.expired_creators, t("dashboardNoExpiredData"), record => t("dashboardRecentAnalysis", { time: formatTime(record.last_analysis_time) }));
    renderCreatorList("dashboard-action-expired", actionItems.expired_creators, t("dashboardNoDataToUpdate"), record => t("dashboardExpiredDays", { days: record.freshness?.days ?? "--" }));
    renderCreatorList("dashboard-pending-contact", actionItems.pending_contact, t("dashboardNoPendingContact"), () => t("dashboardPendingContactStatus"));
    renderCreatorList("dashboard-incomplete-cooperations", actionItems.incomplete_cooperations, t("dashboardNoReviewItems"), record => t("dashboardCampaignLabel", { campaign: record.campaign || t("dashboardUnnamedCampaign") }));
    renderCreatorList("dashboard-top-creators", cooperation.top_creators, t("dashboardNoCooperationData"), record => {
      return t("dashboardCampaignSummary", { count: record.campaign_count || 0, roi: t("cpmSeePerformancePanel") });
    });
    renderVisualizations(data);
  }

  function readableHomepage(record) {
    const rawUrl = String(record?.profile_url || "").trim();
    if (!rawUrl) return t("dashboardHomepageUnavailable");
    try {
      const url = new URL(rawUrl);
      const host = url.hostname.replace(/^www\./i, "");
      const path = url.pathname.replace(/\/$/, "");
      return `${host}${path}` || host;
    } catch (_) {
      return rawUrl;
    }
  }

  function appendEmpty(target, text) {
    const empty = document.createElement("p");
    empty.className = "dashboard-empty";
    empty.textContent = text;
    target.appendChild(empty);
  }

  const PENDING_DISMISSALS_KEY = "kolconnect.dashboardPendingDismissals.v1";

  function pendingItemKey(record) {
    return [record?.type || "", record?.campaign_creator_id || "", record?.submission_id || "", record?.due_date || "", record?.next_action || ""].join("|");
  }

  function loadPendingDismissals() {
    try {
      const raw = JSON.parse(localStorage.getItem(PENDING_DISMISSALS_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch (_error) {
      return {};
    }
  }

  function savePendingDismissal(record, status) {
    const stored = loadPendingDismissals();
    stored[pendingItemKey(record)] = { status, at: new Date().toISOString() };
    localStorage.setItem(PENDING_DISMISSALS_KEY, JSON.stringify(stored));
  }

  function isPendingDismissed(record, stored = loadPendingDismissals()) {
    return Boolean(stored[pendingItemKey(record)]);
  }

  function renderV2Today(actionCenter) {
    const target = element("dashboard-v2-today-list");
    if (!target) return;
    target.replaceChildren();
    const stored = loadPendingDismissals();
    const items = (Array.isArray(actionCenter?.items) ? actionCenter.items : []).filter(record => !isPendingDismissed(record, stored)).slice(0, 6);
    if (!items.length) {
      appendEmpty(target, t("dashboardNoNextActions"));
      return;
    }
    const contentTypes = {
      script: "dashboardActionContentScript",
      copy: "dashboardActionContentCopy",
      video_draft: "dashboardActionContentVideoDraft",
      other: "dashboardActionContentOther",
    };
    items.forEach(record => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "dashboard-v2-action-item";
      const campaignId = String(record?.campaign_id || "").trim();
      if (campaignId) item.dataset.dashboardCampaignId = campaignId;
      else item.disabled = true;
      const label = document.createElement("span");
      const title = document.createElement("strong");
      const detail = document.createElement("small");
      const context = [record?.creator_name || t("dashboardUnnamedCreator"), record?.campaign_name || t("dashboardUnnamedCampaign")];
      if (record?.type === "due_action") {
        label.textContent = record.priority === "overdue" ? t("dashboardActionOverdue") : t("dashboardActionDueToday");
        if (record.need_my_decision) label.textContent += ` · ${t("dashboardActionNeedDecision")}`;
        title.textContent = record.next_action || t("dashboardActionDueToday");
      } else if (record?.type === "need_my_decision") {
        label.textContent = t("dashboardActionNeedDecision");
        title.textContent = t("dashboardActionNeedDecision");
        if (record.next_action) context.push(record.next_action);
      } else if (record?.type === "content_review") {
        label.textContent = t("dashboardActionContentReview");
        title.textContent = t("dashboardActionContentReview");
        if (contentTypes[record.content_type]) context.push(t(contentTypes[record.content_type]));
      } else {
        return;
      }
      detail.textContent = context.join(" · ");
      const actions = document.createElement("span");
      actions.className = "dashboard-v2-action-controls";
      const done = document.createElement("button");
      done.type = "button";
      done.className = "soft-btn compact-btn";
      done.textContent = t("dashboardActionMarkDone");
      done.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        savePendingDismissal(record, "done");
        renderV2Today(actionCenter);
      });
      const ignored = document.createElement("button");
      ignored.type = "button";
      ignored.className = "soft-btn compact-btn";
      ignored.textContent = t("dashboardActionMarkIgnored");
      ignored.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        savePendingDismissal(record, "ignored");
        renderV2Today(actionCenter);
      });
      actions.append(done, ignored);
      item.append(label, title, detail, actions);
      target.appendChild(item);
    });
  }

  function renderV2Campaigns(campaigns) {
    const target = element("dashboard-v2-campaign-list");
    if (!target) return;
    target.replaceChildren();
    const rows = Array.isArray(campaigns) ? campaigns.slice(0, 6) : [];
    if (!rows.length) {
      appendEmpty(target, t("dashboardNoCampaigns"));
      return;
    }
    rows.forEach(campaign => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "dashboard-v2-campaign-item";
      item.dataset.dashboardCampaignId = String(campaign.campaign_id || "");
      const title = document.createElement("strong");
      title.textContent = campaign.name || t("dashboardUnnamedCampaign");
      const detail = document.createElement("span");
      detail.textContent = t("dashboardCampaignProgress", {
        status: campaign.status || "--",
        creators: formatNumber(campaign.creator_count),
        published: formatNumber(campaign.published_count),
        cpm: formatCpmValue(campaign.cpm_windows, "3d"),
      });
      item.append(title, detail);
      target.appendChild(item);
    });
  }

  function renderV2PlatformAccounts(rows) {
    const target = element("dashboard-v2-platform-list");
    if (!target) return;
    target.replaceChildren();
    const values = Array.isArray(rows) ? rows : [];
    if (!values.length) {
      appendEmpty(target, t("dashboardNoPlatformAccounts"));
      return;
    }
    values.forEach(row => {
      const item = document.createElement("div");
      item.className = "dashboard-v2-platform-row";
      const platform = document.createElement("span");
      platform.textContent = row.platform || t("dashboardOtherPlatform");
      const count = document.createElement("strong");
      count.textContent = t("dashboardAccountCount", { count: formatNumber(row.count) });
      item.append(platform, count);
      target.appendChild(item);
    });
  }

  function renderMailFollowUp(data, failed = false) {
    const groups = Array.isArray(data?.groups) ? data.groups : [];
    const actionable = failed ? [] : groups.filter(group => group?.actionability === "normal");
    const counts = { me: 0, creator: 0, unknown: 0 };
    actionable.forEach(group => {
      if (Object.hasOwn(counts, group.waiting_for)) counts[group.waiting_for] += 1;
    });
    setText("dashboard-v2-mail-waiting-me", failed ? "--" : formatNumber(counts.me));
    setText("dashboard-v2-mail-waiting-creator", failed ? "--" : formatNumber(counts.creator));
    setText("dashboard-v2-mail-waiting-unknown", failed ? "--" : formatNumber(counts.unknown));
    setText("dashboard-v2-mail-actionable-total", failed ? "--" : formatNumber(actionable.length));

    const target = element("dashboard-v2-mail-followup-list");
    if (target) {
      target.replaceChildren(...actionable.slice(0, 3).map(group => {
        const row = document.createElement("div");
        row.className = "dashboard-v2-mail-item";
        const name = document.createElement("strong");
        name.textContent = String(group.creator_name || "").trim() || t("dashboardUnnamedCreator");
        const email = document.createElement("span");
        email.textContent = String(group.correspondent_email || "").trim() || "—";
        const state = document.createElement("small");
        state.textContent = ({ me: t("mailFollowupWaitingMe"), creator: t("mailFollowupWaitingCreator"), unknown: t("mailFollowupWaitingUnknown") })[group.waiting_for] || t("mailFollowupWaitingUnknown");
        row.append(name, email, state);
        return row;
      }));
    }
    const empty = element("dashboard-v2-mail-followup-empty");
    if (empty) empty.hidden = failed || actionable.length !== 0;
    const error = element("dashboard-v2-mail-followup-error");
    if (error) error.hidden = !failed;
  }

  function renderV2Dashboard(data) {
    const snapshot = data?.dashboard_v2 || {};
    const overview = data?.overview || {};
    const missing = snapshot.missing || {};
    setText("dashboard-v2-creator-count", formatNumber(snapshot.creator_count));
    setText("dashboard-v2-account-count", formatNumber(snapshot.account_count));
    setText("dashboard-v2-campaign-count", formatNumber((snapshot.campaigns || []).length));
    setText("dashboard-v2-spend", formatMoneyTotal(overview.cooperation_spend, overview.cooperation_spend_by_currency, overview.cooperation_spend_unknown_currency));
    setText("dashboard-v2-missing-email", formatNumber((missing.email_accounts || []).length));
    setText("dashboard-v2-missing-country", formatNumber((missing.country_creators || []).length));
    setText("dashboard-v2-missing-language", formatNumber((missing.language_creators || []).length));
    setText("dashboard-v2-missing-content-type", formatNumber((missing.content_type_creators || []).length));
    renderV2Today(data?.action_center);
    renderV2Campaigns(snapshot.campaigns);
    renderV2PlatformAccounts(snapshot.platform_accounts);
  }

  function renderDrawerRows() {
    const state = global.__kolconnectDashboardV2Drawer;
    const target = element("dashboard-v2-drawer-list");
    const query = String(element("dashboard-v2-drawer-search")?.value || "").trim().toLocaleLowerCase();
    if (!state || !target) return;
    target.replaceChildren();
    const rows = state.rows.filter(row => [row.creator_name, row.platform, row.username, row.profile_url, row.country, row.language]
      .some(value => String(value || "").toLocaleLowerCase().includes(query)));
    setText("dashboard-v2-drawer-count", t("dashboardDrawerCount", { count: formatNumber(rows.length), unit: state.unit }));
    if (!rows.length) {
      appendEmpty(target, t("dashboardNoSearchMatches"));
      return;
    }
    rows.forEach(row => {
      const item = document.createElement("article");
      item.className = "dashboard-v2-drawer-item";
      const title = document.createElement("strong");
      title.textContent = row.creator_name || t("dashboardUnnamedCreator");
      const account = document.createElement("span");
      account.textContent = [row.platform, row.username ? `@${row.username.replace(/^@/, "")}` : ""].filter(Boolean).join(" · ") || t("dashboardAccountUnavailable");
      const context = document.createElement("small");
      context.textContent = [row.country, row.language].filter(Boolean).join(" · ") || t("dashboardCountryLanguageMissing");
      const actions = document.createElement("div");
      actions.className = "dashboard-v2-drawer-item-actions";
      if (row.profile_url) {
        const link = document.createElement("a");
        link.href = row.profile_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = readableHomepage(row);
        actions.appendChild(link);
      }
      const view = document.createElement("button");
      view.type = "button";
      view.className = "text-btn";
      view.textContent = t("dashboardViewCreator");
      view.dataset.dashboardCreatorId = String(row.creator_id || "");
      actions.appendChild(view);
      item.append(title, account, context, actions);
      target.appendChild(item);
    });
  }

  function openDrawer(kind) {
    const snapshot = dashboardData?.dashboard_v2 || {};
    const missing = snapshot.missing || {};
    const configurations = {
      "missing-email": { title: t("dashboardMissingEmailAccounts"), rows: missing.email_accounts || [], unit: t("dashboardAccountUnit"), primary: t("dashboardBulkFillEmail") },
      "missing-country": { title: t("dashboardMissingCountryCreators"), rows: missing.country_creators || [], unit: t("dashboardCreatorUnit") },
      "missing-language": { title: t("dashboardMissingLanguageCreators"), rows: missing.language_creators || [], unit: t("dashboardCreatorUnit") },
      "missing-content-type": { title: t("dashboardMissingContentTypeCreators"), rows: missing.content_type_creators || [], unit: t("dashboardCreatorUnit") },
    };
    const config = configurations[kind];
    if (!config) return;
    global.__kolconnectDashboardV2Drawer = config;
    setText("dashboard-v2-drawer-title", config.title);
    const search = element("dashboard-v2-drawer-search");
    if (search) search.value = "";
    const primary = element("dashboard-v2-drawer-primary");
    if (primary) {
      primary.hidden = !config.primary;
      primary.textContent = config.primary || "";
      primary.dataset.dashboardV2DrawerPrimary = kind;
    }
    const drawer = element("dashboard-v2-drawer");
    if (drawer) drawer.hidden = false;
    renderDrawerRows();
    search?.focus();
  }

  function closeDrawer() {
    const drawer = element("dashboard-v2-drawer");
    if (drawer) drawer.hidden = true;
    global.__kolconnectDashboardV2Drawer = null;
  }

  function renderHealthSummary(summary) {
    const total = Number(summary?.total);
    const hasHealthData = Number.isFinite(total) && total > 0;
    const healthy = Number(summary?.healthy) || 0;
    const warning = Number(summary?.warning) || 0;
    const critical = Number(summary?.critical) || 0;
    const score = Number(summary?.score);
    setText("dashboard-health-score", hasHealthData && Number.isFinite(score) ? formatNumber(score) : "--");
    const emptyState = element("dashboard-health-empty");
    if (emptyState) emptyState.hidden = hasHealthData;
    setText("dashboard-health-healthy", formatNumber(healthy));
    setText("dashboard-health-warning", formatNumber(warning));
    setText("dashboard-health-critical", formatNumber(critical));
    const distribution = [
      ["dashboard-health-healthy-bar", healthy],
      ["dashboard-health-warning-bar", warning],
      ["dashboard-health-critical-bar", critical],
    ];
    distribution.forEach(([id, count]) => {
      const bar = element(id);
      if (bar) bar.style.width = hasHealthData ? `${Math.max(0, count) / total * 100}%` : "0%";
    });
  }

  function renderRiskSummary(data, failed = false) {
    const summary = data?.summary || {};
    setText("dashboard-risk-high", failed ? "--" : formatNumber(summary.high || 0));
    setText("dashboard-risk-medium", failed ? "--" : formatNumber(summary.medium || 0));
    setText("dashboard-risk-low", failed ? "--" : formatNumber(summary.low || 0));
    const error = element("dashboard-risk-error");
    if (error) error.hidden = !failed;
  }

  function renderPlatformAnalytics(data, failed = false) {
    const rows = Array.isArray(data?.platforms) ? data.platforms : [];
    const byPlatform = new Map(rows.map(row => [String(row?.platform || ""), row]));
    const labels = { tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube" };
    const chartRows = [];
    Object.entries(labels).forEach(([platform, label]) => {
      const row = byPlatform.get(platform) || {};
      setText(`platform-${platform}-creators`, formatNumber(row.creator_count || 0));
      setText(`platform-${platform}-followers-median`, row.followers_median == null ? "--" : formatCompactCount(row.followers_median));
      setText(`platform-${platform}-followers-average`, row.followers_average == null ? "--" : formatCompactCount(row.followers_average));
      setText(`platform-${platform}-relations`, formatNumber(row.campaign_creator_count || 0));
      setText(`platform-${platform}-publish-rate`, formatPercent(row.publish_rate));
      setText(`platform-${platform}-views`, row.views_total == null ? "--" : formatCompactCount(row.views_total));
      setText(`platform-${platform}-likes`, row.likes_total == null ? "--" : formatExactCount(row.likes_total));
      setText(`platform-${platform}-comments`, row.comments_total == null ? "--" : formatExactCount(row.comments_total));
      setText(`platform-${platform}-engagement`, formatPercent(row.visible_engagement_rate));
      setText(`platform-${platform}-cost`, formatMoneyTotal(
        row.cost_total,
        row.cost_totals_by_currency,
        row.cost_unknown_currency_total,
      ));
      setText(`platform-${platform}-cpm`, "—");
      chartRows.push({ label, row });
    });

    const hasChartData = chartRows.some(({ row }) =>
      Number(row.creator_count) > 0 || Number(row.campaign_creator_count) > 0
    );
    renderChart("dashboard-platform-analytics-chart", "dashboard-platform-analytics-empty", {
      type: "bar",
      data: {
        labels: chartRows.map(item => item.label),
        datasets: [
          { label: t("dashboardCreatorChart"), data: chartRows.map(item => Number(item.row.creator_count) || 0), backgroundColor: "#2f7d6d", borderRadius: 5 },
          { label: t("dashboardCooperationChart"), data: chartRows.map(item => Number(item.row.campaign_creator_count) || 0), backgroundColor: "#5574b9", borderRadius: 5 },
          { label: t("dashboardPublishedChart"), data: chartRows.map(item => Number(item.row.published_count) || 0), backgroundColor: "#e56b46", borderRadius: 5 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: "bottom" } },
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { grid: { display: false } } },
      },
    }, hasChartData);
    const error = element("dashboard-platform-analytics-error");
    if (error) error.hidden = !failed;
  }

  function renderRanking(id, rows, includeActive) {
    const target = element(id);
    if (!target) return;
    target.replaceChildren();
    const values = Array.isArray(rows) ? rows : [];
    if (!values.length) {
      const empty = document.createElement("p");
      empty.className = "dashboard-empty";
      empty.textContent = t("dashboardNoData");
      target.appendChild(empty);
      return;
    }
    values.forEach(row => {
      const item = document.createElement("div");
      item.className = "dashboard-ranking-row";
      const label = document.createElement("span");
      label.textContent = String(row?.name || t("dashboardUnknown"));
      const value = document.createElement("strong");
      value.textContent = formatNumber(row?.creator_count || 0);
      item.appendChild(label);
      item.appendChild(value);
      if (includeActive) {
        const active = document.createElement("small");
        active.textContent = t("dashboardActiveCreators", { count: formatNumber(row?.active_creator_count || 0) });
        item.appendChild(active);
      }
      target.appendChild(item);
    });
  }

  function renderGeographyAnalytics(data, failed = false) {
    renderRanking("dashboard-country-list", data?.countries, true);
    renderRanking("dashboard-language-list", data?.languages, false);
    renderRanking("dashboard-v2-country-list", data?.countries, true);
    renderRanking("dashboard-v2-language-list", data?.languages, false);
    const error = element("dashboard-geography-error");
    if (error) error.hidden = !failed;
  }

  function formatCpmValue(windows, id) {
    const row = windows?.[id] || {};
    if (row.cpm != null && row.cpm !== "") return formatNumber(row.cpm);
    const parts = Object.entries(row.by_currency || {}).map(([currency, item]) => (
      item?.cpm == null ? `${currency} —` : `${currency} ${formatNumber(item.cpm)}`
    ));
    return parts.length ? parts.join(" · ") : "—";
  }

  function renderConsoleCpm(data, failed = false) {
    const windows = data?.cpm_windows || {};
    consoleCpmWindows = windows;
    setText("dashboard-cpm-12h", formatCpmValue(windows, "12h"));
    setText("dashboard-cpm-24h", formatCpmValue(windows, "24h"));
    setText("dashboard-cpm-3d", formatCpmValue(windows, "3d"));
    setText("dashboard-v2-cpm-latest", formatCpmValue(windows, "24h"));
    setText("dashboard-cpm-legacy-latest", formatCpmValue(windows, "24h"));
    const note = element("dashboard-cpm-note");
    if (note) {
      const mixed = Object.values(windows).some(row => row?.reason === "MIXED_CURRENCY");
      note.textContent = failed ? t("cpmUnavailable") : (mixed ? t("cpmMixedCurrency") : "");
    }
    const error = element("dashboard-cpm-error");
    if (error) error.hidden = !failed;
    setText("dashboard-average-roi", formatCpmValue(windows, "24h"));
    setText("dashboard-cooperation-cpm", formatCpmValue(windows, "24h"));
  }

  function renderRecordedRoiTrend(data, failed = false) {
    renderConsoleCpm(data, failed);
  }

  function isCurrentLifecycle(expectedLifecycle, controller) {
    return Boolean(
      resources
      && !resources.disposed
      && expectedLifecycle === lifecycleId
      && !controller.signal.aborted,
    );
  }

  async function loadDashboard() {
    if (!resources) return;
    const expectedLifecycle = lifecycleId;
    requestController?.abort();
    const controller = resources.createAbortController();
    requestController = controller;

    try {
      const data = await global.KOLConnectAPI.get("/api/dashboard", { signal: controller.signal });
      if (!isCurrentLifecycle(expectedLifecycle, controller)) return;
      dashboardData = data;
      renderDashboard(dashboardData);
    } catch (error) {
      if (error?.name === "AbortError" || !isCurrentLifecycle(expectedLifecycle, controller)) return;
      getApp().showError(error);
    } finally {
      if (requestController === controller) requestController = null;
    }
  }

  async function loadRisks() {
    if (!resources) return;
    const expectedLifecycle = lifecycleId;
    riskController?.abort();
    const controller = resources.createAbortController();
    riskController = controller;
    try {
      const data = await global.KOLConnectAPI.get("/api/risks", { signal: controller.signal });
      if (!isCurrentLifecycle(expectedLifecycle, controller)) return;
      renderRiskSummary(data);
    } catch (error) {
      if (error?.name !== "AbortError" && isCurrentLifecycle(expectedLifecycle, controller)) {
        renderRiskSummary(null, true);
      }
    } finally {
      if (riskController === controller) riskController = null;
    }
  }

  async function loadPlatformAnalytics() {
    if (!resources) return;
    const expectedLifecycle = lifecycleId;
    analyticsController?.abort();
    const controller = resources.createAbortController();
    analyticsController = controller;
    try {
      const data = await global.KOLConnectAPI.get("/api/analytics/platforms", { signal: controller.signal });
      if (!isCurrentLifecycle(expectedLifecycle, controller)) return;
      renderPlatformAnalytics(data);
    } catch (error) {
      if (error?.name !== "AbortError" && isCurrentLifecycle(expectedLifecycle, controller)) {
        renderPlatformAnalytics(null, true);
      }
    } finally {
      if (analyticsController === controller) analyticsController = null;
    }
  }

  async function loadGeographyAnalytics() {
    if (!resources) return;
    const expectedLifecycle = lifecycleId;
    geographyController?.abort();
    const controller = resources.createAbortController();
    geographyController = controller;
    try {
      const data = await global.KOLConnectAPI.get("/api/analytics/geography", { signal: controller.signal });
      if (!isCurrentLifecycle(expectedLifecycle, controller)) return;
      renderGeographyAnalytics(data);
    } catch (error) {
      if (error?.name !== "AbortError" && isCurrentLifecycle(expectedLifecycle, controller)) {
        renderGeographyAnalytics(null, true);
      }
    } finally {
      if (geographyController === controller) geographyController = null;
    }
  }

  async function loadRecordedRoiTrend() {
    if (!resources) return;
    const expectedLifecycle = lifecycleId;
    roiTrendController?.abort();
    const controller = resources.createAbortController();
    roiTrendController = controller;
    try {
      const data = await global.KOLConnectAPI.get("/api/analytics/cpm", { signal: controller.signal });
      if (!isCurrentLifecycle(expectedLifecycle, controller)) return;
      renderRecordedRoiTrend(data);
    } catch (error) {
      if (error?.name !== "AbortError" && isCurrentLifecycle(expectedLifecycle, controller)) {
        renderRecordedRoiTrend(null, true);
      }
    } finally {
      if (roiTrendController === controller) roiTrendController = null;
    }
  }

  async function loadMailFollowUp() {
    if (!resources) return;
    const expectedLifecycle = lifecycleId;
    mailFollowUpController?.abort();
    const controller = resources.createAbortController();
    mailFollowUpController = controller;
    try {
      const data = await global.KOLConnectAPI.get("/api/mail/follow-up", { signal: controller.signal });
      if (!isCurrentLifecycle(expectedLifecycle, controller)) return;
      renderMailFollowUp(data);
    } catch (error) {
      if (error?.name !== "AbortError" && isCurrentLifecycle(expectedLifecycle, controller)) renderMailFollowUp(null, true);
    } finally {
      if (mailFollowUpController === controller) mailFollowUpController = null;
    }
  }

  function handleDashboardClick(event) {
    const drawerClose = event.target.closest?.("[data-dashboard-v2-drawer-close]");
    if (drawerClose) {
      closeDrawer();
      return;
    }
    const customization = event.target.closest?.("#dashboard-v2-customize");
    if (customization) {
      openCustomizationDialog();
      return;
    }
    const open = event.target.closest?.("[data-dashboard-v2-open]")?.dataset.dashboardV2Open;
    if (open?.startsWith("missing-")) {
      openDrawer(open);
      return;
    }
    if (open === "campaigns" || open === "spend") {
      getApp().navigate("campaigns").catch(getApp().showError);
      return;
    }
    if (open === "creators") {
      getApp().navigate("creator-library", { viewMode: "card" }).catch(getApp().showError);
      return;
    }
    if (open === "accounts") {
      getApp().navigate("creator-library", { viewMode: "table" }).catch(getApp().showError);
      return;
    }
    if (open === "mail-follow-up") {
      getApp().navigate("mail-follow-up").catch(getApp().showError);
      return;
    }
    const primary = event.target.closest?.("[data-dashboard-v2-drawer-primary]");
    if (primary?.dataset.dashboardV2DrawerPrimary === "missing-email") {
      getApp().navigate("scrape").then(() => {
        const source = document.querySelector('input[name="email-source"][value="creator_library"]');
        if (!source) return;
        source.checked = true;
        source.dispatchEvent(new Event("change", { bubbles: true }));
      }).catch(getApp().showError);
      closeDrawer();
      return;
    }
    const campaignItem = event.target.closest?.("[data-dashboard-campaign-id]");
    const campaignId = campaignItem?.dataset.dashboardCampaignId;
    if (campaignId) {
      getApp().navigate("campaign-detail", { campaignId }).catch(getApp().showError);
      return;
    }
    const item = event.target.closest?.("[data-dashboard-creator-id]");
    const creatorId = item?.dataset.dashboardCreatorId;
    if (!creatorId) return;
    getApp().navigate("creator-library-detail", { creatorId }).catch(getApp().showError);
  }

  const page = {
    async load() {
      resources?.cleanup();
      destroyCharts();
      resources = global.KOLConnectPageResources.create();
      lifecycleId += 1;
      dashboardData = null;
      closeDrawer();
      applyDashboardLayout();
      await Promise.all([
        loadDashboard(), loadRisks(), loadPlatformAnalytics(),
        loadGeographyAnalytics(), loadMailFollowUp(),
      ]);
    },

    bind() {
      if (!resources || resources.disposed) return;
      resources.listen(element("dashboard-refresh"), "click", () => Promise.all([
        loadDashboard(), loadPlatformAnalytics(), loadGeographyAnalytics(), loadMailFollowUp(),
      ]));
      resources.listen(document.querySelector('.page[data-page="dashboard"]'), "click", handleDashboardClick);
      resources.listen(element("dashboard-v2-drawer"), "click", handleDashboardClick);
      resources.listen(element("dashboard-v2-drawer-search"), "input", renderDrawerRows);
      resources.listen(element("dashboard-customization-modules"), "change", event => {
        const id = event.target?.dataset?.dashboardVisible;
        if (!id || MODULES.find(module => module.id === id)?.essential) return;
        updateLayout(layout => { layout.visible[id] = event.target.checked; });
        renderCustomizationDialog();
      });
      resources.listen(element("dashboard-customization-modules"), "click", event => {
        const button = event.target?.closest?.("[data-dashboard-move]");
        if (!button) return;
        const id = button.dataset.dashboardMove;
        const direction = Number(button.dataset.dashboardDirection);
        updateLayout(layout => {
          const index = layout.order.indexOf(id);
          const next = index + direction;
          if (id !== "today" && index >= 0 && next > 0 && next < layout.order.length) {
            [layout.order[index], layout.order[next]] = [layout.order[next], layout.order[index]];
          }
        });
        renderCustomizationDialog();
      });
      resources.listen(element("dashboard-customization-reset"), "click", () => {
        saveLayout(defaultLayout());
        applyDashboardLayout();
        renderCustomizationDialog();
      });
      resources.listen(element("dashboard-customization-done"), "click", closeCustomizationDialog);
      resources.listen(element("dashboard-customization-close"), "click", closeCustomizationDialog);
      resources.listen(element("dashboard-customization-dialog"), "click", event => {
        if (event.target === event.currentTarget) closeCustomizationDialog();
      });
    },

    unbind() {
      lifecycleId += 1;
      requestController?.abort();
      requestController = null;
      riskController?.abort();
      riskController = null;
      analyticsController?.abort();
      analyticsController = null;
      geographyController?.abort();
      geographyController = null;
      roiTrendController?.abort();
      roiTrendController = null;
      mailFollowUpController?.abort();
      mailFollowUpController = null;
      resources?.cleanup();
      resources = null;
      dashboardData = null;
      closeDrawer();
      applyDashboardLayout();
      destroyCharts();
    },
  };

  global.KOLConnectPages.registerPage("dashboard", page);
  global.KOLConnectDashboardPreferences = {
    modules: () => MODULES.map(module => ({
      ...module,
      label: t(module.labelKey),
      description: t(module.descriptionKey),
    })),
    get: readLayout,
    setVisible(id, visible) { updateLayout(layout => { if (layout.visible[id] !== undefined && !MODULES.find(module => module.id === id)?.essential) layout.visible[id] = Boolean(visible); }); },
    move(id, direction) { updateLayout(layout => {
      if (id === "today") return;
      const index = layout.order.indexOf(id);
      const next = index + direction;
      if (index >= 0 && next > 0 && next < layout.order.length) [layout.order[index], layout.order[next]] = [layout.order[next], layout.order[index]];
    }); },
    reset() { saveLayout(defaultLayout()); applyDashboardLayout(); },
    apply: applyDashboardLayout,
  };
})(window);
