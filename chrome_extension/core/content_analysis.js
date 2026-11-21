import { normalizeText, parseHumanCount } from "./normalize.js";

export const CONTENT_ANALYSIS_TIMEOUT_MS = 90000;
export const CONTENT_DETAIL_CONCURRENCY = 2;
export const CONTENT_DETAIL_DELAY_MS = 900;
const CONTENT_RANGE_VALUES = new Map([
  ["items:7", { type: "last_n_posts", value: 7 }],
  ["items:30", { type: "last_n_posts", value: 30 }],
  ["days:7", { type: "last_n_days", value: 7 }],
  ["days:30", { type: "last_n_days", value: 30 }]
]);

export function normalizeContentRange(input, fallbackLimit = 30) {
  if (input == null || input === "") {
    const legacyLimit = Math.max(1, Math.min(100, Number(fallbackLimit) || 30));
    return { key: `items:${legacyLimit}`, type: "last_n_posts", value: legacyLimit };
  }
  let key = "";
  if (typeof input === "string") key = input;
  else if (input && typeof input === "object") {
    const type = String(input.type || input.kind || "");
    const value = Number(input.value ?? input.amount);
    if (type === "last_n_posts") key = `items:${value}`;
    else if (type === "last_n_days") key = `days:${value}`;
    else if (typeof input.key === "string") key = input.key;
  }
  const selected = CONTENT_RANGE_VALUES.get(key);
  if (selected) return { key, ...selected };
  return { key: "items:30", type: "last_n_posts", value: 30 };
}

export function metric(value, source = "", confidence = "missing", missingReason = "") {
  const parsed = parseHumanCount(value);
  return {
    value: parsed,
    source: parsed == null ? "" : normalizeText(source),
    confidence: parsed == null ? "missing" : confidence,
    missing_reason: parsed == null ? normalizeText(missingReason) : ""
  };
}

function normalizedMetric(value, source = "", confidence = "missing", missingReason = "") {
  if (value && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, "value")) {
    return {
      ...value,
      ...metric(
        value.value,
        value.source || source,
        value.confidence || confidence,
        value.missing_reason || missingReason
      )
    };
  }
  return metric(value, source, confidence, missingReason);
}

export function publishedAt(value, rawText = "", source = "", confidence = "missing", missingReason = "", estimated = false) {
  let normalized = null;
  if (value != null && value !== "") {
    const numeric = Number(value);
    const date = Number.isFinite(numeric)
      ? new Date(numeric < 10_000_000_000 ? numeric * 1000 : numeric)
      : new Date(value);
    if (!Number.isNaN(date.getTime())) normalized = date.toISOString();
  }
  return {
    value: normalized,
    raw_text: normalizeText(rawText || value),
    is_estimated: Boolean(normalized && estimated),
    source: normalized ? normalizeText(source) : "",
    confidence: normalized ? confidence : "missing",
    missing_reason: normalized ? "" : normalizeText(missingReason)
  };
}

export function parsePublishedText(rawText, now = new Date()) {
  const raw = normalizeText(rawText);
  if (!raw) return { value: null, is_estimated: false };
  const exact = new Date(raw);
  if (!Number.isNaN(exact.getTime()) && !/ago|há|hace|前$/i.test(raw)) {
    return { value: exact.toISOString(), is_estimated: false };
  }
  const patterns = [
    { regex: /(\d+)\s*(seconds?|segundos?|秒)\s*(?:ago|atrás|前)?/i, ms: 1000 },
    { regex: /(\d+)\s*(minutes?|minutos?|分钟)\s*(?:ago|atrás|前)?/i, ms: 60_000 },
    { regex: /(\d+)\s*(hours?|horas?|小时)\s*(?:ago|atrás|前)?/i, ms: 3_600_000 },
    { regex: /(\d+)\s*(days?|dias?|天)\s*(?:ago|atrás|前)?/i, ms: 86_400_000 },
    { regex: /(\d+)\s*(weeks?|semanas?|周)\s*(?:ago|atrás|前)?/i, ms: 604_800_000 },
    { regex: /(\d+)\s*(months?|meses?|个月|月)\s*(?:ago|atrás|前)?/i, ms: 2_629_746_000 },
    { regex: /(\d+)\s*(years?|anos?|años?|年)\s*(?:ago|atrás|前)?/i, ms: 31_556_952_000 }
  ];
  for (const { regex, ms } of patterns) {
    const match = raw.match(regex);
    if (!match) continue;
    return {
      value: new Date(now.getTime() - Number(match[1]) * ms).toISOString(),
      is_estimated: true
    };
  }
  return { value: null, is_estimated: false };
}

