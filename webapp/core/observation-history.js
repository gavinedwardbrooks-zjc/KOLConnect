(() => {
  "use strict";

  const WINDOWS = Object.freeze([
    { id: "12h", hours: 12, labelKey: "observationWindow12h", fallback: "近 12 小时" },
    { id: "24h", hours: 24, labelKey: "observationWindow24h", fallback: "近 24 小时" },
    { id: "3d", hours: 72, labelKey: "observationWindow3d", fallback: "近 3 天" },
  ]);
  const DEFAULT_WINDOW = "12h";
  const DEFAULT_EXPANDED = 3;

  function parseTime(value) {
    const text = String(value ?? "").trim();
    if (!text) return null;
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
  }

  function sortedObservations(series) {
    return (Array.isArray(series) ? series : [])
      .map((item, index) => ({ item, index, time: parseTime(item?.observed_at) }))
      .filter((entry) => entry.time != null)
      .sort((left, right) => right.time - left.time || right.index - left.index);
  }

  function observationsInWindow(series, windowId, now = Date.now(), expandedCount = DEFAULT_EXPANDED) {
    const window = WINDOWS.find((item) => item.id === windowId) || WINDOWS[0];
    const items = sortedObservations(series);
    const maxAge = window.hours * 60 * 60 * 1000;
    const windowItems = items
      .filter((entry) => {
        const age = now - entry.time;
        return age >= 0 && age < maxAge;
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
  }

  function countObservationsByWindow(series, now = Date.now()) {
    const counts = {};
    for (const window of WINDOWS) {
      counts[window.id] = observationsInWindow(series, window.id, now).items.length;
    }
    return counts;
  }

  function groupObservationsByRecency(series, now = Date.now(), expandedCount = DEFAULT_EXPANDED) {
    const items = sortedObservations(series);
    return {
      windows: WINDOWS.map((window) => observationsInWindow(series, window.id, now, expandedCount)),
      total: items.length,
      unparsed: (Array.isArray(series) ? series : []).filter((item) => parseTime(item?.observed_at) == null),
    };
  }

  globalThis.KOLConnectObservationHistory = {
    WINDOWS,
    DEFAULT_WINDOW,
    DEFAULT_EXPANDED,
    parseTime,
    observationsInWindow,
    countObservationsByWindow,
    groupObservationsByRecency,
  };
})();
