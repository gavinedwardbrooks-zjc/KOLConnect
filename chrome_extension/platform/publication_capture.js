import {
  isViewsPerHourText,
  parseHumanCount,
  parseInstagramReelOverlayTriple
} from "../core/normalize.js";

const PLATFORM_HOSTS = Object.freeze({
  tiktok: new Set(["tiktok.com", "www.tiktok.com", "m.tiktok.com"]),
  instagram: new Set(["instagram.com", "www.instagram.com", "m.instagram.com"]),
  youtube: new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"])
});

export const CORE_PUBLICATION_METRICS = Object.freeze(["views", "likes", "comments"]);

export function isPresentPublicationMetric(field) {
  const value = field && typeof field === "object" && "value" in field ? field.value : field;
  return value !== null && value !== undefined;
}

export function countCorePublicationMetrics(metrics) {
  const source = metrics || {};
  return CORE_PUBLICATION_METRICS.filter((name) => isPresentPublicationMetric(source[name])).length;
}

export function captureStatusFromPublicationMetrics(metrics) {
  const available = countCorePublicationMetrics(metrics);
  if (available === CORE_PUBLICATION_METRICS.length) return "success";
  if (available > 0) return "partial";
  return "insufficient";
}

export function parseInstagramGridOverlayMetrics(overlayText) {
  const text = String(overlayText || "").replace(/\s+/g, " ").trim();
  if (!text || isViewsPerHourText(text)) return null;
  const triple = parseInstagramReelOverlayTriple(text);
  if (triple) return { views: triple.views, likes: triple.likes, comments: triple.comments, source: "reel_card_overlay_triple" };
  const labeled = text.match(
    /([\d.,]+\s*(?:K|M|B|mio|mil|mi|万|萬)?)\s*(?:views?(?!\s*(?:per|\/|an)\s*hour)|plays?|visualiza(?:ç|c)[õo]es?|reproducciones?|观看量|播放量|播放)/i
  );
  const raw = labeled?.[1] || "";
  if (!raw || isViewsPerHourText(raw)) return null;
  const views = parseHumanCount(raw);
  if (views == null) return null;
  return { views, likes: null, comments: null, source: "reel_card_view_label" };
}

export const INSTAGRAM_RECENT_CACHE_KEY = "instagram_publication_metric_cache_v1";
export const INSTAGRAM_RECENT_TRUSTED_SOURCES = Object.freeze(new Set([
  "clips_user_api", "structured_data", "reel_detail_structured_data"
]));
export const INSTAGRAM_PUBLISHED_TRUSTED_SOURCES = Object.freeze(new Set([
  "clips_user_api", "structured_data", "reel_detail_structured_data", "reel_detail_dom_exact"
]));

export function isTrustedInstagramRecentMetric(field) {
  return INSTAGRAM_RECENT_TRUSTED_SOURCES.has(String(field?.source || ""))
    && field?.confidence === "high"
    && Number.isSafeInteger(field.value)
    && field.value >= 0;
}

export function isTrustedInstagramPublishedAt(field) {
  const parsed = Date.parse(String(field?.value || ""));
  return INSTAGRAM_PUBLISHED_TRUSTED_SOURCES.has(String(field?.source || ""))
    && field?.confidence === "high"
    && Number.isFinite(parsed);
}

export function mergeInstagramRecentPublishedTimes(analysis, cache, now = Date.now()) {
  if (!analysis || !cache || typeof cache !== "object" || !Array.isArray(analysis.contents)) return analysis;
  let reused = 0;
  const contents = analysis.contents.map((item) => {
    if (item?.published_at?.value) return item;
    const videoId = String(item?.video_id || "").trim()
      || String(item?.video_url || "").match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i)?.[1]
      || "";
    const cached = cache[videoId];
    if (!videoId || Number(cached?.expires_at || 0) <= now || !isTrustedInstagramPublishedAt(cached?.published_at)) {
      return item;
    }
    reused += 1;
    const value = new Date(cached.published_at.value).toISOString();
    return {
      ...item,
      published_at: {
        value,
        raw_text: value,
        is_estimated: false,
        source: cached.published_at.source,
        confidence: "high",
        missing_reason: ""
      }
    };
  });
  if (!reused) return analysis;
  const validPublished = contents.filter((item) => item?.published_at?.value).length;
  return {
    ...analysis,
    contents,
    valid_publish_time_count: validPublished,
    missing_counts: { ...(analysis.missing_counts || {}), published_at: contents.length - validPublished },
    instagram_published_time_cache: "exact_shortcode_match"
  };
}

export function mergeInstagramRecentMetrics(capture, identity, cache, now = Date.now()) {
  if (identity?.platform !== "Instagram" || !cache || typeof cache !== "object") return capture;
  const cached = cache[String(identity.video_id || "")];
  if (!cached || Number(cached.expires_at || 0) <= now) return capture;
  const merged = { ...capture, metrics: { ...(capture?.metrics || {}) } };
  let reused = 0;
  for (const name of ["views", "likes", "comments", "shares"]) {
    const current = merged.metrics[name];
    const field = cached.metrics?.[name];
    if (isTrustedInstagramRecentMetric(field)) {
      if (current?.value != null && !isReusableInstagramCardMetric(current)) continue;
      merged.metrics[name] = { value: field.value, source: field.source, confidence: "high", missing_reason: "" };
      reused += 1;
      continue;
    }
    if (current?.value != null) continue;
    if (!isReusableInstagramCardMetric(field)) continue;
    merged.metrics[name] = {
      value: field.value,
      source: field.source,
      confidence: field.confidence || "medium",
      missing_reason: ""
    };
    reused += 1;
  }
  if (!reused) return capture;
  const available = countCorePublicationMetrics(merged.metrics);
  merged.capture_status = captureStatusFromPublicationMetrics(merged.metrics);
  merged.safe_error_code = "";
  merged.diagnostic = {
    ...(merged.diagnostic || {}),
    stage: "metrics_collected",
    instagram_recent_cache: "exact_shortcode_match",
    fields_present: Object.fromEntries(Object.entries(merged.metrics).map(([name, field]) => [name, field?.value != null])),
  };
  return merged;
}

export function isReusableInstagramCardMetric(field) {
  if (!Number.isSafeInteger(field?.value) || field.value < 0) return false;
  if (field.confidence !== "medium" && field.confidence !== "high") return false;
  return /reel_card|instagram_open_grid|instagram_card_overlay/.test(String(field?.source || ""));
}

