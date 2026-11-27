from __future__ import annotations

"""Pure normalization helpers shared by storage, analytics, and assistants."""

import math
import re
from decimal import Decimal, ROUND_HALF_UP
from typing import Any


_MISSING_VALUES = {"", "--", "n/a", "unknown", "null", "none"}
_COUNTRIES = {
    "BR": ("BRA", "Brazil", "Brasil", "巴西"),
    "US": ("USA", "United States", "United States of America", "美国"),
    "MX": ("MEX", "Mexico", "México", "墨西哥"),
    "AR": ("ARG", "Argentina", "阿根廷"),
    "CL": ("CHL", "Chile", "智利"),
    "CO": ("COL", "Colombia", "哥伦比亚"),
    "PE": ("PER", "Peru", "Perú", "秘鲁"),
    "ES": ("ESP", "Spain", "España", "西班牙"),
    "PT": ("PRT", "Portugal", "葡萄牙"),
    "GB": ("GBR", "United Kingdom", "UK", "英国"),
    "FR": ("FRA", "France", "法国"),
    "DE": ("DEU", "Germany", "Deutschland", "德国"),
    "IT": ("ITA", "Italy", "Italia", "意大利"),
    "JP": ("JPN", "Japan", "日本"),
    "KR": ("KOR", "South Korea", "Korea", "韩国"),
    "CN": ("CHN", "China", "中国"),
    "TW": ("TWN", "Taiwan", "台湾"),
    "HK": ("HKG", "Hong Kong", "香港"),
    "SG": ("SGP", "Singapore", "新加坡"),
    "ID": ("IDN", "Indonesia", "印度尼西亚", "印尼"),
    "TH": ("THA", "Thailand", "泰国"),
    "VN": ("VNM", "Vietnam", "越南"),
    "PH": ("PHL", "Philippines", "菲律宾"),
    "MY": ("MYS", "Malaysia", "马来西亚"),
    "IN": ("IND", "India", "印度"),
    "CA": ("CAN", "Canada", "加拿大"),
    "AU": ("AUS", "Australia", "澳大利亚"),
}


def _country_key(value: object) -> str:
    return re.sub(r"[\s._-]+", " ", str(value or "").strip()).casefold()


_COUNTRY_ALIASES = {
    _country_key(alias): code
    for code, aliases in _COUNTRIES.items()
    for alias in (code, *aliases)
}


def normalize_country(value: object) -> str | None:
    """Return a recognized ISO alpha-2 identity without guessing regions."""
    key = _country_key(value)
    return None if not key or key in _MISSING_VALUES else _COUNTRY_ALIASES.get(key)


def extract_country(value: object) -> str | None:
    """Find one unambiguous supported country alias in natural-language text."""
    text = str(value or "").casefold()
    matches = {
        code
        for alias, code in _COUNTRY_ALIASES.items()
        if (re.fullmatch(r"[a-z]{2,3}", alias) and re.search(rf"\b{re.escape(alias)}\b", text))
        or (not re.fullmatch(r"[a-z]{2,3}", alias) and alias in _country_key(text))
    }
    return next(iter(matches)) if len(matches) == 1 else None


