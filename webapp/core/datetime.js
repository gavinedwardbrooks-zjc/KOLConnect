(() => {
  "use strict";

  const TIME_ZONE = "Asia/Shanghai";
  const TIME_ZONE_LABEL = "北京时间";

  function parseTimestamp(value) {
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    const text = String(value ?? "").trim();
    if (!text) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function partsFor(date) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const get = (type) => parts.find((part) => part.type === type)?.value || "";
    return {
      year: get("year"),
      month: get("month"),
      day: get("day"),
      hour: get("hour"),
      minute: get("minute"),
      second: get("second"),
    };
  }

  function formatBeijingTime(value, fallback) {
    const parsed = parseTimestamp(value);
    if (parsed == null) {
      return fallback != null ? fallback : "";
    }
    if (typeof parsed === "string") return parsed;
    const part = partsFor(parsed);
    return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}:${part.second} ${TIME_ZONE_LABEL}`;
  }

  function formatBeijingDate(value, fallback) {
    const parsed = parseTimestamp(value);
    if (parsed == null) {
      return fallback != null ? fallback : "";
    }
    if (typeof parsed === "string") return parsed;
    const part = partsFor(parsed);
    return `${part.year}-${part.month}-${part.day}`;
  }

  globalThis.KOLConnectDateTime = {
    TIME_ZONE,
    TIME_ZONE_LABEL,
    parseTimestamp,
    formatBeijingTime,
    formatBeijingDate,
  };
})();
