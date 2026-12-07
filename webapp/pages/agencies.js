(function registerAgencyPages(global) {
  "use strict";

  let listResources = null;
  let listController = null;
  let detailResources = null;
  let detailController = null;
  let agencies = [];
  let activeAgencyId = "";
  let activeAgency = null;
  let activeContacts = [];
  let activeCreators = [];
  let listLifecycle = 0;
  let detailLifecycle = 0;
  let detailMode = "view";
  let requestedDetailMode = "view";
  let linkModalSelected = new Set();
  let linkModalResults = [];
  let linkSearchRequest = 0;
  let linkSubmitting = false;

  function element(id) {
    return document.getElementById(id);
  }

  function app() {
    if (!global.KOLConnectApp) throw new Error("KOLConnect application helpers are unavailable.");
    return global.KOLConnectApp;
  }

  function t(key, values) {
    return app().t?.(key, values) || global.KOLConnectI18n?.t(key, values) || key;
  }

  function text(value, fallback = "--") {
    const normalized = String(value ?? "").trim();
    return normalized || fallback;
  }

  function count(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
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

  function formatDate(value) {
    return formatBeijingDisplayTime(value, value ? String(value) : "--");
  }

  function createCell(value, className = "") {
    const cell = document.createElement("td");
    if (className) cell.className = className;
    cell.textContent = value;
    return cell;
  }

  function createLink(label, dataset) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mini-btn";
    Object.assign(button.dataset, dataset);
    button.textContent = label;
    return button;
  }

  function setListState(state, message = "") {
    element("agency-list-loading").hidden = state !== "loading";
    element("agency-list-error").hidden = state !== "error";
    element("agency-list-error").style.display = state === "error" ? "" : "none";
    element("agency-list-error-message").textContent = message;
    element("agency-list-empty").hidden = state !== "empty";
    element("agency-list-table-wrap").hidden = state !== "loaded";
  }

  function renderAgencyList() {
    const body = element("agency-list-body");
    body.replaceChildren();
    const creatorTotal = agencies.reduce((total, agency) => total + count(agency.creator_count), 0);
    const contactTotal = agencies.reduce((total, agency) => total + count(agency.contact_count), 0);
    element("agency-overview-total").textContent = String(agencies.length);
    element("agency-overview-creators").textContent = String(creatorTotal);
    element("agency-overview-contacts").textContent = String(contactTotal);
    element("agency-list-count").textContent = t("agencyCount", {
      count: agencies.length,
      pluralY: agencies.length === 1 ? "y" : "ies",
    });

    if (!agencies.length) {
      setListState("empty");
      return;
    }

    agencies.forEach(agency => {
      const row = document.createElement("tr");
      const agencyId = String(agency.agency_id || "");
      row.dataset.agencyId = agencyId;
      row.appendChild(createCell(text(agency.name), "agency-name-cell"));
      row.appendChild(createCell(text(agency.country)));
      const contactCount = count(agency.contact_count);
      const creatorCount = count(agency.creator_count);
      row.appendChild(createCell(t("agencyContacts", { count: contactCount, plural: contactCount === 1 ? "" : "s" })));
      row.appendChild(createCell(t("agencyCreators", { count: creatorCount, plural: creatorCount === 1 ? "" : "s" })));
      row.appendChild(createCell(formatDate(agency.updated_at || agency.created_at)));
      const action = document.createElement("td");
      const actions = document.createElement("div");
      actions.className = "agency-row-actions";
      actions.appendChild(createLink(global.KOLConnectI18n?.text("查看") || "查看", { agencyDetailId: agencyId }));
      actions.appendChild(createLink(global.KOLConnectI18n?.text("编辑") || "编辑", { agencyEditId: agencyId }));
      const more = document.createElement("details");
      more.className = "task-card-more";
      const summary = document.createElement("summary");
      summary.textContent = t("agencyMore");
      const moreActions = document.createElement("div");
      moreActions.className = "task-card-more-actions";
      moreActions.appendChild(createLink(t("agencyDelete"), { agencyDeleteId: agencyId }));
      more.appendChild(summary);
      more.appendChild(moreActions);
      actions.appendChild(more);
      action.appendChild(actions);
      row.appendChild(action);
      body.appendChild(row);
    });
    setListState("loaded");
  }

  async function loadAgencies() {
    if (!listResources) return;
    const lifecycle = listLifecycle;
    listController?.abort();
    listController = listResources.createAbortController();
    setListState("loading");
    try {
      const data = await global.KOLConnectAPI.get("/api/local/agencies", {
        signal: listController.signal,
      });
      if (!listResources || lifecycle !== listLifecycle) return;
      if (!Array.isArray(data.agencies)) throw new Error("Agency 列表响应格式异常。");
      agencies = data.agencies;
      renderAgencyList();
    } catch (error) {
      if (error?.name === "AbortError" || lifecycle !== listLifecycle) return;
      agencies = [];
      element("agency-overview-total").textContent = "--";
      element("agency-overview-creators").textContent = "--";
      element("agency-overview-contacts").textContent = "--";
      element("agency-list-count").textContent = t("agencyCount", { count: 0, pluralY: "ies" });
      setListState("error", error.message || t("agencyListLoadFailed"));
    }
  }

  function setDetailState(state, message = "") {
    element("agency-detail-loading").hidden = state !== "loading";
    element("agency-detail-error").hidden = state !== "error";
    element("agency-detail-error").style.display = state === "error" ? "" : "none";
    element("agency-detail-error-message").textContent = message;
    element("agency-detail-content").hidden = state !== "loaded";
  }

  function setField(id, value) {
    element(id).textContent = text(value);
  }

  function renderContacts(contacts) {
    const body = element("agency-contacts-body");
    body.replaceChildren();
    activeContacts = contacts;
    element("agency-contact-count").textContent = `${contacts.length} 位`;
    element("agency-contacts-empty").hidden = contacts.length > 0;
    element("agency-contacts-table-wrap").hidden = contacts.length === 0;
    contacts.forEach(contact => {
      const row = document.createElement("tr");
      row.appendChild(createCell(text(contact.name)));
      row.appendChild(createCell(text(contact.position)));
      row.appendChild(createCell(text(contact.email)));
      row.appendChild(createCell(text(contact.whatsapp)));
      row.appendChild(createCell(text(contact.status)));
      const action = document.createElement("td");
      action.appendChild(createLink("编辑", { agencyContactEditId: String(contact.contact_id || "") }));
      action.appendChild(createLink("删除", { agencyContactDeleteId: String(contact.contact_id || "") }));
      row.appendChild(action);
      body.appendChild(row);
    });
  }

  function renderCreators(creators) {
    const body = element("agency-creators-body");
    body.replaceChildren();
    element("agency-creator-count").textContent = `${creators.length} 位`;
    element("agency-creators-empty").hidden = creators.length > 0;
    element("agency-creators-table-wrap").hidden = creators.length === 0;
    creators.forEach(creator => {
      const row = document.createElement("tr");
      const creatorId = String(creator.creator_id || "");
      row.appendChild(createCell(text(creator.name || creator.creator_name)));
      row.appendChild(createCell(text(creator.platform)));
      row.appendChild(createCell(text(creator.country)));
      row.appendChild(createCell(text(creator.status)));
      const action = document.createElement("td");
      action.appendChild(createLink("查看达人", { agencyCreatorId: creatorId }));
      action.appendChild(createLink("解除关联", { agencyCreatorUnlinkId: creatorId }));
      row.appendChild(action);
      body.appendChild(row);
    });
  }

  function renderCampaigns(campaigns, unavailable) {
    const body = element("agency-campaigns-body");
    body.replaceChildren();
    element("agency-campaign-count").textContent = unavailable ? "部分不可用" : `${campaigns.length} 个`;
    element("agency-campaigns-unavailable").hidden = !unavailable;
    element("agency-campaigns-empty").hidden = unavailable || campaigns.length > 0;
    element("agency-campaigns-table-wrap").hidden = campaigns.length === 0;
    campaigns.forEach(campaign => {
      const row = document.createElement("tr");
      const campaignId = String(campaign.campaign_id || "");
      row.appendChild(createCell(text(campaign.name)));
      row.appendChild(createCell(text(campaign.product_name)));
      row.appendChild(createCell(text(campaign.status)));
      row.appendChild(createCell(String(count(campaign.creators_count))));
      const action = document.createElement("td");
      action.appendChild(createLink("查看", { agencyCampaignId: campaignId }));
      row.appendChild(action);
      body.appendChild(row);
    });
  }

  async function loadCampaignsForCreators(creators, signal) {
    const creatorIds = [...new Set(creators.map(item => String(item.creator_id || "").trim()).filter(Boolean))];
    if (!creatorIds.length) return { campaigns: [], unavailable: false };
    const results = await Promise.allSettled(creatorIds.map(creatorId =>
      global.KOLConnectAPI.get(`/api/campaigns?creator_id=${encodeURIComponent(creatorId)}`, { signal })
    ));
    const campaignsById = new Map();
    results.forEach(result => {
      if (result.status !== "fulfilled") return;
      const records = Array.isArray(result.value.campaigns) ? result.value.campaigns : [];
      records.forEach(campaign => {
        const campaignId = String(campaign.campaign_id || "");
        if (campaignId) campaignsById.set(campaignId, campaign);
      });
    });
    return {
      campaigns: [...campaignsById.values()],
      unavailable: results.some(result => result.status === "rejected"),
    };
  }

  function renderAgencyDetail(detail, contacts, campaignResult) {
    const agency = detail.agency || {};
    activeAgency = agency;
    const creators = Array.isArray(detail.creators) ? detail.creators : [];
    activeCreators = creators;
    element("agency-detail-title").textContent = text(agency.name, "Agency 详情");
    element("agency-detail-subtitle").textContent = agency.country
      ? `${agency.country} · 机构资料与合作关系`
      : "机构资料、联系人、达人和 Campaign 关系。";
    setField("agency-detail-name", agency.name);
    setField("agency-detail-country", agency.country);
    setField("agency-detail-website", agency.website);
    setField("agency-detail-email", agency.public_email);
    setField("agency-detail-whatsapp", agency.whatsapp);
    setField("agency-detail-stage", agency.cooperation_stage);
    setField("agency-detail-tags", agency.tags);
    setField("agency-detail-owner", agency.owner);
    setField("agency-detail-note", agency.note);
    renderContacts(contacts);
    renderCreators(creators);
    renderCampaigns(campaignResult.campaigns, campaignResult.unavailable);
    setDetailState("loaded");
  }

  function setDetailMode(mode, contact = null) {
    detailMode = ["view", "agency-edit", "agency-create", "contact-edit"].includes(mode) ? mode : "view";
    const agencyCreating = detailMode === "agency-create";
    const agencyEditing = detailMode === "agency-edit" || agencyCreating;
    const contactEditing = detailMode === "contact-edit";
    const setHidden = (id, hidden) => {
      const target = element(id);
      if (target) target.hidden = hidden;
    };
    const editForm = element("agency-edit-form");
    const editFormHome = element("agency-edit-form-home");
    const editFormHost = element("agency-edit-form-host");
    const detailHeading = element("agency-detail-title")?.parentElement?.parentElement;
    const detailContent = element("agency-detail-content");
    const editModeCard = element("agency-edit-mode");

    if (agencyEditing && editForm && editFormHost && editForm.parentNode !== editFormHost) {
      editFormHost.appendChild(editForm);
    }
    if (!agencyEditing && editForm && editFormHome && editForm.parentNode !== editFormHome) {
      editFormHome.appendChild(editForm);
    }

    detailHeading?.classList.toggle("agency-create-heading", agencyCreating);
    detailContent?.classList.toggle("agency-create-content", agencyCreating);
    editModeCard?.classList.toggle("agency-create-card", agencyCreating);
    editForm?.classList.toggle("agency-create-form", agencyCreating);

    setHidden("agency-profile-card", agencyEditing);
    setHidden("agency-edit-mode", !agencyEditing);
    setHidden("agency-profile-readonly", agencyEditing || contactEditing);
    setHidden("agency-profile-actions", agencyEditing || contactEditing);
    setHidden("agency-edit-form", !agencyEditing);
    setHidden("agency-contacts-card", agencyEditing);
    setHidden("agency-contacts-heading", contactEditing);
    setHidden("agency-contacts-empty", contactEditing || activeContacts.length > 0);
    setHidden("agency-contacts-table-wrap", contactEditing || activeContacts.length === 0);
    setHidden("agency-contact-edit-form", !contactEditing);
    setHidden("agency-creators-card", agencyEditing || contactEditing);
    setHidden("agency-campaigns-card", agencyEditing || contactEditing);

    if (agencyEditing) {
      const formAgency = agencyCreating ? {} : (activeAgency || {});
      [
        ["agency-edit-name", "name"], ["agency-edit-country", "country"],
        ["agency-edit-website", "website"], ["agency-edit-email", "public_email"],
        ["agency-edit-whatsapp", "whatsapp"],
        ["agency-edit-stage", "cooperation_stage"], ["agency-edit-owner", "owner"],
        ["agency-edit-tags", "tags"],
        ["agency-edit-note", "note"],
      ].forEach(([id, field]) => {
        const target = element(id);
        if (target) target.value = String(formAgency[field] || "");
      });
      element("agency-edit-title").textContent = t(agencyCreating ? "agencyCreateFormTitle" : "agencyEditTitle");
      element("agency-edit-submit").textContent = t(agencyCreating ? "agencyCreateSave" : "agencyProfileSave");
      const optionalFields = element("agency-edit-optional-fields");
      if (optionalFields) optionalFields.open = !agencyCreating;
    }

    if (contactEditing) {
      const form = element("agency-contact-edit-form");
      if (form) form.dataset.contactId = String(contact?.contact_id || "");
      [
        ["agency-contact-edit-name", "name"],
        ["agency-contact-edit-position", "position"],
        ["agency-contact-edit-email", "email"],
        ["agency-contact-edit-whatsapp", "whatsapp"],
      ].forEach(([id, field]) => {
        const target = element(id);
        if (target) target.value = String(contact?.[field] || "");
      });
    }
  }

  function setEditFormVisible(visible) {
    setDetailMode(visible ? "agency-edit" : "view");
  }

  function setContactEditFormVisible(visible, contact = null) {
    setDetailMode(visible ? "contact-edit" : "view", contact);
  }

  function resetDetailMode() {
    requestedDetailMode = "view";
    setDetailMode("view");
  }

  function normalizeAgencyWebsite(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
    return `https://${raw}`;
  }

  async function saveAgencyEdit(event) {
    event.preventDefault();
    const creating = detailMode === "agency-create";
    if (!creating && !activeAgencyId) return;
    const name = element("agency-edit-name").value.trim();
    if (!name) {
      app().showError(new Error(t("agencyNameRequired")));
      return;
    }
    const payload = {
      name,
      country: element("agency-edit-country").value.trim(),
      website: normalizeAgencyWebsite(element("agency-edit-website").value),
      public_email: element("agency-edit-email").value.trim(),
      whatsapp: element("agency-edit-whatsapp").value.trim(),
      cooperation_stage: element("agency-edit-stage").value.trim(),
      tags: element("agency-edit-tags").value.trim(),
      owner: element("agency-edit-owner").value.trim(),
      note: element("agency-edit-note").value.trim(),
    };
    if (!creating) payload.agency_id = activeAgencyId;
    try {
      const result = await global.KOLConnectAPI.post("/api/local/agencies", payload, { signal: detailResources?.signal });
      if (creating) {
        const createdAgencyId = String(result?.agency?.agency_id || "").trim();
        if (!createdAgencyId) throw new Error(t("agencyCreateFailed"));
        app().showSaved(t("agencyCreated"));
        await app().navigate("agency-detail", { agencyId: createdAgencyId, mode: "view" });
        return;
      }
      resetDetailMode();
      await loadAgencyDetail();
      app().showSaved(t("agencyProfileSaved"));
    } catch (error) {
      if (creating && error?.code === "INTERNAL_SERVER_ERROR") {
        app().showError(new Error(t("agencyCreateFailed")));
      } else {
        app().showError(agencyDeleteBlockerError(error));
      }
    }
  }

  function agencyDeleteBlockerError(error) {
    const message = String(error?.message || "");
    const match = message.match(/仍关联\s*(\d+)\s*位达人和\s*(\d+)\s*位联系人/);
    if (!match) return error;
    const [creatorCount, contactCount] = match.slice(1).map(Number);
    const remaining = [
      creatorCount ? `${creatorCount} 位关联达人需要先解除关联` : "",
      contactCount ? `${contactCount} 位联系人需要先删除` : "",
    ].filter(Boolean).join("，");
    return new Error(`暂时无法删除 Agency。${remaining}。请在下方完成处理后再试。`);
  }

  async function deleteAgency() {
    if (!activeAgencyId) return;
    if (!global.confirm(t("agencyDeleteConfirm"))) return;
    try {
      await global.KOLConnectAPI.delete(`/api/local/agencies/${encodeURIComponent(activeAgencyId)}`, { signal: detailResources?.signal });
      app().showSaved(t("agencyDeleted"));
      app().navigate("agencies");
    } catch (error) {
      app().showError(agencyDeleteBlockerError(error));
    }
  }

  async function saveAgencyContact(event) {
    event.preventDefault();
    const form = element("agency-contact-edit-form");
    const contactId = String(form?.dataset.contactId || "").trim();
    if (!activeAgencyId) return;
    const payload = {
      agency_id: activeAgencyId,
      name: element("agency-contact-edit-name").value.trim(),
      position: element("agency-contact-edit-position").value.trim(),
      email: element("agency-contact-edit-email").value.trim(),
      whatsapp: element("agency-contact-edit-whatsapp").value.trim(),
    };
    if (contactId) payload.contact_id = contactId;
    try {
      await global.KOLConnectAPI.post("/api/local/agency-contacts", payload, { signal: detailResources?.signal });
      resetDetailMode();
      await loadAgencyDetail();
      app().showSaved(t("agencyContactSaved"));
    } catch (error) {
      app().showError(error);
    }
  }

  async function deleteAgencyContact(contact) {
    if (!contact?.contact_id) return;
    const name = text(contact.name, "该联系人");
    if (!global.confirm(`确定删除联系人 ${name} 吗？\n此操作只删除该 Agency 下的联系人，不会删除达人、Campaign 或发布记录。`)) return;
    try {
      await global.KOLConnectAPI.delete(`/api/local/agency-contacts/${encodeURIComponent(contact.contact_id)}`, { signal: detailResources?.signal });
      resetDetailMode();
      await loadAgencyDetail();
      app().showSaved(t("agencyContactDeleted"));
    } catch (error) {
      app().showError(error);
    }
  }


  function closeAgencyLinkModal() {
    const modal = element("agency-link-creators-modal");
    if (modal) modal.hidden = true;
    linkModalSelected = new Set();
    linkModalResults = [];
    linkSearchRequest += 1;
    linkSubmitting = false;
    const search = element("agency-link-creators-search");
    if (search) search.value = "";
    element("agency-link-creators-results")?.replaceChildren();
    const message = element("agency-link-creators-message");
    if (message) {
      message.hidden = true;
      message.textContent = "";
    }
    updateAgencyLinkSelection();
  }

  function updateAgencyLinkSelection() {
    const count = linkModalSelected.size;
    const selection = element("agency-link-creators-selection");
    if (selection) selection.textContent = t("agencyCreatorLinkSelected", { count });
    const submit = element("agency-link-creators-submit");
    if (submit) submit.disabled = linkSubmitting || count === 0;
  }

  function showAgencyLinkMessage(message, isError = false) {
    const target = element("agency-link-creators-message");
    if (!target) return;
    target.hidden = !message;
    target.textContent = message || "";
    target.classList.toggle("error", Boolean(isError));
  }

  function linkedCreatorIds() {
    return new Set(activeCreators.map(item => String(item.creator_id || "").trim()).filter(Boolean));
  }

  function renderAgencyLinkResults(records) {
    const body = element("agency-link-creators-results");
    if (!body) return;
    body.replaceChildren();
    linkModalResults = Array.isArray(records) ? records : [];
    if (!linkModalResults.length) {
      const empty = document.createElement("div");
      empty.className = "empty-note";
      empty.textContent = t("agencyCreatorLinkEmpty");
      body.appendChild(empty);
      return;
    }
    linkModalResults.forEach(record => {
      const creatorId = String(record.creator_id || record.analysis_id || "").trim();
      if (!creatorId) return;
      const label = document.createElement("label");
      label.className = "agency-link-creators-result";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = creatorId;
      checkbox.checked = linkModalSelected.has(creatorId);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) linkModalSelected.add(creatorId);
        else linkModalSelected.delete(creatorId);
        updateAgencyLinkSelection();
      });
      const textWrap = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = String(record.creator_name || record.name || creatorId).trim() || creatorId;
      const meta = document.createElement("span");
      const bits = [
        record.platform || "",
        record.country || "",
        record.agency_name ? `Agency ${record.agency_name}` : "",
      ].filter(Boolean);
      meta.textContent = bits.join(" · ") || "--";
      textWrap.appendChild(title);
      textWrap.appendChild(meta);
      label.appendChild(checkbox);
      label.appendChild(textWrap);
      body.appendChild(label);
    });
  }

  async function searchAgencyLinkCreators() {
    if (!activeAgencyId || !detailResources) return;
    const query = String(element("agency-link-creators-search")?.value || "").trim();
    const requestId = ++linkSearchRequest;
    const linked = linkedCreatorIds();
    try {
      const data = await global.KOLConnectAPI.get(
        `/api/creator-library?page=1&page_size=100&search=${encodeURIComponent(query)}&include_archived=false`,
        { signal: detailResources.signal },
      );
      if (requestId !== linkSearchRequest) return;
      const creators = Array.isArray(data.creators) ? data.creators : (Array.isArray(data.records) ? data.records : []);
      const available = creators.filter(record => {
        const creatorId = String(record.creator_id || record.analysis_id || "").trim();
        if (!creatorId || linked.has(creatorId)) return false;
        return String(record.agency_id || "").trim() !== activeAgencyId;
      });
      renderAgencyLinkResults(available);
      showAgencyLinkMessage("");
    } catch (error) {
      if (error?.name === "AbortError" || requestId !== linkSearchRequest) return;
      renderAgencyLinkResults([]);
      showAgencyLinkMessage(error.message || t("agencyCreatorLinkFailed"), true);
    }
  }

  async function openAgencyLinkModal() {
    if (!activeAgencyId) return;
    const modal = element("agency-link-creators-modal");
    if (!modal) return;
    linkModalSelected = new Set();
    linkSubmitting = false;
    const search = element("agency-link-creators-search");
    if (search) search.value = "";
    updateAgencyLinkSelection();
    showAgencyLinkMessage("");
    modal.hidden = false;
    await searchAgencyLinkCreators();
    search?.focus();
  }

  async function submitAgencyLinkCreators() {
    if (!activeAgencyId || linkSubmitting) return;
    const creatorIds = [...linkModalSelected];
    if (!creatorIds.length) {
      showAgencyLinkMessage(t("agencyCreatorLinkNoneSelected"), true);
      return;
    }
    linkSubmitting = true;
    updateAgencyLinkSelection();
    showAgencyLinkMessage("");
    let linked = 0;
    let failed = 0;
    for (const creatorId of creatorIds) {
      try {
        await global.KOLConnectAPI.post(
          `/api/creator-library/${encodeURIComponent(creatorId)}/relations`,
          { agency_id: activeAgencyId },
          { signal: detailResources?.signal },
        );
        linked += 1;
      } catch (error) {
        failed += 1;
      }
    }
    linkSubmitting = false;
    updateAgencyLinkSelection();
    if (linked && !failed) {
      closeAgencyLinkModal();
      await loadAgencyDetail();
      await loadAgencies().catch(() => {});
      app().showSaved(t("agencyCreatorLinked", { count: linked }));
      return;
    }
    if (linked) {
      await loadAgencyDetail();
      await loadAgencies().catch(() => {});
      showAgencyLinkMessage(t("agencyCreatorLinkPartial", { linked, failed }), true);
      linkModalSelected = new Set();
      await searchAgencyLinkCreators();
      updateAgencyLinkSelection();
      return;
    }
    showAgencyLinkMessage(t("agencyCreatorLinkFailed"), true);
  }

  async function unlinkAgencyCreator(creator) {
    const creatorId = String(creator?.creator_id || "").trim();
    if (!creatorId) return;
    if (!global.confirm("确定解除该达人与此 Agency 的关联吗？\n达人资料和历史合作记录不会被删除。")) return;
    const agencyContactIds = new Set(activeContacts.map(contact => String(contact.contact_id || "")));
    const payload = { agency_id: "" };
    ["current_contact_id", "source_contact_id"].forEach(field => {
      if (agencyContactIds.has(String(creator[field] || ""))) payload[field] = "";
    });
    try {
      await global.KOLConnectAPI.post(`/api/creator-library/${encodeURIComponent(creatorId)}/relations`, payload, { signal: detailResources?.signal });
      await loadAgencyDetail();
      app().showSaved(t("agencyUnlinked"));
    } catch (error) {
      app().showError(error);
    }
  }

  async function deleteAgencyFromList(agencyId) {
    if (!agencyId || !global.confirm(t("agencyDeleteConfirm"))) return;
    try {
      await global.KOLConnectAPI.delete(`/api/local/agencies/${encodeURIComponent(agencyId)}`, { signal: listResources?.signal });
      app().showSaved(t("agencyDeleted"));
      await loadAgencies();
    } catch (error) {
      app().showError(agencyDeleteBlockerError(error));
    }
  }

  async function loadAgencyDetail() {
    if (!detailResources || !activeAgencyId) return;
    const lifecycle = detailLifecycle;
    detailController?.abort();
    detailController = detailResources.createAbortController();
    setDetailState("loading");
    const encodedId = encodeURIComponent(activeAgencyId);
    try {
      const [detail, contactsData] = await Promise.all([
        global.KOLConnectAPI.get(`/api/local/agencies/${encodedId}`, { signal: detailController.signal }),
        global.KOLConnectAPI.get("/api/local/agency-contacts", { signal: detailController.signal }),
      ]);
      if (!detailResources || lifecycle !== detailLifecycle) return;
      if (!detail.agency || !Array.isArray(detail.creators)) throw new Error("Agency 详情响应格式异常。");
      const contacts = Array.isArray(contactsData.contacts)
        ? contactsData.contacts.filter(contact => String(contact.agency_id || "") === activeAgencyId)
        : [];
      const campaignResult = await loadCampaignsForCreators(detail.creators, detailController.signal);
      if (!detailResources || lifecycle !== detailLifecycle) return;
      renderAgencyDetail(detail, contacts, campaignResult);
      setDetailMode(requestedDetailMode);
    } catch (error) {
      if (error?.name === "AbortError" || lifecycle !== detailLifecycle) return;
      setDetailState("error", error.message || "Agency 详情加载失败，请返回列表重试。");
    }
  }

  function listen(resources, id, type, listener) {
    const target = element(id);
    if (target) resources.listen(target, type, listener);
  }

  const listPage = {
    async load() {
      listResources?.cleanup();
      listResources = global.KOLConnectPageResources.create();
      listLifecycle += 1;
      await loadAgencies();
    },
    bind() {
      listen(listResources, "agency-create-open", "click", () => app().navigate("agency-detail", { mode: "create" }));
      listen(listResources, "agency-list-refresh", "click", loadAgencies);
      listen(listResources, "agency-list-retry", "click", loadAgencies);
      listen(listResources, "agency-list-body", "click", event => {
        const deleteButton = event.target.closest("[data-agency-delete-id]");
        if (deleteButton?.dataset.agencyDeleteId) return deleteAgencyFromList(deleteButton.dataset.agencyDeleteId);
        const editButton = event.target.closest("[data-agency-edit-id]");
        if (editButton?.dataset.agencyEditId) return app().navigate("agency-detail", { agencyId: editButton.dataset.agencyEditId, mode: "edit" });
        const button = event.target.closest("[data-agency-detail-id]");
        if (button?.dataset.agencyDetailId) {
          app().navigate("agency-detail", { agencyId: button.dataset.agencyDetailId, mode: "view" });
        }
      });
    },
    unbind() {
      listLifecycle += 1;
      listResources?.cleanup();
      listResources = null;
      listController = null;
    },
  };

  const detailPage = {
    async load(context) {
      detailResources?.cleanup();
      detailResources = global.KOLConnectPageResources.create();
      detailLifecycle += 1;
      activeAgencyId = String(context?.agencyId || "").trim();
      requestedDetailMode = context?.mode === "create"
        ? "agency-create"
        : (context?.mode === "edit" ? "agency-edit" : "view");
      if (requestedDetailMode === "agency-create") {
        activeAgency = null;
        activeContacts = [];
        activeCreators = [];
        element("agency-detail-title").textContent = t("agencyCreateTitle");
        element("agency-detail-subtitle").textContent = t("agencyCreateSubtitle");
        setDetailState("loaded");
        setDetailMode("agency-create");
        return;
      }
      if (!activeAgencyId) {
        setDetailState("error", "缺少 Agency ID，请返回列表重新进入。");
        return;
      }
      await loadAgencyDetail();
    },
    bind() {
      listen(detailResources, "agency-detail-back", "click", () => app().navigate("agencies"));
      listen(detailResources, "agency-detail-retry", "click", loadAgencyDetail);
      listen(detailResources, "agency-detail-edit", "click", () => setEditFormVisible(true));
      listen(detailResources, "agency-edit-cancel", "click", () => {
        if (detailMode === "agency-create") return app().navigate("agencies");
        setEditFormVisible(false);
      });
      listen(detailResources, "agency-edit-form", "submit", saveAgencyEdit);
      listen(detailResources, "agency-detail-delete", "click", deleteAgency);
      listen(detailResources, "agency-contact-add-open", "click", () => setContactEditFormVisible(true));
      listen(detailResources, "agency-contact-edit-cancel", "click", () => setContactEditFormVisible(false));
      listen(detailResources, "agency-contact-edit-form", "submit", saveAgencyContact);
      listen(detailResources, "agency-creator-link-open", "click", () => openAgencyLinkModal().catch(error => app().showError(error)));
      listen(detailResources, "agency-link-creators-close", "click", closeAgencyLinkModal);
      listen(detailResources, "agency-link-creators-cancel", "click", closeAgencyLinkModal);
      listen(detailResources, "agency-link-creators-submit", "click", () => submitAgencyLinkCreators().catch(error => app().showError(error)));
      listen(detailResources, "agency-link-creators-search", "input", () => {
        detailResources.setTimeout(() => searchAgencyLinkCreators().catch(error => app().showError(error)), 200);
      });
      listen(detailResources, "agency-link-creators-modal", "click", event => {
        if (event.target === element("agency-link-creators-modal") && !linkSubmitting) closeAgencyLinkModal();
      });
      listen(detailResources, "agency-contacts-body", "click", event => {
        const contactId = event.target.closest("[data-agency-contact-edit-id]")?.dataset.agencyContactEditId
          || event.target.closest("[data-agency-contact-delete-id]")?.dataset.agencyContactDeleteId;
        const contact = activeContacts.find(item => String(item.contact_id || "") === String(contactId || ""));
        if (!contact) return;
        if (event.target.closest("[data-agency-contact-delete-id]")) return deleteAgencyContact(contact);
        setContactEditFormVisible(true, contact);
      });
      listen(detailResources, "agency-creators-body", "click", event => {
        const unlinkButton = event.target.closest("[data-agency-creator-unlink-id]");
        if (unlinkButton?.dataset.agencyCreatorUnlinkId) {
          const creator = activeCreators.find(item => String(item.creator_id || "") === unlinkButton.dataset.agencyCreatorUnlinkId);
          return unlinkAgencyCreator(creator);
        }
        const button = event.target.closest("[data-agency-creator-id]");
        if (button?.dataset.agencyCreatorId) {
          app().navigate("creator-library-detail", { creatorId: button.dataset.agencyCreatorId });
        }
      });
      listen(detailResources, "agency-campaigns-body", "click", event => {
        const button = event.target.closest("[data-agency-campaign-id]");
        if (button?.dataset.agencyCampaignId) {
          app().navigate("campaign-detail", { campaignId: button.dataset.agencyCampaignId });
        }
      });
    },
    unbind() {
      detailLifecycle += 1;
      closeAgencyLinkModal();
      detailResources?.cleanup();
      detailResources = null;
      detailController = null;
      activeAgencyId = "";
      activeAgency = null;
      activeContacts = [];
      activeCreators = [];
    },
  };

  global.KOLConnectPages.registerPage("agencies", listPage);
  global.KOLConnectPages.registerPage("agency-detail", detailPage);
})(window);
