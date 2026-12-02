(function registerCreatorLanguage(global) {
  "use strict";

  const CATALOG = [
    ["en", "English", "英文", ["英语", "english", "en-us", "en-gb", "en_us", "en_gb", "eng"]],
    ["pt", "Portuguese", "葡萄牙语", ["葡语", "portuguese", "português", "portugues", "pt-br", "pt_br", "pt-pt", "pt_pt", "por"]],
    ["es", "Spanish", "西班牙语", ["西语", "spanish", "español", "espanol", "es-mx", "es_mx", "es-es", "es_es", "spa"]],
    ["zh", "Chinese", "中文", ["汉语", "中文简体", "简体中文", "繁体中文", "中文繁体", "chinese", "zh-cn", "zh_cn", "zh-tw", "zh_tw", "zh-hans", "zh-hant", "zh_hans", "zh_hant", "cmn", "chi"]],
    ["ja", "Japanese", "日语", ["日文", "japanese", "日本語", "jpn"]],
    ["ko", "Korean", "韩语", ["韩文", "朝鲜语", "korean", "한국어", "kor"]],
    ["id", "Indonesian", "印度尼西亚语", ["印尼语", "indonesian", "bahasa indonesia", "ind"]],
    ["th", "Thai", "泰语", ["泰文", "thai", "ภาษาไทย", "tha"]],
    ["vi", "Vietnamese", "越南语", ["vietnamese", "tiếng việt", "tieng viet", "vie"]],
    ["fr", "French", "法语", ["法文", "french", "français", "francais", "fra", "fre"]],
    ["de", "German", "德语", ["德文", "german", "deutsch", "deu", "ger"]],
    ["it", "Italian", "意大利语", ["意语", "italian", "italiano", "ita"]],
    ["ar", "Arabic", "阿拉伯语", ["arabic", "العربية", "ara"]],
    ["hi", "Hindi", "印地语", ["hindi", "हिन्दी", "hin"]],
    ["ru", "Russian", "俄语", ["俄文", "russian", "русский", "rus"]],
    ["tr", "Turkish", "土耳其语", ["turkish", "türkçe", "turkce", "tur"]],
    ["ms", "Malay", "马来语", ["malay", "bahasa melayu", "msa", "may"]],
  ];

  const CODES = CATALOG.map(item => item[0]);
  const LABELS = Object.fromEntries(CATALOG.map(item => [item[0], { en: item[1], zh: item[2] }]));
  const MISSING = new Set(["", "--", "n/a", "unknown", "null", "none", "und", "zxx"]);

  function aliasKey(value) {
    return String(value || "").trim().toLowerCase().replace(/_/g, "-").replace(/[\s.]+/g, " ");
  }

  const ALIASES = {};
  for (const [code, en, zh, aliases] of CATALOG) {
    for (const alias of [code, en, zh, ...aliases]) {
      ALIASES[aliasKey(alias)] = code;
      ALIASES[aliasKey(alias).replace(/-/g, "")] = code;
      ALIASES[aliasKey(alias).replace(/ /g, "")] = code;
    }
  }

  function normalizeCreatorLanguage(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const key = aliasKey(raw);
    if (MISSING.has(key)) return "";
    if (ALIASES[key]) return ALIASES[key];
    const first = raw.split(/[\s/（(,-]/)[0].trim();
    for (const candidate of [raw, first, first.replace(/_/g, "-")]) {
      const mapped = ALIASES[aliasKey(candidate)];
      if (mapped) return mapped;
    }
    const base = first.split(/[-_]/)[0].trim().toLowerCase();
    if (CODES.includes(base)) return base;
    return ALIASES[aliasKey(base)] || "";
  }

  function isEnglishUi(uiLanguage) {
    return String(uiLanguage || "").trim().toLowerCase().startsWith("en");
  }

  function preservedLanguageTag(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const compact = raw.replace(/_/g, "-");
    if (/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){1,3}$/.test(compact)) {
      const parts = compact.split("-");
      return [parts[0].toLowerCase(), ...parts.slice(1).map(part => {
        if (part.length === 4 && /^[A-Za-z]+$/.test(part)) return part[0].toUpperCase() + part.slice(1).toLowerCase();
        if (part.length === 2 && /^[A-Za-z]+$/.test(part)) return part.toUpperCase();
        return part.toLowerCase();
      })].join("-");
    }
    return normalizeCreatorLanguage(raw);
  }

  function formatCreatorLanguage(code, uiLanguage) {
    const raw = String(code || "").trim();
    const normalized = normalizeCreatorLanguage(raw);
    if (!normalized) return "";
    const stored = preservedLanguageTag(raw);
    let displayCode = stored || normalized;
    if (displayCode.toLowerCase() === normalized || !displayCode.includes("-")) displayCode = normalized;
    const name = LABELS[normalized][isEnglishUi(uiLanguage) ? "en" : "zh"];
    return isEnglishUi(uiLanguage) ? `${name} (${displayCode})` : `${name}（${displayCode}）`;
  }

  function languageOptions(uiLanguage) {
    return CODES.map(code => ({ value: code, label: formatCreatorLanguage(code, uiLanguage) }));
  }

  const LATIN_WORDS = {
    en: ["the", "and", "you", "for", "with", "this", "that", "from", "have", "your", "are", "not", "business", "contact", "collab", "collaboration"],
    pt: ["você", "voce", "não", "nao", "para", "com", "uma", "mais", "aqui", "sobre", "contato", "negócio", "negocio", "parceria", "colab", "bem-vindo", "bem vindo"],
    es: ["que", "una", "para", "con", "por", "más", "mas", "este", "esta", "como", "sobre", "contacto", "colaborar", "negocio", "hola"],
    fr: ["les", "une", "des", "pour", "dans", "que", "est", "avec", "plus", "sur", "nous", "vous", "collaboration", "contactez"],
    de: ["und", "der", "die", "das", "ich", "nicht", "sie", "mit", "ein", "eine", "auf", "für", "fur", "zusammenarbeit", "kontakt"],
    it: ["che", "per", "con", "una", "sono", "più", "piu", "questo", "della", "collaborazione", "contatto", "ciao"],
    id: ["yang", "dan", "untuk", "dengan", "tidak", "ini", "saya", "kami", "ada", "kerja", "sama", "kontak", "kolaborasi"],
    vi: ["và", "của", "cua", "là", "la", "không", "khong", "trong", "một", "mot", "này", "nay", "hợp tác", "hop tac", "liên hệ", "lien he"],
    tr: ["ve", "bir", "için", "icin", "bu", "ile", "değil", "degil", "daha", "işbirliği", "isbirligi", "iletişim", "iletisim"],
    ms: ["yang", "dan", "untuk", "dengan", "tidak", "ini", "saya", "kami", "adalah", "kerjasama", "hubungi"],
  };

  const SCRIPT_RANGES = [
    ["ko", 0xAC00, 0xD7AF],
    ["ja", 0x3040, 0x309F],
    ["ja", 0x30A0, 0x30FF],
    ["ar", 0x0600, 0x06FF],
    ["ru", 0x0400, 0x04FF],
    ["th", 0x0E00, 0x0E7F],
    ["hi", 0x0900, 0x097F],
  ];

  function extractOfficialLanguage(html, doc) {
    const sources = [];
    if (doc) {
      const nodes = doc.querySelectorAll("script[type='application/ld+json'], script");
      for (const node of nodes) sources.push(node.textContent || "");
    }
    sources.push(String(html || ""));
    const pattern = /"(?:inLanguage|defaultLanguage|channelLanguage|authorLanguage|profileLanguage)"\s*:\s*"([a-zA-Z]{2,3}(?:[-_][a-zA-Z]{2,8})?)"/i;
    for (const text of sources) {
      const match = String(text || "").match(pattern);
      const mapped = normalizeCreatorLanguage(match?.[1] || "");
      if (mapped) return mapped;
    }
    return "";
  }

  function scriptCounts(text) {
    const counts = {};
    let han = 0;
    let letters = 0;
    for (const char of text) {
      const code = char.codePointAt(0);
      if (/\p{L}/u.test(char)) letters += 1;
      let matched = false;
      for (const [lang, start, end] of SCRIPT_RANGES) {
        if (code >= start && code <= end) {
          counts[lang] = (counts[lang] || 0) + 1;
          matched = true;
          break;
        }
      }
      if (!matched && code >= 0x4E00 && code <= 0x9FFF) han += 1;
    }
    if (han) {
      if (counts.ja) counts.ja += han;
      else counts.zh = (counts.zh || 0) + han;
    }
    return { counts, letters };
  }

  function latinScores(text) {
    const tokens = text.toLowerCase().match(/[a-zà-ÿ]+/gi) || [];
    const scores = {};
    for (const [lang, words] of Object.entries(LATIN_WORDS)) {
      const set = new Set(words);
      scores[lang] = tokens.filter(token => set.has(token)).length;
    }
    return { scores, tokenCount: tokens.length };
  }

  function detectCreatorLanguage(text, official, doc) {
    const officialCode = normalizeCreatorLanguage(official) || extractOfficialLanguage(official || "", doc);
    if (officialCode) return officialCode;
    const sample = String(text || "").trim();
    if (!sample) return "";
    if (sample.includes("inLanguage") || sample.slice(0, 500).includes("<")) {
      const declared = extractOfficialLanguage(sample, doc);
      if (declared) return declared;
    }
    const { counts, letters } = scriptCounts(sample);
    const scriptEntries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (scriptEntries.length) {
      const [topLang, topCount] = scriptEntries[0];
      const second = scriptEntries[1]?.[1] || 0;
      if (topCount >= 8 && (second === 0 || topCount / second >= 1.8) && (letters === 0 || topCount / Math.max(letters, 1) >= 0.45)) {
        return topLang;
      }
    }
    const { scores, tokenCount } = latinScores(sample);
    const ranked = Object.entries(scores).filter(([, score]) => score > 0).sort((a, b) => b[1] - a[1]);
    if (!ranked.length) return "";
    const [topLang, topScore] = ranked[0];
    const secondScore = ranked[1]?.[1] || 0;
    if (topScore >= 3 && (secondScore === 0 || topScore / secondScore >= 1.8) && (letters >= 12 || tokenCount >= 8)) {
      return topLang;
    }
    return "";
  }

  function mailLanguageFromCreator(value) {
    const code = normalizeCreatorLanguage(value);
    if (code === "pt") return "pt-BR";
    if (code === "zh") return "zh-CN";
    if (code === "en") return "en";
    const raw = String(value || "").trim();
    if (/^(en|pt-BR|zh-CN)$/i.test(raw)) {
      return raw.toLowerCase() === "en" ? "en" : (raw.toLowerCase() === "pt-br" ? "pt-BR" : "zh-CN");
    }
    return "en";
  }

  function fillLanguageSelect(select, { value, uiLanguage, includeEmpty = true, emptyLabel = "" } = {}) {
    if (!select) return;
    const raw = String(value != null ? value : select.value || "").trim();
    const stored = preservedLanguageTag(raw) || raw;
    const current = normalizeCreatorLanguage(raw);
    select.replaceChildren();
    if (includeEmpty) {
      const empty = document.createElement("option");
      empty.value = "";
      empty.textContent = emptyLabel || (isEnglishUi(uiLanguage) ? "Not set" : "未选择");
      select.appendChild(empty);
    }
    for (const option of languageOptions(uiLanguage)) {
      const node = document.createElement("option");
      node.value = option.value;
      node.textContent = option.label;
      select.appendChild(node);
    }
    const exact = stored || raw;
    if (exact && ![...select.options].some(option => option.value === exact)) {
      const extra = document.createElement("option");
      extra.value = exact;
      extra.textContent = formatCreatorLanguage(exact, uiLanguage) || exact;
      select.appendChild(extra);
      select.value = exact;
    } else if (exact && [...select.options].some(option => option.value === exact)) {
      select.value = exact;
    } else if (current) {
      select.value = current;
    } else {
      select.value = "";
    }
  }

  const api = {
    codes: CODES,
    normalize: normalizeCreatorLanguage,
    format: formatCreatorLanguage,
    preserved: preservedLanguageTag,
    options: languageOptions,
    extractOfficial: extractOfficialLanguage,
    detect: detectCreatorLanguage,
    mailLanguageFromCreator,
    fillSelect: fillLanguageSelect,
  };

  global.KOLConnectCreatorLanguage = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);