export function collectInstagramReelCardOverlayPage(expectedShortcode, doc = globalThis.document) {
  const wanted = String(expectedShortcode || "").trim();
  if (!wanted) return null;
  const linkSelector = 'a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"], a[href*="/tv/"]';
  const anchors = Array.from(doc?.querySelectorAll?.(linkSelector) || []);
  for (const anchor of anchors) {
    const href = String(anchor.href || anchor.getAttribute?.("href") || "");
    const shortcode = href.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i)?.[1] || "";
    if (shortcode !== wanted) continue;
    let card = anchor;
    let parent = anchor.parentElement;
    for (let depth = 0; parent && depth < 5; depth += 1, parent = parent.parentElement) {
      const reelLinks = parent.querySelectorAll?.(linkSelector) || [];
      if (reelLinks.length !== 1) break;
      card = parent;
    }
    try {
      card.dispatchEvent?.(new MouseEvent("mouseover", { bubbles: true }));
      card.dispatchEvent?.(new MouseEvent("mouseenter", { bubbles: true }));
    } catch (_) {}
    const chunks = [card.innerText || card.textContent || ""];
    for (const node of card.querySelectorAll?.("[aria-label], svg") || []) {
      chunks.push(node.getAttribute?.("aria-label") || "");
      chunks.push(node.nextElementSibling?.textContent || "");
      chunks.push(node.parentElement?.textContent || "");
    }
    const text = chunks.join(" ").replace(/\s+/g, " ").trim().slice(0, 800);
    return { shortcode, href, overlay_text: text };
  }
  return null;
}

export function applyInstagramCardOverlayMetrics(capture, overlay, source = "reel_card_overlay_triple") {
  const parsed = parseInstagramGridOverlayMetrics(overlay?.overlay_text);
  if (!parsed) return capture;
  const merged = { ...capture, metrics: { ...(capture?.metrics || {}) } };
  let reused = 0;
  for (const name of ["views", "likes", "comments"]) {
    if (merged.metrics[name]?.value != null || parsed[name] == null) continue;
    merged.metrics[name] = {
      value: parsed[name],
      source: parsed.source || source,
      confidence: "medium",
      missing_reason: ""
    };
    reused += 1;
  }
  if (!reused) return capture;
  const available = countCorePublicationMetrics(merged.metrics);
  merged.capture_status = captureStatusFromPublicationMetrics(merged.metrics);
  merged.safe_error_code = available ? "" : merged.safe_error_code;
  merged.diagnostic = {
    ...(merged.diagnostic || {}),
    stage: available ? "metrics_collected" : merged.diagnostic?.stage,
    instagram_open_grid: "exact_shortcode_match",
    fields_present: Object.fromEntries(Object.entries(merged.metrics).map(([name, field]) => [name, field?.value != null])),
  };
  return merged;
}

export async function mergeInstagramOpenGridMetrics(capture, tabId, identity) {
  if (identity?.platform !== "Instagram") return capture;
  if (!["views", "likes", "comments"].some((name) => capture?.metrics?.[name]?.value == null)) return capture;
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({
      url: ["*://www.instagram.com/*", "*://instagram.com/*", "*://m.instagram.com/*"]
    }) || [];
  } catch (_) {
    return capture;
  }
  let merged = capture;
  for (const tab of tabs) {
    if (!tab?.id) continue;
    const tabIdentity = publicationIdentity(tab.url || "");
    // Read the current tab too when it has already landed on a Reels grid.
    // Only skip a different Instagram video page, never a same-shortcode or non-video tab.
    if (tabIdentity?.platform === "Instagram" && tabIdentity.video_id && tabIdentity.video_id !== identity.video_id) continue;
    try {
      const overlay = await collectOverlayFromTab(tab.id, identity.video_id);
      merged = applyInstagramCardOverlayMetrics(merged, overlay, "reel_card_overlay_triple");
    } catch (_) {}
    if (!["views", "likes", "comments"].some((name) => merged?.metrics?.[name]?.value == null)) break;
  }
  return merged;
}


export function instagramUsernameFromUrl(pageUrl) {
  try {
    const url = new URL(String(pageUrl || ""));
    if (!/(^|\.)instagram\.com$/i.test(url.hostname)) return "";
    const parts = url.pathname.split("/").filter(Boolean);
    if (!parts.length) return "";
    const reserved = new Set(["p", "reel", "reels", "tv", "stories", "accounts", "explore", "direct", "legal", "about"]);
    return reserved.has(parts[0].toLowerCase()) ? "" : parts[0];
  } catch (_) {
    return "";
  }
}

export function collectInstagramProfileUsername(pageUrl, doc = globalThis.document) {
  const fromValue = (value) => {
    try {
      const url = new URL(String(value || ""), "https://www.instagram.com/");
      if (!/(^|\.)instagram\.com$/i.test(url.hostname)) return "";
      const parts = url.pathname.split("/").filter(Boolean);
      if (!parts.length) return "";
      const reserved = new Set(["p", "reel", "reels", "tv", "stories", "accounts", "explore", "direct", "legal", "about"]);
      return reserved.has(parts[0].toLowerCase()) ? "" : parts[0];
    } catch (_) {
      return "";
    }
  };
  const fromLinks = (selector) => {
    const nodes = Array.from(doc?.querySelectorAll?.(selector) || []);
    for (const node of nodes) {
      const username = fromValue(node?.href || node?.getAttribute?.("href"));
      if (username) return username;
    }
    return "";
  };
  const fromJsonLd = () => {
    for (const script of Array.from(doc?.querySelectorAll?.('script[type="application/ld+json"]') || [])) {
      try {
        const data = JSON.parse(String(script.textContent || "null"));
        const author = data?.author;
        const username = fromValue(author?.url || author?.identifier || "");
        if (username) return username;
      } catch (_) {}
    }
    return "";
  };
  const header = doc?.querySelector?.("header a[href], [role=\"banner\"] a[href]");
  return fromValue(pageUrl)
    || fromValue(doc?.querySelector?.('meta[property="og:url"]')?.content)
    || fromValue(doc?.querySelector?.('link[rel="canonical"]')?.href)
    || fromLinks("article header a[href]")
    || fromJsonLd()
    || fromValue(header?.href || header?.getAttribute?.("href"))
    || "";
}

export function instagramProfileReelsUrl(username) {
  return `https://www.instagram.com/${encodeURIComponent(String(username || "").trim())}/reels/`;
}

