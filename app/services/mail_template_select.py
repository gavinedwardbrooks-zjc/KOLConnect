from __future__ import annotations

"""Deterministic mail-template ranking for compose auto-selection."""

from typing import Any, Iterable, Mapping, Sequence

from domain.creator_language import CREATOR_LANGUAGE_CODES, normalize_creator_language


MAIL_LANGUAGES = CREATOR_LANGUAGE_CODES
_COUNTRY_ALIASES: dict[str, frozenset[str]] = {
    "br": frozenset({"br", "bra", "brazil", "brasil", "brazilian", "巴西", "巴西联邦共和国"}),
    "cn": frozenset({"cn", "chn", "china", "prc", "中国", "中华人民共和国"}),
    "tw": frozenset({"tw", "twn", "taiwan", "台湾", "台灣"}),
    "hk": frozenset({"hk", "hkg", "hong kong", "hongkong", "香港"}),
    "us": frozenset({"us", "usa", "united states", "united states of america", "america", "美国", "美國"}),
    "gb": frozenset({"gb", "uk", "united kingdom", "great britain", "britain", "england", "英国", "英國"}),
    "pt": frozenset({"pt", "prt", "portugal", "葡萄牙"}),
    "es": frozenset({"es", "esp", "spain", "西班牙"}),
    "mx": frozenset({"mx", "mex", "mexico", "méxico", "墨西哥"}),
    "jp": frozenset({"jp", "jpn", "japan", "日本"}),
    "kr": frozenset({"kr", "kor", "korea", "south korea", "韩国", "韓國", "韩国", "南韩"}),
    "id": frozenset({"id", "idn", "indonesia", "印尼", "印度尼西亚"}),
    "th": frozenset({"th", "tha", "thailand", "泰国", "泰國"}),
    "vn": frozenset({"vn", "vnm", "vietnam", "viet nam", "越南"}),
    "fr": frozenset({"fr", "fra", "france", "法国", "法國"}),
    "de": frozenset({"de", "deu", "germany", "deutschland", "德国", "德國"}),
    "it": frozenset({"it", "ita", "italy", "意大利"}),
    "in": frozenset({"in", "ind", "india", "印度"}),
    "ru": frozenset({"ru", "rus", "russia", "俄罗斯", "俄羅斯"}),
    "tr": frozenset({"tr", "tur", "turkey", "türkiye", "土耳其"}),
    "my": frozenset({"my", "mys", "malaysia", "马来西亚", "馬來西亞"}),
    "ar": frozenset({"ar", "arg", "argentina", "阿根廷"}),
    "co": frozenset({"co", "col", "colombia", "哥伦比亚", "哥倫比亞"}),
}

_LANGUAGE_COUNTRY = {
    "pt": "br",
    "pt-br": "br",
    "zh": "cn",
    "zh-cn": "cn",
}


def canonical_mail_language(value: object) -> str:
    """Map template or creator languages onto the library ISO 639-1 list.

    Existing saved templates may still store pt-BR or zh-CN; those remain
    equivalent to pt and zh for matching and are not rewritten here.
    """
    mapped = normalize_creator_language(value)
    if mapped:
        return mapped
    return str(value or "").strip()


def languages_match(left: object, right: object) -> bool:
    first = canonical_mail_language(left)
    second = canonical_mail_language(right)
    return bool(first and second and first == second)


def normalize_mail_language(value: object) -> str:
    return canonical_mail_language(value)


def normalize_audience(value: object) -> str:
    raw = str(value or "").strip().casefold()
    if raw in {"kol", "koc"}:
        return raw
    return ""


def normalize_country(value: object) -> str:
    raw = str(value or "").strip().casefold()
    if not raw:
        return ""
    compact = raw.replace(".", " ").replace(",", " ")
    for code, aliases in _COUNTRY_ALIASES.items():
        if compact in aliases:
            return code
    if len(compact) == 2 and compact.isalpha():
        return compact
    return compact


def _template_country(template: Mapping[str, Any]) -> str:
    return normalize_country(template.get("country") or template.get("country_code"))


def _language_of(template: Mapping[str, Any]) -> str:
    return normalize_mail_language(template.get("language"))


def _audience_of(template: Mapping[str, Any]) -> str:
    raw = str(template.get("audience_type") or "all").strip().casefold()
    return raw if raw in {"all", "kol", "koc"} else "all"


def country_matches(template: Mapping[str, Any], country: object) -> bool:
    wanted = normalize_country(country)
    if not wanted:
        return False
    explicit = _template_country(template)
    if explicit and explicit == wanted:
        return True
    language = _language_of(template).casefold()
    implied = _LANGUAGE_COUNTRY.get(language)
    if implied and implied == wanted:
        return True
    name = str(template.get("name") or "").casefold()
    aliases = _COUNTRY_ALIASES.get(wanted, frozenset({wanted}))
    return any(alias and alias in name for alias in aliases if len(alias) >= 2)


def rank_mail_templates(
    templates: Sequence[Mapping[str, Any]] | None,
    *,
    language: object = "",
    audience_type: object = "",
    country: object = "",
) -> list[dict[str, Any]]:
    """Rank templates: language + tier first, then country when it also matches."""
    items = [dict(item) for item in templates or [] if isinstance(item, Mapping)]
    wanted_language = normalize_mail_language(language)
    wanted_audience = normalize_audience(audience_type)
    wanted_country = normalize_country(country)

    def language_ok(item: Mapping[str, Any]) -> bool:
        if not wanted_language:
            return True
        return languages_match(_language_of(item), wanted_language)

    candidates = [item for item in items if language_ok(item)]
    if wanted_audience:
        tiered = [item for item in candidates if _audience_of(item) in {wanted_audience, "all"}]
        if tiered:
            candidates = tiered
    if wanted_country:
        layered = [item for item in candidates if country_matches(item, wanted_country)]
        if layered:
            candidates = layered

    def sort_key(item: Mapping[str, Any]) -> tuple:
        audience = _audience_of(item)
        exact_tier = 0 if wanted_audience and audience == wanted_audience else 1 if audience == "all" else 2
        country_hit = 0 if wanted_country and country_matches(item, wanted_country) else 1
        name = str(item.get("name") or "")
        template_id = str(item.get("template_id") or "")
        return (exact_tier, country_hit, name.casefold(), template_id)

    return sorted(candidates, key=sort_key)


def select_mail_template(
    templates: Sequence[Mapping[str, Any]] | None,
    *,
    language: object = "",
    audience_type: object = "",
    country: object = "",
) -> dict[str, Any] | None:
    ranked = rank_mail_templates(
        templates, language=language, audience_type=audience_type, country=country
    )
    return ranked[0] if ranked else None


def cycle_mail_templates(
    templates: Sequence[Mapping[str, Any]] | None,
    current_id: object,
    *,
    language: object = "",
    audience_type: object = "",
    country: object = "",
) -> dict[str, Any] | None:
    ranked = rank_mail_templates(
        templates, language=language, audience_type=audience_type, country=country
    )
    if not ranked:
        return None
    current = str(current_id or "")
    index = next((i for i, item in enumerate(ranked) if str(item.get("template_id") or "") == current), -1)
    return ranked[(index + 1) % len(ranked)]
