(() => {
  "use strict";

  const WINDOWS = Object.freeze([
    { id: "12h", hours: 12, labelKey: "observationWindow12h", fallback: "近 12 小时" },
    { id: "24h", hours: 24, labelKey: "observationWindow24h", fallback: "近 24 小时" },
    { id: "72h", hours: 72, labelKey: "observationWindow72h", fallback: "近 72 小时" },
  ]);
  const DEFAULT_EXPANDED = 3;

  function parseTime(value) {
    const text = String(value ?? "").trim();
    if (!text) return null;
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
  }

  function groupObservationsByRecency(series, now = Date.now(), expandedCount = DEFAULT_EXPANDED) {
    const items = (Array.isArray(series) ? series : [])
      .map((item, index) => ({ item, index, time: parseTime(item?.observed_at) }))
      .filter((entry) => entry.time != null)
      .sort((left, right) => right.time - left.time || right.index - left.index);
    const hourMs = 60 * 60 * 1000;
    const buckets = WINDOWS.map((window, index) => {
      const minAge = index === 0 ? 0 : WINDOWS[index - 1].hours * hourMs;
      const maxAge = window.hours * hourMs;
      const windowItems = items
        .filter((entry) => {
          const age = now - entry.time;
          return age >= 0 && age < maxAge && age >= minAge;
        })
        .map((entry) => entry.item);
      return {
        id: window.id,
        hours: window.hours,
        labelKey: window.labelKey,
        fallback: window.fallback,
        items: windowItems,
        expanded: windowItems.slice(0, expandedCount),
        collapsed: windowItems.slice(expandedCount),
      };
    });
    const oldestLimit = WINDOWS[WINDOWS.length - 1].hours * hourMs;
    const olderItems = items
      .filter((entry) => now - entry.time >= oldestLimit)
      .map((entry) => entry.item);
    buckets.push({
      id: "older",
      hours: null,
      labelKey: "observationWindowOlder",
      fallback: "更早",
      items: olderItems,
      expanded: [],
      collapsed: olderItems,
    });
    return {
      windows: buckets,
      total: items.length,
      unparsed: (Array.isArray(series) ? series : []).filter((item) => parseTime(item?.observed_at) == null),
    };
  }

  globalThis.KOLConnectObservationHistory = {
    WINDOWS,
    DEFAULT_EXPANDED,
    groupObservationsByRecency,
  };
})();