export function isInstagramProfileUrl(url, username) {
  const wanted = String(username || "").trim().toLowerCase();
  if (!wanted) return false;
  try {
    const parsed = new URL(String(url || ""));
    if (!/(^|\.)instagram\.com$/i.test(parsed.hostname)) return false;
    const parts = parsed.pathname.split("/").filter(Boolean);
    return Boolean(parts[0] && parts[0].toLowerCase() === wanted);
  } catch (_) {
    return false;
  }
}

export function isInstagramProfileReelsUrl(url, username) {
  const wanted = String(username || "").trim().toLowerCase();
  if (!wanted) return false;
  try {
    const parsed = new URL(String(url || ""));
    if (!/(^|\.)instagram\.com$/i.test(parsed.hostname)) return false;
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts.length === 2 && parts[0].toLowerCase() === wanted && parts[1].toLowerCase() === "reels";
  } catch (_) {
    return false;
  }
}

export function ensureInstagramReelsGrid(username, doc = globalThis.document, win = globalThis) {
  const wanted = String(username || "").trim().toLowerCase();
  const hrefOf = (node) => String(node?.href || node?.getAttribute?.("href") || "");
  const currentHref = String(win?.location?.href || "");
  const isReelsPath = (href) => {
    try {
      const parsed = new URL(String(href || ""), "https://www.instagram.com/");
      if (!/(^|\.)instagram\.com$/i.test(parsed.hostname)) return false;
      const parts = parsed.pathname.split("/").filter(Boolean);
      return parts.length >= 2 && parts[0].toLowerCase() === wanted && parts[1].toLowerCase() === "reels";
    } catch (_) {
      return false;
    }
  };
  const linkSelector = 'a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"], a[href*="/tv/"]';
  const hasCards = Boolean(doc?.querySelector?.(linkSelector));
  if (!wanted) return { state: "username_missing", href: currentHref, has_cards: hasCards };
  if (isReelsPath(currentHref) && hasCards) return { state: "ready", href: currentHref, has_cards: true };
  const candidates = Array.from(doc?.querySelectorAll?.('a[href], [role="tab"]') || []);
  const reelsTab = candidates.find((node) => isReelsPath(hrefOf(node)));
  if (reelsTab) {
    try { reelsTab.click(); } catch (_) {}
    return { state: "clicked", href: hrefOf(reelsTab) || currentHref, has_cards: hasCards };
  }
  return { state: isReelsPath(currentHref) ? "waiting" : "not_reels", href: currentHref, has_cards: hasCards };
}

export function hoverInstagramReelCard(expectedShortcode, doc = globalThis.document) {
  const wanted = String(expectedShortcode || "").trim();
  if (!wanted) return { hovered: false, shortcode: wanted };
  const linkSelector = 'a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"], a[href*="/tv/"]';
  const anchors = Array.from(doc?.querySelectorAll?.(linkSelector) || []);
  for (const anchor of anchors) {
    const href = String(anchor.href || anchor.getAttribute?.("href") || "");
    const shortcode = href.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i)?.[1] || "";
    if (shortcode !== wanted) continue;
    let card = anchor;
    let parent = anchor.parentElement;
    for (let depth = 0; parent && depth < 5; depth += 1, parent = parent.parentElement) {
      const reelLinks = parent.querySelectorAll?.(linkSelector) || [];
      if (reelLinks.length !== 1) break;
      card = parent;
    }
    try {
      card.dispatchEvent?.(new MouseEvent("mouseover", { bubbles: true }));
      card.dispatchEvent?.(new MouseEvent("mouseenter", { bubbles: true }));
    } catch (_) {}
    return { hovered: true, shortcode, href };
  }
  return { hovered: false, shortcode: wanted };
}

async function collectOverlayFromTab(targetTabId, shortcode, options = {}) {
  const hoverWaitMs = Math.max(0, Number(options.hoverWaitMs ?? 150));
  try {
    await chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      world: "MAIN",
      func: hoverInstagramReelCard,
      args: [shortcode]
    });
  } catch (_) {}
  if (hoverWaitMs) await new Promise((resolve) => setTimeout(resolve, hoverWaitMs));
  const executed = await chrome.scripting.executeScript({
    target: { tabId: targetTabId },
    world: "MAIN",
    func: collectInstagramReelCardOverlayPage,
    args: [shortcode]
  });
  return executed?.[0]?.result || null;
}

