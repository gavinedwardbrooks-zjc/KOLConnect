from __future__ import annotations

"""Creator-profile language codes, labels, aliases, and local auto-detection.

Storage is always an ISO 639-1 two-letter code. Email templates use the same
catalog, with a display-time mapping of pt-BR↔pt and zh-CN↔zh so existing
saved templates keep working. Portuguese is stored as "pt"; pt-BR is only an
alias that normalizes to pt. This module never infers country from language.
"""

import re
from collections.abc import Iterable

# code, English label, Chinese label, aliases
CREATOR_LANGUAGE_CATALOG: tuple[tuple[str, str, str, tuple[str, ...]], ...] = (
    ("en", "English", "英文", ("英语", "english", "en-us", "en-gb", "en_us", "en_gb", "eng")),
    ("pt", "Portuguese", "葡萄牙语", ("葡语", "portuguese", "português", "portugues", "pt-br", "pt_br", "pt-pt", "pt_pt", "por")),
    ("es", "Spanish", "西班牙语", ("西语", "spanish", "español", "espanol", "es-mx", "es_mx", "es-es", "es_es", "spa")),
    ("zh", "Chinese", "中文", ("汉语", "中文简体", "简体中文", "繁体中文", "中文繁体", "chinese", "zh-cn", "zh_cn", "zh-tw", "zh_tw", "zh-hans", "zh-hant", "zh_hans", "zh_hant", "cmn", "chi")),
    ("ja", "Japanese", "日语", ("日文", "japanese", "日本語", "jpn")),
    ("ko", "Korean", "韩语", ("韩文", "朝鲜语", "korean", "한국어", "kor")),
    ("id", "Indonesian", "印度尼西亚语", ("印尼语", "indonesian", "bahasa indonesia", "ind")),
    ("th", "Thai", "泰语", ("泰文", "thai", "ภาษาไทย", "tha")),
    ("vi", "Vietnamese", "越南语", ("vietnamese", "tiếng việt", "tieng viet", "vie")),
    ("fr", "French", "法语", ("法文", "french", "français", "francais", "fra", "fre")),
    ("de", "German", "德语", ("德文", "german", "deutsch", "deu", "ger")),
    ("it", "Italian", "意大利语", ("意语", "italian", "italiano", "ita")),
    ("ar", "Arabic", "阿拉伯语", ("arabic", "العربية", "ara")),
    ("hi", "Hindi", "印地语", ("hindi", "हिन्दी", "hin")),
    ("ru", "Russian", "俄语", ("俄文", "russian", "русский", "rus")),
    ("tr", "Turkish", "土耳其语", ("turkish", "türkçe", "turkce", "tur")),
    ("ms", "Malay", "马来语", ("malay", "bahasa melayu", "msa", "may")),
)

CREATOR_LANGUAGE_CODES: tuple[str, ...] = tuple(item[0] for item in CREATOR_LANGUAGE_CATALOG)

_LABELS = {code: {"en": en, "zh": zh} for code, en, zh, _aliases in CREATOR_LANGUAGE_CATALOG}

_MISSING = {"", "--", "n/a", "unknown", "null", "none", "und", "zxx"}


def _alias_key(value: object) -> str:
    text = str(value or "").strip().casefold()
    text = text.replace("_", "-")
    text = re.sub(r"[\s.]+", " ", text)
    return text


_ALIASES: dict[str, str] = {}
for _code, _en, _zh, _aliases in CREATOR_LANGUAGE_CATALOG:
    for _alias in (_code, _en, _zh, *_aliases):
        _ALIASES[_alias_key(_alias)] = _code
        _ALIASES[_alias_key(_alias).replace("-", "")] = _code
        _ALIASES[_alias_key(_alias).replace(" ", "")] = _code


def normalize_creator_language(value: object) -> str | None:
    """Return an ISO 639-1 code, or None when the value is empty or unknown."""
    raw = str(value or "").strip()
    if not raw:
        return None
    key = _alias_key(raw)
    if key in _MISSING:
        return None
    if key in _ALIASES:
        return _ALIASES[key]
    # Accept "en (English)", "pt（葡萄牙语）", "en-US", "zh-Hans-CN".
    compact = re.sub(r"[\s（()）]+", " ", raw).strip()
    first = re.split(r"[\s/（(,-]", raw, maxsplit=1)[0].strip()
    for candidate in (compact, first, first.replace("_", "-")):
        mapped = _ALIASES.get(_alias_key(candidate))
        if mapped:
            return mapped
    base = re.split(r"[-_]", first)[0].strip().casefold()
    if base in CREATOR_LANGUAGE_CODES:
        return base
    return _ALIASES.get(_alias_key(base))