def normalize_number(value: object, *, integer: bool = False) -> float | int | None:
    """Normalize a non-negative finite number, including K/M/B shorthand."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        number = float(value)
    else:
        raw = str(value).strip()
        if raw.casefold() in _MISSING_VALUES:
            return None
        match = re.fullmatch(
            r"([0-9]+(?:\.[0-9]+)?)\s*([kKmMbB])?",
            raw.replace(",", ""),
        )
        if not match:
            return None
        multiplier = {
            "": 1,
            "k": 1_000,
            "m": 1_000_000,
            "b": 1_000_000_000,
        }[(match.group(2) or "").casefold()]
        number = float(match.group(1)) * multiplier
    if not math.isfinite(number) or number < 0:
        return None
    if integer:
        return int(round(number)) if number.is_integer() else None
    return int(number) if number.is_integer() else number


def normalize_followers(value: object) -> int | None:
    number = normalize_number(value)
    if number is None:
        return None
    amount = float(number)
    return int(amount) if amount.is_integer() else None


def parse_human_count(value: object) -> int | None:
    """Parse a non-negative count, including compact units used in public metrics.

    Accepts plain integers and compact units: K, M, B, 千, 万, mil, mi, and mio.
    The mil / mi / mio suffixes are general multilingual count units, not
    locale-specific currency shorthand. Returns None for blank or unparsable input.
    """
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        number = float(value)
        if not math.isfinite(number) or number < 0:
            return None
        return int(round(number))

    raw = str(value).strip()
    if not raw or raw.casefold() in _MISSING_VALUES or raw in {"—", "-"}:
        return None
    raw = re.sub(
        r"\b(followers?|subscribers?|seguidores?|inscritos?|suscriptores?|abonn[ée]s?|views?|visualiza(?:ção|ções)|vistas?)\b",
        "",
        raw,
        flags=re.IGNORECASE,
    )
    raw = re.sub(r"(?:粉丝|粉絲|次观看|次觀看|播放(?:量|次数|次數)?)", "", raw)
    raw = re.sub(r"\s+", " ", raw).strip().casefold()
    if not raw:
        return None

    multiplier_match = re.search(
        r"[\d.,]\s*(?:(mio|mil|mi|m|k|b)(?![a-z])|(万|萬|億|亿|千|仟))",
        raw,
        flags=re.IGNORECASE,
    )
    unit = ""
    if multiplier_match:
        unit = (multiplier_match.group(1) or multiplier_match.group(2) or "").casefold()
    numeric_text = re.sub(r"[^\d.,-]", "", raw)
    if not numeric_text or numeric_text == "-":
        return None

    if unit:
        if "," in numeric_text and "." in numeric_text:
            last_comma = numeric_text.rfind(",")
            last_dot = numeric_text.rfind(".")
            decimal_separator = "," if last_comma > last_dot else "."
            thousands = "." if decimal_separator == "," else ","
            numeric_text = numeric_text.replace(thousands, "").replace(decimal_separator, ".")
        elif "," in numeric_text:
            numeric_text = numeric_text.replace(",", ".")
    elif re.fullmatch(r"\d{1,3}(?:[.,]\d{3})+", numeric_text):
        numeric_text = re.sub(r"[.,]", "", numeric_text)
    elif "," in numeric_text and "." not in numeric_text:
        numeric_text = numeric_text.replace(",", ".")
    else:
        numeric_text = numeric_text.replace(",", "")

    try:
        number = float(numeric_text)
    except ValueError:
        return None
    if not math.isfinite(number) or number < 0:
        return None
    multipliers = {
        "k": 1_000,
        "mil": 1_000,
        "千": 1_000,
        "仟": 1_000,
        "m": 1_000_000,
        "mi": 1_000_000,
        "mio": 1_000_000,
        "b": 1_000_000_000,
        "万": 10_000,
        "萬": 10_000,
        "億": 100_000_000,
        "亿": 100_000_000,
    }
    return int(round(number * multipliers.get(unit, 1)))


def is_views_per_hour_text(value: object) -> bool:
    return bool(re.search(r"(?:\bVPH\b|views?\s*(?:per|/|an)\s*hour)", str(value or ""), flags=re.IGNORECASE))


def format_compact_number(value: object, empty: str = "--") -> str:
    """Format a follower or view count with K/M/B shorthand in every locale."""
    if value is None or value == "":
        return empty
    if isinstance(value, bool):
        return empty
    if isinstance(value, (int, float)):
        if not math.isfinite(float(value)) or float(value) < 0:
            return empty
        amount = float(value)
    else:
        number = normalize_number(value)
        if number is None:
            parsed = parse_human_count(value)
            if parsed is None:
                return empty
            amount = float(parsed)
        else:
            amount = float(number)
    if amount < 1_000:
        return str(int(amount)) if amount.is_integer() else str(amount)
    units = (("B", 1_000_000_000), ("M", 1_000_000), ("K", 1_000))
    for index, (suffix, divisor) in enumerate(units):
        if amount < divisor:
            continue
        quantized = (Decimal(str(amount)) / Decimal(divisor)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if quantized >= 1000 and index > 0:
            higher_suffix, higher_divisor = units[index - 1]
            quantized = (Decimal(str(amount)) / Decimal(higher_divisor)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            suffix = higher_suffix
        rendered = format(quantized, "f").rstrip("0").rstrip(".")
        return f"{rendered}{suffix}"
    return str(int(amount)) if amount.is_integer() else str(amount)


def normalize_tags(value: Any) -> list[str]:
    values = value if isinstance(value, (list, tuple, set)) else re.split(r"[,，]", str(value or ""))
    result: list[str] = []
    seen: set[str] = set()
    for item in values:
        tag = str(item or "").strip()
        key = tag.casefold()
        if tag and key not in seen:
            result.append(tag)
            seen.add(key)
    return result