export function engagementRate(views, likes, comments) {
  if (views?.value > 0 && likes?.value != null && comments?.value != null) {
    return {
      value: ((likes.value + comments.value) / views.value) * 100,
      missing_reason: ""
    };
  }
  return {
    value: null,
    missing_reason: "Likes or comments were not publicly available."
  };
}

export function contentItem(raw = {}) {
  const views = normalizedMetric(
    raw.views, raw.views_source, raw.views_confidence || "medium", raw.views_missing_reason
  );
  const likes = normalizedMetric(
    raw.likes, raw.likes_source, raw.likes_confidence || "medium", raw.likes_missing_reason
  );
  const comments = normalizedMetric(
    raw.comments, raw.comments_source, raw.comments_confidence || "medium", raw.comments_missing_reason
  );
  const shares = normalizedMetric(
    raw.shares, raw.shares_source, raw.shares_confidence || "medium", raw.shares_missing_reason
  );
  const publishedState = raw.published_at && typeof raw.published_at === "object"
    ? raw.published_at : {};
  const published = publishedAt(
    raw.published_at && typeof raw.published_at === "object"
      ? publishedState.value
      : raw.published_at,
    publishedState.raw_text || raw.published_raw_text,
    publishedState.source || raw.published_source,
    publishedState.confidence || raw.published_confidence || "medium",
    publishedState.missing_reason || raw.published_missing_reason,
    publishedState.is_estimated ?? raw.published_estimated
  );
  return {
    platform: normalizeText(raw.platform),
    ...(raw.capture_layer ? {
      capture_layer: raw.capture_layer,
      observed_at: raw.observed_at,
      field_provenance: raw.field_provenance,
    } : {}),
    content_type: normalizeText(raw.content_type),
    video_id: normalizeText(raw.video_id),
    video_url: normalizeText(raw.video_url),
    title: normalizeText(raw.title) || null,
    is_pinned: typeof raw.is_pinned === "boolean" ? raw.is_pinned : null,
    views,
    likes,
    comments,
    shares,
    published_at: published,
    engagement_rate: engagementRate(views, likes, comments)
  };
}

export function inferSourceOrderNewestFirst(rawItems = []) {
  const times = [];
  for (const raw of rawItems) {
    if (raw?.is_pinned === true) continue;
    const published = raw?.published_at && typeof raw.published_at === "object"
      ? raw.published_at.value
      : raw?.published_at;
    if (published == null || published === "") continue;
    const numeric = Number(published);
    const date = Number.isFinite(numeric)
      ? new Date(numeric < 10_000_000_000 ? numeric * 1000 : numeric)
      : new Date(published);
    if (!Number.isNaN(date.getTime())) times.push(date.getTime());
  }
  if (times.length < 2) return false;
  let inversions = 0;
  for (let index = 1; index < times.length; index += 1) {
    if (times[index] > times[index - 1] + 1000) inversions += 1;
  }
  return inversions / (times.length - 1) <= 0.25;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function calculateViewSummary(contents = []) {
  const validViews = contents
    .map((item) => item?.views?.value)
    .filter((value) => value != null && value !== "")
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value >= 0);
  const sumViews = validViews.reduce((sum, value) => sum + value, 0);
  return {
    valid_views_count: validViews.length,
    sum_views: sumViews,
    minimum_views: validViews.length ? Math.min(...validViews) : null,
    maximum_views: validViews.length ? Math.max(...validViews) : null,
    average_views: validViews.length ? sumViews / validViews.length : null,
    median_views: median(validViews)
  };
}

export function ensureContentSummaryConsistency(analysis = {}) {
  const validation = calculateViewSummary(Array.isArray(analysis.contents) ? analysis.contents : []);
  const consistent = validation.valid_views_count === Number(analysis.valid_views_count || 0)
    && validation.average_views === analysis.average_views
    && validation.median_views === analysis.median_views;
  if (consistent) {
    return { ...analysis, summary_validation: validation };
  }
  return {
    ...analysis,
    capture_status: "failed",
    error: "CONTENT_VIEW_SUMMARY_MISMATCH",
    summary_validation: validation
  };
}