def preserved_language_tag(value: object) -> str:
    """Return the stored language tag without collapsing pt-BR/zh-CN to pt/zh."""
    raw = str(value or "").strip()
    if not raw:
        return ""
    compact = raw.replace("_", "-")
    if re.fullmatch(r"[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){1,3}", compact):
        parts = compact.split("-")
        normalized_parts = [parts[0].lower()]
        for part in parts[1:]:
            if len(part) == 4 and part.isalpha():
                normalized_parts.append(part.title())
            elif len(part) == 2 and part.isalpha():
                normalized_parts.append(part.upper())
            else:
                normalized_parts.append(part.lower())
        return "-".join(normalized_parts)
    return normalize_creator_language(raw) or ""


def creator_language_label(code: object, ui_language: object = "zh") -> str:
    """Return a UI label such as '英文（en）' or 'English (en)'.

    Already-saved region tags such as pt-BR or zh-CN are shown as
    '葡萄牙语（pt-BR）' / '中文（zh-CN）' and are not rewritten to pt/zh.
    """
    raw = str(code or "").strip()
    normalized = normalize_creator_language(raw)
    if not normalized:
        return ""
    stored = preserved_language_tag(raw)
    display_code = stored if stored else normalized
    # Catalog values stay on the ISO 639-1 code; only keep a longer tag when
    # the stored value itself carries a region or script (pt-BR, zh-CN).
    if display_code.casefold() == normalized or "-" not in display_code:
        display_code = normalized
    ui = "en" if str(ui_language or "").strip().casefold().startswith("en") else "zh"
    name = _LABELS[normalized][ui]
    return f"{name} ({display_code})" if ui == "en" else f"{name}（{display_code}）"


def creator_language_options(ui_language: object = "zh") -> list[dict[str, str]]:
    """Return dropdown options with stored value and display label."""
    return [
        {"value": code, "label": creator_language_label(code, ui_language)}
        for code in CREATOR_LANGUAGE_CODES
    ]


# Distinctive word lists for Latin-script languages. Keep these conservative:
# auto-fill only happens when one language clearly dominates.
_LATIN_WORDS: dict[str, tuple[str, ...]] = {
    "en": ("the", "and", "you", "for", "with", "this", "that", "from", "have", "your", "are", "not", "business", "contact", "collab", "collaboration"),
    "pt": ("você", "voce", "não", "nao", "para", "com", "uma", "mais", "aqui", "sobre", "contato", "negócio", "negocio", "parceria", "colab", "bem-vindo", "bem vindo"),
    "es": ("que", "una", "para", "con", "por", "más", "mas", "este", "esta", "como", "sobre", "contacto", "colaborar", "negocio", "hola"),
    "fr": ("les", "une", "des", "pour", "dans", "que", "est", "avec", "plus", "sur", "nous", "vous", "collaboration", "contactez"),
    "de": ("und", "der", "die", "das", "ich", "nicht", "sie", "mit", "ein", "eine", "auf", "für", "fur", "zusammenarbeit", "kontakt"),
    "it": ("che", "per", "con", "una", "sono", "più", "piu", "questo", "della", "collaborazione", "contatto", "ciao"),
    "id": ("yang", "dan", "untuk", "dengan", "tidak", "ini", "saya", "kami", "ada", "kerja", "sama", "kontak", "kolaborasi"),
    "vi": ("và", "của", "cua", "là", "la", "không", "khong", "trong", "một", "mot", "này", "nay", "hợp tác", "hop tac", "liên hệ", "lien he"),
    "tr": ("ve", "bir", "için", "icin", "bu", "ile", "değil", "degil", "daha", "işbirliği", "isbirligi", "iletişim", "iletisim"),
    "ms": ("yang", "dan", "untuk", "dengan", "tidak", "ini", "saya", "kami", "adalah", "kerjasama", "hubungi"),
}

# Scripts that uniquely identify a language in this catalog.
_SCRIPT_RANGES: tuple[tuple[str, int, int], ...] = (
    ("ko", 0xAC00, 0xD7AF),
    ("ja", 0x3040, 0x309F),  # Hiragana
    ("ja", 0x30A0, 0x30FF),  # Katakana
    ("ar", 0x0600, 0x06FF),
    ("ru", 0x0400, 0x04FF),
    ("th", 0x0E00, 0x0E7F),
    ("hi", 0x0900, 0x097F),
)

_HAN_RANGE = (0x4E00, 0x9FFF)

