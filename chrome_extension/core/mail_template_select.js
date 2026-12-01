(function createMailTemplateSelect(global) {
  "use strict";

  const MAIL_LANGUAGES = ["en", "pt", "es", "zh", "ja", "ko", "id", "th", "vi", "fr", "de", "it", "ar", "hi", "ru", "tr", "ms"];
  const COUNTRY_ALIASES = {
    br: ["br", "bra", "brazil", "brasil", "brazilian", "巴西", "巴西联邦共和国"],
    cn: ["cn", "chn", "china", "prc", "中国", "中华人民共和国"],
    tw: ["tw", "twn", "taiwan", "台湾", "台灣"],
    hk: ["hk", "hkg", "hong kong", "hongkong", "香港"],
    us: ["us", "usa", "united states", "united states of america", "america", "美国", "美國"],
    gb: ["gb", "uk", "united kingdom", "great britain", "britain", "england", "英国", "英國"],
    pt: ["pt", "prt", "portugal", "葡萄牙"],
    es: ["es", "esp", "spain", "西班牙"],
    mx: ["mx", "mex", "mexico", "méxico", "墨西哥"],
    jp: ["jp", "jpn", "japan", "日本"],
    kr: ["kr", "kor", "korea", "south korea", "韩国", "韓國", "南韩"],
    id: ["id", "idn", "indonesia", "印尼", "印度尼西亚"],
    th: ["th", "tha", "thailand", "泰国", "泰國"],
    vn: ["vn", "vnm", "vietnam", "viet nam", "越南"],
    fr: ["fr", "fra", "france", "法国", "法國"],
    de: ["de", "deu", "germany", "deutschland", "德国", "德國"],
    it: ["it", "ita", "italy", "意大利"],
    in: ["in", "ind", "india", "印度"],
    ru: ["ru", "rus", "russia", "俄罗斯", "俄羅斯"],
    tr: ["tr", "tur", "turkey", "türkiye", "土耳其"],
    my: ["my", "mys", "malaysia", "马来西亚", "馬來西亞"],
    ar: ["ar", "arg", "argentina", "阿根廷"],
    co: ["co", "col", "colombia", "哥伦比亚", "哥倫比亞"],
  };
  const LANGUAGE_COUNTRY = { pt: "br", "pt-br": "br", zh: "cn", "zh-cn": "cn" };

  function canonicalMailLanguage(value) {
    const catalog = (typeof global !== "undefined" && global.KOLConnectCreatorLanguage)
      || (typeof globalThis !== "undefined" && globalThis.KOLConnectCreatorLanguage)
      || null;
    const mapped = catalog && typeof catalog.normalizeCreatorLanguage === "function"
      ? catalog.normalizeCreatorLanguage(value)
      : "";
    if (mapped) return mapped;
    const raw = String(value || "").trim();
    const lowered = raw.replace(/_/g, "-").toLowerCase();
    if (["en", "eng", "english"].includes(lowered)) return "en";
    if (["pt", "pt-br", "pt-pt", "por", "portuguese"].includes(lowered)) return "pt";
    if (["zh", "zh-cn", "zh-hans", "zh-tw", "zh-hant", "chi", "chinese"].includes(lowered)) return "zh";
    if (MAIL_LANGUAGES.includes(lowered)) return lowered;
    return raw;
  }

  function languagesMatch(left, right) {
    const first = canonicalMailLanguage(left);
    const second = canonicalMailLanguage(right);
    return Boolean(first && second && first === second);
  }

  function normalizeMailLanguage(value) {
    return canonicalMailLanguage(value);
  }

  function normalizeAudience(value) {
    const raw = String(value || "").trim().toLowerCase();
    return raw === "kol" || raw === "koc" ? raw : "";
  }

  function normalizeCountry(value) {
    const raw = String(value || "").trim().toLowerCase().replace(/[.,]/g, " ");
    if (!raw) return "";
    for (const [code, aliases] of Object.entries(COUNTRY_ALIASES)) {
      if (aliases.includes(raw)) return code;
    }
    if (/^[a-z]{2}$/.test(raw)) return raw;
    return raw;
  }

  function languageOf(template) {
    return normalizeMailLanguage(template?.language);
  }

  function audienceOf(template) {
    const raw = String(template?.audience_type || "all").trim().toLowerCase();
    return ["all", "kol", "koc"].includes(raw) ? raw : "all";
  }

  function templateCountry(template) {
    return normalizeCountry(template?.country || template?.country_code);
  }

  function countryMatches(template, country) {
    const wanted = normalizeCountry(country);
    if (!wanted) return false;
    const explicit = templateCountry(template);
    if (explicit && explicit === wanted) return true;
    const implied = LANGUAGE_COUNTRY[languageOf(template).toLowerCase()];
    if (implied && implied === wanted) return true;
    const name = String(template?.name || "").toLowerCase();
    const aliases = COUNTRY_ALIASES[wanted] || [wanted];
    return aliases.some(alias => alias && alias.length >= 2 && name.includes(alias));
  }

  function rankMailTemplates(templates, { language = "", audienceType = "", country = "" } = {}) {
    const items = (Array.isArray(templates) ? templates : []).filter(item => item && typeof item === "object");
    const wantedLanguage = normalizeMailLanguage(language);
    const wantedAudience = normalizeAudience(audienceType);
    const wantedCountry = normalizeCountry(country);
    let candidates = wantedLanguage
      ? items.filter(item => languagesMatch(languageOf(item), wantedLanguage))
      : items.slice();
    if (wantedAudience) {
      const tiered = candidates.filter(item => ["all", wantedAudience].includes(audienceOf(item)));
      if (tiered.length) candidates = tiered;
    }
    if (wantedCountry) {
      const layered = candidates.filter(item => countryMatches(item, wantedCountry));
      if (layered.length) candidates = layered;
    }
    return candidates.slice().sort((left, right) => {
      const leftAudience = audienceOf(left);
      const rightAudience = audienceOf(right);
      const leftTier = wantedAudience && leftAudience === wantedAudience ? 0 : leftAudience === "all" ? 1 : 2;
      const rightTier = wantedAudience && rightAudience === wantedAudience ? 0 : rightAudience === "all" ? 1 : 2;
      if (leftTier !== rightTier) return leftTier - rightTier;
      const leftCountry = wantedCountry && countryMatches(left, wantedCountry) ? 0 : 1;
      const rightCountry = wantedCountry && countryMatches(right, wantedCountry) ? 0 : 1;
      if (leftCountry !== rightCountry) return leftCountry - rightCountry;
      const byName = String(left.name || "").localeCompare(String(right.name || ""), undefined, { sensitivity: "base" });
      if (byName) return byName;
      return String(left.template_id || "").localeCompare(String(right.template_id || ""));
    });
  }

  function selectMailTemplate(templates, options) {
    return rankMailTemplates(templates, options)[0] || null;
  }

  function cycleMailTemplates(templates, currentId, options) {
    const ranked = rankMailTemplates(templates, options);
    if (!ranked.length) return null;
    const current = String(currentId || "");
    const index = ranked.findIndex(item => String(item.template_id || "") === current);
    return ranked[(index + 1) % ranked.length];
  }

  const api = {
    MAIL_LANGUAGES,
    canonicalMailLanguage,
    languagesMatch,
    normalizeMailLanguage,
    normalizeAudience,
    normalizeCountry,
    countryMatches,
    rankMailTemplates,
    selectMailTemplate,
    cycleMailTemplates,
  };
  global.KOLConnectMailTemplateSelect = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