export function finalizeContentAnalysis(rawItems = [], options = {}) {
  const maximumCount = Math.max(1, Number(options.maximumCount) || 30);
  const range = normalizeContentRange(options.range, options.limit);
  const requestedCount = range.type === "last_n_posts"
    ? Math.max(1, Math.min(maximumCount, range.value))
    : maximumCount;
  const seen = new Set();
  const discovered = [];
  for (const raw of rawItems) {
    const item = contentItem(raw);
    const key = item.video_id || item.video_url;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    discovered.push(item);
  }

  const pinned = discovered.filter((item) => item.is_pinned);
  let eligible = options.excludePinned === false
    ? discovered
    : discovered.filter((item) => !item.is_pinned);
  const hasPublishedTimes = eligible.some((item) => item.published_at.value);
  const sortingBasis = hasPublishedTimes ? "published_at_then_platform_order" : "platform_order";
  if (hasPublishedTimes) {
    eligible = eligible
      .map((item, index) => ({ item, index }))
      .sort((left, right) => {
        const a = left.item.published_at.value ? Date.parse(left.item.published_at.value) : null;
        const b = right.item.published_at.value ? Date.parse(right.item.published_at.value) : null;
        if (a == null && b == null) return left.index - right.index;
        if (a == null) return 1;
        if (b == null) return -1;
        return b - a || left.index - right.index;
      })
      .map(({ item }) => item);
  }
  const rangeEligibleCount = eligible.length;
  const unknownPublishTimeCount = eligible.filter((item) => !item.published_at.value).length;
  const knownPublishTimeCount = rangeEligibleCount - unknownPublishTimeCount;
  let cutoff = null;
  let dateBoundaryReached = false;
  if (range.type === "last_n_days") {
    const now = Number.isFinite(options.now) ? options.now : Date.now();
    cutoff = now - range.value * 24 * 60 * 60 * 1000;
    dateBoundaryReached = options.sourceOrderNewestFirst === true && eligible.some((item) => {
      const value = item.published_at.value ? Date.parse(item.published_at.value) : NaN;
      return Number.isFinite(value) && value < cutoff;
    });
    eligible = eligible.filter((item) => {
      const value = item.published_at.value ? Date.parse(item.published_at.value) : NaN;
      return Number.isFinite(value) && value >= cutoff;
    });
  }
  const contents = range.type === "last_n_days" ? eligible : eligible.slice(0, requestedCount);
  const summaryValidation = calculateViewSummary(contents);
  const views = contents.map((item) => item.views.value).filter((value) => value != null);
  const validPublished = contents.filter((item) => item.published_at.value).length;
  const engagementItems = contents.filter((item) => item.engagement_rate.value != null);
  const totalEngagementViews = engagementItems.reduce((sum, item) => sum + item.views.value, 0);
  const totalInteractions = engagementItems.reduce(
    (sum, item) => sum + item.likes.value + item.comments.value,
    0
  );
  const returnedCount = contents.length;
  const usableContentCount = contents.filter((item) => (
    item.views.value != null
    || item.likes.value != null
    || item.comments.value != null
    || item.shares.value != null
    || item.published_at.value != null
  )).length;
  const viewCoverage = returnedCount ? views.length / returnedCount : 0;
  const publishTimeCoverage = returnedCount ? validPublished / returnedCount : 0;
  const engagementCoverage = returnedCount ? engagementItems.length / returnedCount : 0;
  let captureStatus = "unavailable";
  if (returnedCount >= 10 && viewCoverage >= 0.8) captureStatus = "success";
  else if (usableContentCount > 0) captureStatus = "partial_success";
  const statusReason = captureStatus === "success"
    ? "CONTENT_CAPTURE_COMPLETE"
    : captureStatus === "partial_success"
      ? "PARTIAL_PUBLIC_DATA"
      : returnedCount > 0
        ? "NO_USABLE_RECENT_CONTENT"
        : "NO_CONTENT_FOUND";
  const sourceExhausted = options.sourceExhausted === true;
  const sourceLimitReached = options.sourceLimitReached === true;
  const rangeCoverageComplete = range.type === "last_n_days"
    ? unknownPublishTimeCount === 0 && (sourceExhausted || dateBoundaryReached)
    : contents.length >= range.value || sourceExhausted;
  const coverageReasons = [];
  if (range.type === "last_n_days" && unknownPublishTimeCount) coverageReasons.push("PUBLISHED_TIME_MISSING");
  if (sourceLimitReached) coverageReasons.push("SOURCE_LIMIT_REACHED");
  if (range.type === "last_n_days" && !sourceExhausted && !dateBoundaryReached) {
    coverageReasons.push("TIME_BOUNDARY_NOT_PROVEN");
  }
  if (range.type === "last_n_posts" && contents.length < range.value && !sourceExhausted) {
    coverageReasons.push("REQUESTED_POST_COUNT_NOT_REACHED");
  }

  return {
    capture_range: range,
    requested_count: requestedCount,
    discovered_count: discovered.length,
    range_eligible_count: rangeEligibleCount,
    known_publish_time_count: knownPublishTimeCount,
    unknown_publish_time_count: unknownPublishTimeCount,
    range_coverage: {
      status: rangeCoverageComplete ? "complete" : "partial",
      complete: rangeCoverageComplete,
      cutoff_at: cutoff == null ? null : new Date(cutoff).toISOString(),
      source_exhausted: sourceExhausted,
      source_limit_reached: sourceLimitReached,
      date_boundary_reached: dateBoundaryReached,
      reasons: coverageReasons
    },
    excluded_pinned_count: options.excludePinned === false ? 0 : pinned.length,
    returned_count: returnedCount,
    usable_content_count: usableContentCount,
    valid_views_count: summaryValidation.valid_views_count,
    valid_publish_time_count: validPublished,
    valid_engagement_count: engagementItems.length,
    view_coverage: viewCoverage,
    publish_time_coverage: publishTimeCoverage,
    engagement_coverage: engagementCoverage,
    average_views: summaryValidation.average_views,
    median_views: summaryValidation.median_views,
    weighted_engagement_rate: totalEngagementViews > 0
      ? (totalInteractions / totalEngagementViews) * 100
      : null,
    sorting_basis: sortingBasis,
    content_type: contents[0]?.content_type || normalizeText(options.contentType),
    capture_status: captureStatus,
    status_reason: statusReason,
    missing_field_summary: {
      views: returnedCount - views.length,
      published_at: returnedCount - validPublished,
      engagement_rate: returnedCount - engagementItems.length
    },
    summary_validation: summaryValidation,
    contents
  };
}