export async function mergeInstagramProfileGridMetrics(capture, tabId, pageUrl, identity, options = {}) {
  if (identity?.platform !== "Instagram") return capture;
  if (capture?.metrics?.views?.value != null) return capture;
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 12000);
  const pollMs = Math.max(200, Number(options.pollMs) || 400);
  const startedAt = Date.now();
  let merged = { ...capture, diagnostic: { ...(capture?.diagnostic || {}) } };
  let username = "";
  try {
    const executed = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: collectInstagramProfileUsername,
      args: [pageUrl],
    });
    username = String(executed?.[0]?.result || "").trim();
  } catch (_) {}
  if (!username) username = instagramUsernameFromUrl(pageUrl);
  if (!username) {
    merged.diagnostic.instagram_profile_grid = "username_missing";
    return merged;
  }
  const reelsUrl = instagramProfileReelsUrl(username);
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({
      url: ["*://www.instagram.com/*", "*://instagram.com/*", "*://m.instagram.com/*"]
    }) || [];
  } catch (_) {
    tabs = [];
  }
  // Reuse a tab already on this account's Reels grid, including the current
  // capture tab after Instagram redirects or the user jumps to /reels/.
  // Do not reuse the posts homepage (different first screen, often no view overlays)
  // and do not click Reels on a tab the user already has open unless we opened it.
  // Prefer the live URL from tabs.query so a redirected or user-jumped
  // current tab is visible. Do not use tabs.get here: callers and tests may
  // stub get() for a different opened tab.
  const currentUrl = tabs.find((tab) => tab?.id === tabId)?.url || pageUrl;
  const applyFromTab = async (targetTabId) => {
    const overlay = await collectOverlayFromTab(targetTabId, identity.video_id);
    return overlay ? applyInstagramCardOverlayMetrics(merged, overlay) : null;
  };
  const reusableReelsTabs = [];
  const seenTabIds = new Set();
  const consider = (tab) => {
    if (!tab?.id || seenTabIds.has(tab.id) || !isInstagramProfileReelsUrl(tab.url, username)) return;
    seenTabIds.add(tab.id);
    reusableReelsTabs.push(tab);
  };
  consider({ id: tabId, url: currentUrl });
  for (const tab of tabs) consider(tab);
  if (reusableReelsTabs.length) {
    while (Date.now() - startedAt < timeoutMs) {
      for (const tab of reusableReelsTabs) {
        try {
          const applied = await applyFromTab(tab.id);
          if (applied?.metrics?.views?.value != null) {
            applied.diagnostic = {
              ...(applied.diagnostic || {}),
              instagram_profile_grid: tab.id === tabId ? "current" : "reused",
              instagram_profile_grid_url: tab.url || reelsUrl,
              instagram_open_grid: "exact_shortcode_match",
            };
            return applied;
          }
        } catch (_) {}
      }
      const waitMs = Math.min(pollMs, timeoutMs - (Date.now() - startedAt));
      if (waitMs <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    merged.diagnostic = {
      ...(merged.diagnostic || {}),
      instagram_profile_grid: "card_not_found",
      instagram_profile_grid_url: reusableReelsTabs[0]?.url || reelsUrl,
    };
    return merged;
  }
  let openedTabId = null;
  let activatedOpenedTab = false;
  try {
    const created = await chrome.tabs.create({ url: reelsUrl, active: false });
    openedTabId = created?.id || null;
    if (!openedTabId) {
      merged.diagnostic.instagram_profile_grid = "open_failed";
      return merged;
    }
    let reissuedUrl = false;
    while (Date.now() - startedAt < timeoutMs) {
      let tab;
      try { tab = await chrome.tabs.get(openedTabId); } catch (_) { break; }
      const actualUrl = tab?.url || "";
      const onReels = isInstagramProfileReelsUrl(actualUrl, username);
      if (tab?.status === "complete" || onReels) {
        if (!onReels && isInstagramProfileUrl(actualUrl, username)) {
          try {
            await chrome.scripting.executeScript({
              target: { tabId: openedTabId },
              world: "MAIN",
              func: ensureInstagramReelsGrid,
              args: [username],
            });
          } catch (_) {}
          if (!reissuedUrl) {
            reissuedUrl = true;
            try { await chrome.tabs.update(openedTabId, { url: reelsUrl, active: false }); } catch (_) {}
          }
        }
        try {
          const applied = await applyFromTab(openedTabId);
          if (applied?.metrics?.views?.value != null) {
            applied.diagnostic = {
              ...(applied.diagnostic || {}),
              instagram_profile_grid: "opened",
              instagram_profile_grid_url: actualUrl || reelsUrl,
              instagram_open_grid: "exact_shortcode_match",
            };
            merged = applied;
            break;
          }
        } catch (_) {}
        if (!activatedOpenedTab && Date.now() - startedAt >= Math.min(4000, Math.max(800, timeoutMs / 2))) {
          activatedOpenedTab = true;
          try { await chrome.tabs.update(openedTabId, { active: true }); } catch (_) {}
        }
      }
      const waitMs = Math.min(pollMs, timeoutMs - (Date.now() - startedAt));
      if (waitMs <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    if (merged.metrics?.views?.value == null) {
      let finalUrl = reelsUrl;
      try { finalUrl = (await chrome.tabs.get(openedTabId))?.url || reelsUrl; } catch (_) {}
      merged.diagnostic = {
        ...(merged.diagnostic || {}),
        instagram_profile_grid: "card_not_found",
        instagram_profile_grid_url: finalUrl,
      };
    }
  } catch (_) {
    merged.diagnostic = { ...(merged.diagnostic || {}), instagram_profile_grid: "open_failed" };
  } finally {
    if (activatedOpenedTab && tabId) {
      try { await chrome.tabs.update(tabId, { active: true }); } catch (_) {}
    }
    if (openedTabId) {
      try { await chrome.tabs.remove(openedTabId); } catch (_) {}
    }
  }
  return merged;
}

export function publicationIdentity(rawUrl) {
  let url;
  try { url = new URL(String(rawUrl || "")); } catch (_) { return null; }
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);
  if (PLATFORM_HOSTS.tiktok.has(host)) {
    const match = url.pathname.match(/^\/@[A-Za-z0-9._-]+\/video\/(\d+)/);
    return match ? { platform: "TikTok", video_id: match[1] } : null;
  }
  if (PLATFORM_HOSTS.instagram.has(host)) {
    const match = url.pathname.match(/^\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
    return match ? { platform: "Instagram", video_id: match[1] } : null;
  }
  if (PLATFORM_HOSTS.youtube.has(host)) {
    const videoId = host === "youtu.be" ? parts[0] : (parts[0] === "shorts" ? parts[1] : url.searchParams.get("v"));
    return /^[A-Za-z0-9_-]+$/.test(videoId || "") ? { platform: "YouTube", video_id: videoId } : null;
  }
  return null;
}

export function collectPublicationPage(target, root = globalThis, doc = globalThis.document) {
  const coreMetricNames = ["views", "likes", "comments"];
  const isPresentCoreMetric = (field) => {
    const value = field && typeof field === "object" && "value" in field ? field.value : field;
    return value !== null && value !== undefined;
  };
  const countCoreMetrics = (metrics) => {
    const source = metrics || {};
    return coreMetricNames.filter((name) => isPresentCoreMetric(source[name])).length;
  };
  const statusFromCoreMetrics = (metrics) => {
    const available = countCoreMetrics(metrics);
    if (available === coreMetricNames.length) return "success";
    if (available > 0) return "partial";
    return "insufficient";
  };
  const result = { views: null, likes: null, comments: null, shares: null };
  const evidence = {};
  const parseCount = (value) => {
    if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
    const text = String(value ?? "").trim().replace(/\s+/g, "");
    const match = text.match(/^([0-9]+(?:[.,][0-9]+)*)(K|M|B|mio|mil|mi|万|萬)?$/i);
    if (!match) return null;
    const suffix = (match[2] || "").toUpperCase();
    let numeric = match[1];
    if (suffix) {
      numeric = numeric.replace(",", ".");
      if (!/^\d+(?:\.\d+)?$/.test(numeric)) return null;
    } else if (/^\d{1,3}(?:[.,]\d{3})+$/.test(numeric)) {
      numeric = numeric.replace(/[.,]/g, "");
    } else if (!/^\d+$/.test(numeric)) return null;
    const multiplier = {
      K: 1_000, MIL: 1_000, M: 1_000_000, MI: 1_000_000, MIO: 1_000_000,
      B: 1_000_000_000, "万": 10_000, "萬": 10_000
    }[suffix] || 1;
    const parsed = Number(numeric) * multiplier;
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  };
  const isVphText = (value) => /(?:\bVPH\b|views?\s*(?:per|\/|an)\s*hour)/i.test(String(value || ""));
  const set = (name, value, source, confidence = "high") => {
    if (result[name] !== null || value === null || value === undefined || value === "") return;
    if (name === "views" && isVphText(value)) return;
    const number = parseCount(value);
    if (number === null) return;
    result[name] = number;
    evidence[name] = { source, confidence, missing_reason: "" };
  };
  const inspect = (node, source, confidence = "high") => {
    if (!node || typeof node !== "object") return;
    const stats = node.stats || node.statistics || node.videoDetails || node.engagement || node;
    const statsV2 = node.statsV2 || {};
    set("views", stats.playCount ?? stats.viewCount ?? stats.view_count ?? stats.videoViewCount
      ?? stats.video_view_count ?? stats.play_count ?? statsV2.playCount ?? statsV2.play_count, source, confidence);
    set("likes", stats.diggCount ?? stats.likeCount ?? stats.edge_media_preview_like?.count
      ?? stats.edge_liked_by?.count ?? stats.like_count ?? statsV2.diggCount ?? statsV2.digg_count, source, confidence);
    set("comments", stats.commentCount ?? stats.edge_media_to_comment?.count
      ?? stats.edge_media_to_parent_comment?.count ?? stats.comment_count ?? statsV2.commentCount ?? statsV2.comment_count, source, confidence);
    set("shares", stats.shareCount ?? stats.share_count ?? statsV2.shareCount ?? statsV2.share_count, source, confidence);
  };
  const identityCandidates = (node) => {
    if (!node || typeof node !== "object") return [];
    return [...new Set([
      node.id, node.aweme_id, node.awemeId, node.itemId, node.item_id, node.shortcode, node.code, node.videoId, node.video_id
    ].map((value) => String(value ?? "").trim()).filter(Boolean))];
  };
  const urlMatchesIdentity = (node) => {
    const nodeUrl = String(node?.url ?? node?.contentUrl ?? node?.mainEntityOfPage ?? "");
    if (target.platform !== "Instagram") return nodeUrl.includes(String(target.video_id));
    return new RegExp(
      `/(?:reel|reels|p|tv)/${String(target.video_id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:/|$)`,
      "i"
    ).test(nodeUrl);
  };
  const inspectIdentityBoundSubtree = (rootNode, source, confidence = "high") => {
    const queue = [rootNode];
    const seen = new Set();
    let visited = 0;
    while (queue.length && visited < 6000) {
      const node = queue.shift();
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node); visited += 1;
      const candidates = identityCandidates(node);
      if (node !== rootNode && candidates.length
          && !candidates.includes(String(target.video_id)) && !urlMatchesIdentity(node)) continue;
      inspect(node, source, confidence);
      for (const child of Object.values(node)) if (child && typeof child === "object") queue.push(child);
    }
  };
  let identityMatchCount = 0;
  let identityRejectedCount = 0;
  const findMatching = (value, source, confidence = "high") => {
    const queue = [value];
    const seen = new Set();
    let visited = 0;
    while (queue.length && visited < 20000) {
      const node = queue.shift();
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node); visited += 1;
      const candidates = identityCandidates(node);
      const matched = candidates.includes(String(target.video_id)) || urlMatchesIdentity(node);
      if (matched) {
        identityMatchCount += 1;
        inspectIdentityBoundSubtree(node, source, confidence);
      } else if (candidates.length) {
        identityRejectedCount += 1;
      }
      for (const child of Object.values(node)) if (child && typeof child === "object") queue.push(child);
    }
  };
  let pageIdentityMismatch = false;
  let playbackState = "";
  if (target.platform === "YouTube") {
    playbackState = String(root.ytInitialPlayerResponse?.playabilityStatus?.status || "").toUpperCase();
    const details = root.ytInitialPlayerResponse?.videoDetails;
    const playerVideoId = String(details?.videoId || "");
    if (playerVideoId && playerVideoId !== String(target.video_id)) pageIdentityMismatch = true;
    if (playerVideoId === String(target.video_id)) {
      inspect(details, "ytInitialPlayerResponse.videoDetails");
      const textFrom = (value) => {
        if (value == null) return "";
        if (typeof value === "string" || typeof value === "number") return String(value).trim();
        return String(value.simpleText || value.content || value.text
          || value.runs?.map((item) => item.text).join("") || "").trim();
      };
      const countFrom = (value) => {
        const extract = (text) => String(text || "")
          .match(/(?:^|[^\d])([\d.,]+\s*(?:K|M|B|mio|mil|mi|万|萬)?)(?=$|[^\d])/i)?.[1] || null;
        const direct = extract(textFrom(value));
        if (direct || !value || typeof value !== "object") return direct;
        const queue = [value];
        const seen = new Set();
        let visited = 0;
        while (queue.length && visited < 300) {
          const node = queue.shift();
          if (!node || typeof node !== "object" || seen.has(node)) continue;
          seen.add(node); visited += 1;
          for (const [key, child] of Object.entries(node)) {
            if (/^(?:title|text|simpleText|content|label|accessibilityText|countText)$/i.test(key)) {
              const found = extract(textFrom(child));
              if (found) return found;
            }
            if (child && typeof child === "object") queue.push(child);
          }
        }
        return null;
      };
      const queue = [root.ytInitialData].filter(Boolean);
      const seen = new Set();
      let visited = 0;
      while (queue.length && visited < 12000
          && (result.views === null || result.likes === null || result.comments === null)) {
        const node = queue.shift();
        if (!node || typeof node !== "object" || seen.has(node)) continue;
        seen.add(node); visited += 1;
        if (result.views === null && node.videoDescriptionHeaderRenderer) {
          set("views", countFrom(node.videoDescriptionHeaderRenderer.views),
            "ytInitialData.videoDescriptionHeaderRenderer.views");
        }
        if (result.likes === null && node.likeButtonViewModel) {
          set("likes", countFrom(node.likeButtonViewModel), "ytInitialData.likeButtonViewModel");
        }
        if (result.likes === null && node.toggleButtonRenderer) {
          const label = textFrom(node.toggleButtonRenderer.defaultText)
            || textFrom(node.toggleButtonRenderer.accessibilityData?.accessibilityData?.label);
          if (!/dislike/i.test(label) && /(?:\blikes?\b|赞|讚)/i.test(label)) {
            set("likes", countFrom(label), "ytInitialData.toggleButtonRenderer");
          }
        }
        if (result.comments === null && node.commentsHeaderRenderer) {
          set("comments", countFrom(node.commentsHeaderRenderer.countText)
            || countFrom(node.commentsHeaderRenderer.commentCount)
            || countFrom(node.commentsHeaderRenderer), "ytInitialData.commentsHeaderRenderer");
        }
        if (result.comments === null && node.commentsEntryPointHeaderRenderer) {
          set("comments", countFrom(node.commentsEntryPointHeaderRenderer.commentCount)
            || countFrom(node.commentsEntryPointHeaderRenderer.countText)
            || countFrom(node.commentsEntryPointHeaderRenderer),
            "ytInitialData.commentsEntryPointHeaderRenderer");
        }
        if (result.comments === null && node.commentsFactoidRenderer) {
          set("comments", countFrom(node.commentsFactoidRenderer),
            "ytInitialData.commentsFactoidRenderer");
        }
        if (result.comments === null && node.commentCount != null
            && !node.commentRenderer && !node.commentThreadRenderer
            && !node.commentsHeaderRenderer && !node.commentsEntryPointHeaderRenderer) {
          set("comments", countFrom(node.commentCount), "ytInitialData.commentCount");
        }
        if (result.comments === null && Array.isArray(node.factoids)) {
          for (const factoid of node.factoids) {
            if (result.comments !== null) break;
            if (factoid?.commentsFactoidRenderer) {
              set("comments", countFrom(factoid.commentsFactoidRenderer),
                "ytInitialData.commentsFactoidRenderer");
              continue;
            }
            const renderer = factoid?.factoidRenderer;
            if (!renderer) continue;
            const label = textFrom(renderer.label) || textFrom(renderer.accessibilityText)
              || textFrom(renderer);
            if (/(?:comments?|comentários?|comentarios?|评论|評論)/i.test(label)) {
              set("comments", countFrom(renderer.value) || countFrom(renderer),
                "ytInitialData.factoidRenderer");
            }
          }
        }
        if (result.comments === null) {
          const panel = node.engagementPanelSectionListRenderer || node;
          const targetId = String(node.targetId || panel.targetId || "");
          if (/engagement-panel-comments-section/i.test(targetId)) {
            const header = panel.header?.engagementPanelTitleHeaderRenderer
              || node.header?.engagementPanelTitleHeaderRenderer
              || panel.engagementPanelTitleHeaderRenderer
              || node.engagementPanelTitleHeaderRenderer;
            set("comments", countFrom(header?.contextualInfo),
              "ytInitialData.engagementPanelTitleHeaderRenderer.contextualInfo");
          }
        }
        for (const child of Object.values(node)) if (child && typeof child === "object") queue.push(child);
      }
    }
  } else if (target.platform === "TikTok") {
    const takeVideoDetail = (blob, source, confidence = "medium") => {
      if (!blob || typeof blob !== "object") return;
      const scope = blob.__DEFAULT_SCOPE__ || blob;
      const detail = scope["webapp.video-detail"] || scope.videoDetail;
      const item = detail?.itemInfo?.itemStruct || detail?.itemInfo || detail?.itemStruct;
      if (!item || typeof item !== "object") return;
      const ids = identityCandidates(item);
      if (!ids.includes(String(target.video_id)) && !urlMatchesIdentity(item)) return;
      identityMatchCount += 1;
      inspectIdentityBoundSubtree(item, source, confidence);
    };
    takeVideoDetail(root.__UNIVERSAL_DATA_FOR_REHYDRATION__, "UNIVERSAL_DATA.webapp.video-detail", "medium");
    takeVideoDetail(root.__DEFAULT_SCOPE__, "DEFAULT_SCOPE.webapp.video-detail", "medium");
    findMatching(root.SIGI_STATE, "SIGI_STATE", "medium");
    findMatching(root.__UNIVERSAL_DATA_FOR_REHYDRATION__, "UNIVERSAL_DATA", "medium");
    findMatching(root.__DEFAULT_SCOPE__, "DEFAULT_SCOPE", "medium");
    for (const id of ["SIGI_STATE", "__UNIVERSAL_DATA_FOR_REHYDRATION__"]) {
      const text = String(doc?.getElementById?.(id)?.textContent || "");
      if (!text || text.length > 3_000_000 || !text.includes(String(target.video_id))) continue;
      try {
        const parsed = JSON.parse(text);
        if (id === "__UNIVERSAL_DATA_FOR_REHYDRATION__") {
          takeVideoDetail(parsed, "UNIVERSAL_DATA_SCRIPT.webapp.video-detail", "medium");
        }
        findMatching(parsed, id === "SIGI_STATE" ? "SIGI_STATE_SCRIPT" : "UNIVERSAL_DATA_SCRIPT", "medium");
      } catch (_) {}
    }
  } else if (target.platform === "Instagram") {
    findMatching(root.__additionalDataLoaded, "instagram_page_state", "medium");
    const extractObject = (text, startIndex = 0) => {
      const start = text.indexOf("{", startIndex);
      if (start < 0) return null;
      let depth = 0, inString = false, escaped = false;
      for (let index = start; index < text.length; index += 1) {
        const char = text[index];
        if (inString) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === '"') inString = false;
          continue;
        }
        if (char === '"') inString = true;
        else if (char === "{") depth += 1;
        else if (char === "}" && --depth === 0) {
          try { return JSON.parse(text.slice(start, index + 1)); } catch (_) { return null; }
        }
      }
      return null;
    };
    for (const script of Array.from(doc?.querySelectorAll?.("script") || []).slice(0, 250)) {
      const text = String(script.textContent || "");
      if (!text.includes(String(target.video_id)) || text.length > 3_000_000) continue;
      let state = null;
      try { state = JSON.parse(text); } catch (_) {
        const hint = text.includes("__additionalDataLoaded") ? text.indexOf(",") : 0;
        state = extractObject(text, Math.max(0, hint));
      }
      if (state) findMatching(state, "instagram_page_script", "medium");
    }
    const description = String(
      doc?.querySelector?.('meta[property="og:description"]')?.content
      || doc?.querySelector?.('meta[name="description"]')?.content
      || ""
    ).slice(0, 4000);
    const labeled = (labels) => description.match(new RegExp(
      `([\\d.,]+\\s*(?:K|M|B|mio|mil|mi|万|萬)?)\\s*(?:${labels})`, "i"
    ))?.[1];
    set("views", labeled("views?(?!\\s*(?:per|\\/|an)\\s*hour)|plays?|visualiza(?:ç|c)[õo]es?|reproducciones?|播放"), "instagram_meta_description", "medium");
    set("likes", labeled("likes?|curtidas?|me gusta|赞|讚"), "instagram_meta_description", "medium");
    set("comments", labeled("comments?|comentários?|comentarios?|评论|評論"), "instagram_meta_description", "medium");
    const overlayCount = "([\\d.,]+(?:\\s*(?:K|M|B|mio|mil|mi|万|萬))?)";
    for (const anchor of Array.from(doc?.querySelectorAll?.('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"], a[href*="/tv/"]') || [])) {
      const href = String(anchor.href || anchor.getAttribute?.("href") || "");
      const shortcode = href.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i)?.[1] || "";
      if (shortcode !== String(target.video_id)) continue;
      identityMatchCount += 1;
      let card = anchor;
      let parent = anchor.parentElement;
      for (let depth = 0; parent && depth < 5; depth += 1, parent = parent.parentElement) {
        const reelLinks = parent.querySelectorAll?.('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"], a[href*="/tv/"]') || [];
        if (reelLinks.length !== 1) break;
        card = parent;
      }
      try {
        card.dispatchEvent?.(new MouseEvent("mouseover", { bubbles: true }));
        card.dispatchEvent?.(new MouseEvent("mouseenter", { bubbles: true }));
      } catch (_) {}
      const overlayChunks = [card.innerText || card.textContent || ""];
      for (const node of card.querySelectorAll?.("[aria-label], svg") || []) {
        overlayChunks.push(node.getAttribute?.("aria-label") || "");
        overlayChunks.push(node.nextElementSibling?.textContent || "");
        overlayChunks.push(node.parentElement?.textContent || "");
      }
      const overlayText = overlayChunks.join(" ").replace(/\s+/g, " ").trim();
      const triple = overlayText.match(new RegExp(`${overlayCount}\\s*[/／]\\s*${overlayCount}\\s*[/／]\\s*${overlayCount}`, "i"));
      if (triple && !isVphText(triple[0]) && !isVphText(overlayText.slice(Math.max(0, (triple.index || 0) - 20), (triple.index || 0) + triple[0].length + 20))) {
        set("views", triple[1], "reel_card_overlay_triple", "medium");
        set("likes", triple[2], "reel_card_overlay_triple", "medium");
        set("comments", triple[3], "reel_card_overlay_triple", "medium");
      }
    }
  }
  for (const script of pageIdentityMismatch ? []
    : Array.from(doc?.querySelectorAll?.('script[type="application/ld+json"]') || [])) {
    try {
      const data = JSON.parse(script.textContent || "null");
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
      const identifiers = [...new Set([
        item?.identifier, item?.videoId, item?.shortcode, item?.code
      ].map((value) => String(value ?? "").trim()).filter(Boolean))];
        const url = String(item?.url ?? item?.contentUrl ?? "");
      if (!identifiers.includes(String(target.video_id)) && !url.includes(String(target.video_id))) continue;
      identityMatchCount += 1;
        for (const stat of Array.isArray(item?.interactionStatistic) ? item.interactionStatistic : []) {
          const type = String(stat?.interactionType?.["@type"] || "").toLowerCase();
          if (type.includes("watch")) set("views", stat.userInteractionCount, "json_ld");
          if (type.includes("like")) set("likes", stat.userInteractionCount, "json_ld");
          if (type.includes("comment")) set("comments", stat.userInteractionCount, "json_ld");
        }
      }
    } catch (_) {}
  }
  const fields = Object.fromEntries(Object.keys(result).map((name) => [name, evidence[name] || {
    source: "missing", confidence: "low", missing_reason: "not_exposed"
  }]));
  for (const name of Object.keys(result)) fields[name].value = result[name];
  const available = Object.values(result).filter((value) => value !== null).length;
  const authRequired = Boolean(doc?.querySelector?.('[data-e2e="login-modal"], form[action*="login"]'));
  const platformRestricted = Boolean(doc?.querySelector?.('iframe[src*="captcha"], [class*="challenge"], [data-e2e*="verify"]'));
  const playbackAuthRequired = playbackState === "LOGIN_REQUIRED";
  const playbackUnavailable = ["ERROR", "UNPLAYABLE", "CONTENT_CHECK_REQUIRED", "AGE_CHECK_REQUIRED"]
    .includes(playbackState);
  if (pageIdentityMismatch) {
    for (const name of Object.keys(result)) {
      result[name] = null;
      delete evidence[name];
      fields[name] = { value: null, source: "missing", confidence: "low", missing_reason: "video_identity_mismatch" };
    }
  }
  const verifiedAvailable = pageIdentityMismatch ? 0 : countCoreMetrics(result);
  const safeError = verifiedAvailable ? "" : pageIdentityMismatch ? "VIDEO_IDENTITY_MISMATCH"
    : platformRestricted ? "PLATFORM_RESTRICTED" : (authRequired || playbackAuthRequired) ? "AUTH_REQUIRED"
      : playbackUnavailable ? "PLAYBACK_UNAVAILABLE" : "METRICS_NOT_FOUND";
  return {
    capture_status: statusFromCoreMetrics(pageIdentityMismatch ? {} : result),
    safe_error_code: safeError,
    metrics: fields,
    diagnostic: {
      stage: verifiedAvailable ? "metrics_collected" : pageIdentityMismatch ? "video_identity_mismatch"
        : platformRestricted ? "platform_restricted" : (authRequired || playbackAuthRequired) ? "auth_required"
          : playbackUnavailable ? "playback_unavailable" : "metrics_not_found",
      playback_state: playbackState || "unknown",
      identity_match_count: identityMatchCount,
      identity_rejected_count: identityRejectedCount,
      login_required: authRequired || playbackAuthRequired,
      fields_present: Object.fromEntries(Object.entries(result).map(([name, value]) => [name, value !== null])),
      sources: Object.fromEntries(Object.entries(evidence).map(([name, value]) => [name, value.source])),
    },
  };
}