_DETECT_MIN_LETTERS = 12
_DETECT_MARGIN = 1.8
_DETECT_MIN_HITS = 3
# Prefer creator/channel declarations. Do not use <html lang> or og:locale on
# social profile pages; those usually reflect the viewer UI language.
_OFFICIAL_RE = re.compile(
    r'"(?:inLanguage|defaultLanguage|channelLanguage|authorLanguage|profileLanguage)"\s*:\s*"([a-zA-Z]{2,3}(?:[-_][a-zA-Z]{2,8})?)"',
    re.I,
)


def extract_official_language(html: object) -> str | None:
    """Return a catalog language officially declared for the creator/channel."""
    text = str(html or "")
    if not text:
        return None
    for match in _OFFICIAL_RE.finditer(text):
        mapped = normalize_creator_language(match.group(1))
        if mapped:
            return mapped
    return None


def _script_counts(text: str) -> dict[str, int]:
    counts: dict[str, int] = {}
    han = 0
    letters = 0
    for char in text:
        code = ord(char)
        if char.isalpha() or (0x4E00 <= code <= 0x9FFF) or (0xAC00 <= code <= 0xD7AF) or (0x3040 <= code <= 0x30FF):
            letters += 1
        matched = False
        for lang, start, end in _SCRIPT_RANGES:
            if start <= code <= end:
                counts[lang] = counts.get(lang, 0) + 1
                matched = True
                break
        if not matched and _HAN_RANGE[0] <= code <= _HAN_RANGE[1]:
            han += 1
    if han:
        # Japanese bios almost always include kana; Han alone is treated as Chinese.
        if counts.get("ja"):
            counts["ja"] = counts["ja"] + han
        else:
            counts["zh"] = counts.get("zh", 0) + han
    counts["_letters"] = letters
    return counts


def _latin_scores(text: str) -> dict[str, int]:
    tokens = re.findall(r"[a-zA-ZÀ-ÿ]+", text.casefold())
    if not tokens:
        return {}
    scores: dict[str, int] = {}
    for lang, words in _LATIN_WORDS.items():
        word_set = set(words)
        scores[lang] = sum(1 for token in tokens if token in word_set)
    return scores


def detect_creator_language(
    text: object,
    *,
    official: object = None,
) -> str | None:
    """Detect a catalog language from official markup first, then local text.

    Auto-fill only when one language clearly dominates. No networked model is
    used, and country is never inferred from the result.
    """
    official_code = normalize_creator_language(official) if official not in (None, "") else None
    if official_code is None:
        official_code = extract_official_language(official) if official not in (None, "") else None
    if official_code:
        return official_code

    sample = str(text or "").strip()
    if not sample:
        return None

    # If the caller passed raw HTML as text, prefer an official declaration.
    official_from_text = extract_official_language(sample) if "<" in sample[:500] or "inLanguage" in sample else None
    if official_from_text:
        return official_from_text

    scripts = _script_counts(sample)
    letters = scripts.pop("_letters", 0)
    script_candidates = {lang: count for lang, count in scripts.items() if count}
    if script_candidates:
        top_lang, top_count = max(script_candidates.items(), key=lambda item: item[1])
        second = sorted(script_candidates.values(), reverse=True)[1] if len(script_candidates) > 1 else 0
        if top_count >= 8 and (second == 0 or top_count / second >= _DETECT_MARGIN):
            # Require the winning script to cover a clear majority of letters.
            if letters == 0 or top_count / max(letters, 1) >= 0.45:
                return top_lang

    scores = _latin_scores(sample)
    ranked = sorted(((lang, score) for lang, score in scores.items() if score), key=lambda item: item[1], reverse=True)
    if not ranked:
        return None
    top_lang, top_score = ranked[0]
    second_score = ranked[1][1] if len(ranked) > 1 else 0
    token_count = len(re.findall(r"[a-zA-ZÀ-ÿ]+", sample))
    if (
        top_score >= _DETECT_MIN_HITS
        and (second_score == 0 or top_score / second_score >= _DETECT_MARGIN)
        and (letters >= _DETECT_MIN_LETTERS or token_count >= 8)
    ):
        return top_lang
    return None


def detect_from_profile_page(html: object, *extra_text: object) -> str | None:
    """Detect language from a profile page: official declaration first, then bio/text."""
    official = extract_official_language(html)
    if official:
        return official
    parts = [str(html or "")]
    parts.extend(str(item or "") for item in extra_text)
    # Prefer visible-ish text over huge raw HTML dumps: use extra text first.
    combined = "\n".join(str(item or "") for item in extra_text if str(item or "").strip())
    detected = detect_creator_language(combined, official=None) if combined else None
    return detected