export function failedContentAnalysis(message, options = {}) {
  const result = finalizeContentAnalysis([], options);
  result.capture_status = "failed";
  result.error = normalizeText(message) || "Recent content analysis failed.";
  result.status_reason = /login|required/i.test(result.error)
    ? "LOGIN_REQUIRED"
    : /captcha|challenge|blocked|restricted/i.test(result.error)
      ? "ACCESS_RESTRICTED"
      : /supported creator profile|unsupported/i.test(result.error)
        ? "UNSUPPORTED_STATE"
        : "CAPTURE_FAILED";
  return result;
}

function abortError() {
  const error = new Error("CONTENT_ANALYSIS_CANCELLED");
  error.name = "AbortError";
  return error;
}

export async function sleepWithSignal(delay, signal) {
  if (signal?.aborted) throw abortError();
  await new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delay);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function mapWithConcurrency(items, worker, options = {}) {
  const concurrency = Math.max(1, Math.min(2, Number(options.concurrency) || 2));
  const delay = Math.max(0, Number(options.delay) || CONTENT_DETAIL_DELAY_MS);
  const signal = options.signal;
  const results = new Array(items.length);
  let nextIndex = 0;
  let completed = 0;

  async function runWorker() {
    while (true) {
      if (signal?.aborted) throw abortError();
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      let attempt = 0;
      while (attempt < 2) {
        try {
          results[index] = await worker(items[index], index, signal);
          break;
        } catch (error) {
          if (error?.name === "AbortError") throw error;
          attempt += 1;
          if (attempt >= 2) {
            results[index] = items[index];
            break;
          }
        }
      }
      completed += 1;
      options.onProgress?.({ phase: "details", current: completed, total: items.length });
      if (nextIndex < items.length) await sleepWithSignal(delay, signal);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runWorker));
  return results;
}