async function mergeTikTokPassiveMetrics(capture, tabId, pageUrl, identity) {
  const profile = (() => {
    try { return new URL(pageUrl).pathname.match(/^\/@([A-Za-z0-9._-]+)\/video\/\d+/)?.[1] || ""; }
    catch (_) { return ""; }
  })();
  let passive = null;
  try {
    const isolated = await chrome.scripting.executeScript({
      target: { tabId }, world: "ISOLATED",
      func: (expectedProfile, videoId) => {
        const runtime = globalThis.KOLConnectTikTokCapture;
        if (!runtime) return { state: "runtime_unavailable" };
        try {
          const snapshot = runtime.snapshot(expectedProfile);
          if (snapshot.stopped) return { state: "platform_restricted", reason: snapshot.stopped };
          const row = snapshot.items.find((item) => String(item.video_id) === String(videoId));
          return row ? { state: "matched", row } : { state: "video_identity_missing" };
        } catch (_) { return { state: "video_identity_mismatch" }; }
      },
      args: [profile, identity.video_id],
    });
    passive = isolated?.[0]?.result || null;
  } catch (_) { passive = { state: "runtime_unavailable" }; }
  const merged = {
    ...capture,
    metrics: { ...(capture?.metrics || {}) },
    diagnostic: { ...(capture?.diagnostic || {}) },
  };
  if (passive?.state === "matched") {
    for (const name of ["views", "likes", "comments", "shares"]) {
      const field = passive.row?.[name];
      if (field?.source !== "tiktok_item_list_api" || field?.confidence !== "high"
          || !Number.isSafeInteger(field.value) || field.value < 0) continue;
      merged.metrics[name] = { value: field.value, source: field.source, confidence: field.confidence, missing_reason: "" };
    }
    const available = countCorePublicationMetrics(merged.metrics);
    merged.capture_status = captureStatusFromPublicationMetrics(merged.metrics);
    merged.safe_error_code = available ? "" : "METRICS_NOT_FOUND";
    merged.diagnostic = {
      ...merged.diagnostic,
      stage: available ? "metrics_collected" : "metrics_not_found",
      passive_state: passive.state,
      fields_present: Object.fromEntries(Object.entries(merged.metrics).map(([name, field]) => [name, field?.value != null])),
    };
  } else if (!Object.values(merged.metrics || {}).some((field) => field?.value != null)) {
    merged.safe_error_code = passive?.state === "platform_restricted" ? "PLATFORM_RESTRICTED"
      : passive?.state === "video_identity_mismatch" ? "VIDEO_IDENTITY_MISMATCH"
        : passive?.state === "video_identity_missing" ? "VIDEO_IDENTITY_MISSING" : "SOURCE_UNAVAILABLE";
    merged.diagnostic = { ...merged.diagnostic, stage: passive?.state || "source_unavailable", passive_state: passive?.state };
  } else {
    merged.diagnostic = { ...merged.diagnostic, passive_state: passive?.state || "unmerged" };
  }
  return merged;
}

