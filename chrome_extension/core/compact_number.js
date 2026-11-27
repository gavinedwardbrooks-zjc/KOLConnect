(() => {
  "use strict";

  // Shared K/M/B display for follower and view counts. Amounts, CPM, likes,
  // comments, and shares must not use this helper.
  function toNumber(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (value == null || value === "") return null;
    const number = Number(String(value).replace(/,/g, "").trim());
    return Number.isFinite(number) ? number : null;
  }

  function roundHalfUp(value, digits) {
    const factor = 10 ** digits;
    return Math.round((value + Number.EPSILON) * factor) / factor;
  }

  function stripZeros(value) {
    return value.toFixed(2).replace(/\.?0+$/, "");
  }

  function formatCompactCount(value, empty) {
    const blank = empty === undefined ? "--" : empty;
    if (value === null || value === undefined || value === "") return blank;
    const number = toNumber(value);
    if (number == null || number < 0) return String(value);
    if (number < 1000) {
      return Number.isInteger(number) ? String(number) : String(number);
    }
    const units = [
      { suffix: "B", divisor: 1_000_000_000 },
      { suffix: "M", divisor: 1_000_000 },
      { suffix: "K", divisor: 1_000 },
    ];
    for (let index = 0; index < units.length; index += 1) {
      const unit = units[index];
      if (number < unit.divisor) continue;
      let rounded = roundHalfUp(number / unit.divisor, 2);
      let suffix = unit.suffix;
      if (rounded >= 1000 && index > 0) {
        const higher = units[index - 1];
        rounded = roundHalfUp(number / higher.divisor, 2);
        suffix = higher.suffix;
      }
      return `${stripZeros(rounded)}${suffix}`;
    }
    return Number.isInteger(number) ? String(number) : String(number);
  }

  function formatExactCount(value, empty) {
    const blank = empty === undefined ? "--" : empty;
    if (value === null || value === undefined || value === "") return blank;
    const number = toNumber(value);
    if (number == null) return String(value);
    const locale = (globalThis.KOLConnectI18n?.getLocale?.() === "en") ? "en-US" : "zh-CN";
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(number);
  }

  globalThis.KOLConnectCompactNumber = { formatCompactCount, formatExactCount };
})();