export async function collectPublicationFromTab(tabId, pageUrl, timeoutMs = 15000) {
  const identity = publicationIdentity(pageUrl);
  if (!identity) return { capture_status: "failed", safe_error_code: "UNSUPPORTED_PAGE", metrics: {}, diagnostic: { stage: "unsupported_page" } };
  try {
    const tab = await chrome.tabs?.get?.(tabId);
    const actualIdentity = publicationIdentity(tab?.url || pageUrl);
    if (actualIdentity && (actualIdentity.platform !== identity.platform || actualIdentity.video_id !== identity.video_id)) {
      return { identity, capture_status: "insufficient", safe_error_code: "VIDEO_IDENTITY_MISMATCH", metrics: {},
        diagnostic: { stage: "video_identity_mismatch" } };
    }
  } catch (_) {}
  const startedAt = Date.now();
  let capture = null;
  let bestCapture = null;
  let bestAvailable = 0;
  let attempts = 0;
  while (Date.now() - startedAt < timeoutMs) {
    const remaining = Math.max(1, timeoutMs - (Date.now() - startedAt));
    let timeoutId;
    let execution;
    try {
      execution = await Promise.race([
        chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: collectPublicationPage, args: [identity] }),
        new Promise((resolve) => { timeoutId = setTimeout(() => resolve(null), remaining); }),
      ]);
    } catch (_) {
      clearTimeout(timeoutId);
      return { identity, capture_status: "failed", safe_error_code: "COLLECTOR_NOT_STARTED", metrics: {}, diagnostic: { stage: "collector_not_started" } };
    }
    clearTimeout(timeoutId);
    if (!execution) return { identity, capture_status: "failed", safe_error_code: "CAPTURE_TIMEOUT", metrics: {}, diagnostic: { stage: "timeout" } };
    attempts += 1;
    capture = execution?.[0]?.result || {
      capture_status: "failed", safe_error_code: "COLLECTOR_UNAVAILABLE", metrics: {},
      diagnostic: { stage: "collector_unavailable" }
    };
    if (identity.platform === "TikTok") {
      capture = await mergeTikTokPassiveMetrics(capture, tabId, pageUrl, identity);
    }
    const available = countCorePublicationMetrics(capture.metrics);
    if (available > bestAvailable) {
      bestAvailable = available;
      bestCapture = capture;
    }
    if (capture.capture_status === "success"
        || ["PLATFORM_RESTRICTED", "VIDEO_IDENTITY_MISMATCH", "PLAYBACK_UNAVAILABLE"].includes(capture.safe_error_code)) break;
    if (capture.capture_status === "partial") {
      if (capture.metrics?.views?.value != null) break;
    }
    const waitMs = Math.min(500, timeoutMs - (Date.now() - startedAt));
    if (waitMs <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  if (bestCapture && bestAvailable > countCorePublicationMetrics(capture?.metrics)) capture = bestCapture;
  capture ||= { capture_status: "insufficient", safe_error_code: "EVIDENCE_NOT_FOUND", metrics: {}, diagnostic: {} };
  if (capture.capture_status === "insufficient" && capture.safe_error_code === "METRICS_NOT_FOUND") {
    capture.safe_error_code = "EVIDENCE_NOT_FOUND";
    capture.diagnostic = { ...(capture.diagnostic || {}), stage: "evidence_not_found", attempts };
  }
  capture.diagnostic = {
    ...(capture.diagnostic || {}), attempts,
    elapsed_ms: Math.max(0, Date.now() - startedAt),
  };
  if (identity.platform === "Instagram") {
    try {
      const stored = await chrome.storage.session.get(INSTAGRAM_RECENT_CACHE_KEY);
      capture = mergeInstagramRecentMetrics(capture, identity, stored?.[INSTAGRAM_RECENT_CACHE_KEY]);
    } catch (_) {}
    try {
      capture = await mergeInstagramOpenGridMetrics(capture, tabId, identity);
    } catch (_) {}
    try {
      capture = await mergeInstagramProfileGridMetrics(capture, tabId, pageUrl, identity);
    } catch (_) {}
    return { identity, ...capture };
  }
  if (identity.platform !== "TikTok") return { identity, ...capture };
  capture = await mergeTikTokPassiveMetrics(capture, tabId, pageUrl, identity);
  return { identity, ...capture };
}
