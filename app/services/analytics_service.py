from __future__ import annotations

"""Read-only descriptive analytics built from existing Creator data."""

import json
import math
from datetime import date
from statistics import median
from typing import Any, Protocol

from creator_repository import CreatorRepository
from domain.money import grouped_amounts


class CreatorAnalyticsSource(Protocol):
    def getCreators(self, include_archived: bool = False) -> list[dict[str, Any]]: ...


class CampaignCreatorAnalyticsSource(Protocol):
    def getCampaignCreators(
        self,
        campaign_id: str = "",
        creator_id: str = "",
        *,
        include_archived: bool = False,
    ) -> list[dict[str, Any]]: ...


class AnalyticsService:
    """Build read-only analytics from existing Creator-domain records."""

    PLATFORMS = ("tiktok", "instagram", "youtube")

    def __init__(
        self,
        creator_repository: CreatorAnalyticsSource,
        campaign_creator_repository: CampaignCreatorAnalyticsSource,
        publication_performance_repository: Any | None = None,
    ) -> None:
        self._creator_repository = creator_repository
        self._campaign_creator_repository = campaign_creator_repository
        self._publication_performance_repository = publication_performance_repository

    def _performance_rows(self, **filters) -> list[dict[str, Any]]:
        if self._publication_performance_repository is None:
            raise RuntimeError("Publication performance analytics requires SQLite authority.")
        return self._publication_performance_repository.analytics_rows(**filters)

    def get_campaign_performance(self, campaign_id: str, campaign_creator_id: str | None = None) -> dict[str, Any]:
        from services.performance_analytics import campaign_performance

        rows = self._performance_rows(campaign_id=campaign_id)
        relation_id = str(campaign_creator_id or "").strip()
        if relation_id:
            rows = [row for row in rows if str(row.get("campaign_creator_id") or "") == relation_id]
        return {"campaign_id": campaign_id, **campaign_performance(rows)}

    def get_creator_historical_performance(self, creator_id: str) -> dict[str, Any]:
        from services.performance_analytics import creator_historical_performance

        return {"creator_id": creator_id, **creator_historical_performance(self._performance_rows(creator_id=creator_id))}

    def get_creator_historical_performance_many(self, creator_ids: list[str]) -> dict[str, dict[str, Any]]:
        from services.performance_analytics import creator_historical_performance

        wanted = {str(value) for value in creator_ids if str(value)}
        if not wanted:
            return {}
        grouped = {creator_id: [] for creator_id in wanted}
        for row in self._performance_rows(creator_ids=sorted(wanted)):
            creator_id = str(row.get("creator_id") or "")
            if creator_id in grouped:
                grouped[creator_id].append(row)
        return {
            creator_id: {"creator_id": creator_id, **creator_historical_performance(rows)}
            for creator_id, rows in grouped.items()
        }

    def get_publication_performance(self, campaign_creator_id: str, publication_id: str) -> dict[str, Any]:
        from services.performance_analytics import _group_publications, publication_trend

        rows = self._performance_rows(
            campaign_creator_id=campaign_creator_id,
            publication_id=publication_id,
        )
        publications = _group_publications(rows)
        if publication_id not in publications:
            raise ValueError("实际发布内容不存在或不属于该合作关系。")
        return publication_trend(publications[publication_id])

    def _with_publication_metrics(self, relations: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if self._publication_performance_repository is None:
            return relations
        from services.performance_analytics import publication_metric_totals_by_relation

        totals = publication_metric_totals_by_relation(self._publication_performance_repository.analytics_rows())
        overlaid: list[dict[str, Any]] = []
        for relation in relations:
            relation_id = str(relation.get("id") or relation.get("campaign_creator_id") or "")
            metrics = totals.get(relation_id, {})
            overlaid.append({
                **relation,
                "views": metrics.get("views"),
                "likes": metrics.get("likes"),
                "comments": metrics.get("comments"),
            })
        return overlaid

    def get_platform_analytics(self) -> dict[str, Any]:

        creators = self._creator_repository.getCreators(include_archived=False)
        relations = self._campaign_creator_repository.getCampaignCreators(
            include_archived=False
        )
        return self.build_platform_analytics(creators, self._with_publication_metrics(relations))

    def get_geography_analytics(self) -> dict[str, Any]:
        creators = self._creator_repository.getCreators(include_archived=True)
        return self.build_geography_analytics(creators)

    def get_console_cpm(self) -> dict[str, Any]:
        from services.performance_analytics import cpm_windows

        try:
            rows = self._performance_rows()
        except RuntimeError:
            rows = []
        return {"cpm_windows": cpm_windows(rows)}

    def get_recorded_roi_trend(self) -> list[dict[str, Any]]:
        relations = self._campaign_creator_repository.getCampaignCreators(
            include_archived=False
        )
        return self.build_recorded_roi_trend(self._with_publication_metrics(relations))

    @classmethod
    def build_geography_analytics(
        cls,
        creators: list[dict[str, Any]],
    ) -> dict[str, Any]:
        countries: dict[str, dict[str, Any]] = {}
        languages: dict[str, dict[str, Any]] = {}

        for creator in creators:
            country_key, country_name = cls._category(creator.get("country"))
            country = countries.setdefault(
                country_key,
                {"name": country_name, "creator_count": 0, "active_creator_count": 0},
            )
            country["creator_count"] += 1
            if not cls._text(creator.get("archived_at")):
                country["active_creator_count"] += 1

            language_key, language_name = cls._category(creator.get("language"))
            language = languages.setdefault(
                language_key,
                {"name": language_name, "creator_count": 0},
            )
            language["creator_count"] += 1

        return {
            "countries": cls._top_categories(list(countries.values())),
            "languages": cls._top_categories(list(languages.values())),
        }

    @classmethod
    def build_recorded_roi_trend(
        cls,
        relations: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        monthly: dict[str, dict[str, Any]] = {}
        for relation in relations:
            if cls._text(relation.get("archived_at")):
                continue
            month = cls._publish_month(relation.get("publish_date"))
            if month is None:
                continue
            aggregate = monthly.setdefault(
                month,
                {
                    "campaign_creator_count": 0,
                    "cost_records": [],
                    "recorded_roi": [],
                    "total_views": 0.0,
                    "total_likes": 0.0,
                    "total_comments": 0.0,
                },
            )
            aggregate["campaign_creator_count"] += 1
            for field in ("views", "likes", "comments"):
                value = cls._nonnegative_number(relation.get(field))
                if value is not None:
                    target = {
                        "views": "total_views",
                        "likes": "total_likes",
                        "comments": "total_comments",
                    }[field]
                    aggregate[target] += value
            if cls._nonnegative_number(relation.get("cost")) is not None:
                aggregate["cost_records"].append(relation)
            roi = cls._number(relation.get("roi"))
            if roi is not None:
                aggregate["recorded_roi"].append(roi)

        trend = []
        for month in sorted(monthly):
            aggregate = monthly[month]
            cost_summary = grouped_amounts(
                aggregate.pop("cost_records"), "cost", "cost_currency"
            )
            roi_values = aggregate["recorded_roi"]
            views = aggregate["total_views"]
            trend.append({
                "month": month,
                "campaign_creator_count": aggregate["campaign_creator_count"],
                "total_cost": cls._rounded(cost_summary["total"]),
                "cost_totals_by_currency": cost_summary["totals_by_currency"],
                "cost_unknown_currency_total": cost_summary["unknown_currency_total"],
                "cost_multiple_currencies": cost_summary["multiple_currencies"],
                "average_recorded_roi": cls._rounded(sum(roi_values) / len(roi_values))
                if roi_values else None,
                "total_views": cls._rounded(views),
                "engagement_rate": cls._rounded(
                    (aggregate["total_likes"] + aggregate["total_comments"])
                    / views * 100
                ) if views else None,
            })
        return trend

    @classmethod
    def build_platform_analytics(
        cls,
        creators: list[dict[str, Any]],
        relations: list[dict[str, Any]],
    ) -> dict[str, Any]:
        aggregates = {
            platform: {
                "platform": platform,
                "creator_count": 0,
                "followers": [],
                "campaign_creator_count": 0,
                "published_count": 0,
                "views_total": 0.0,
                "likes_total": 0.0,
                "comments_total": 0.0,
                "cost_records": [],
                "recorded_roi": [],
            }
            for platform in cls.PLATFORMS
        }
        creators_by_id: dict[str, str | None] = {}
        seen_creator_ids: set[str] = set()

        for creator in creators:
            if cls._text(creator.get("archived_at")):
                continue
            creator_id = cls._text(
                creator.get("creator_id") or creator.get("analysis_id")
            )
            if not creator_id or creator_id in seen_creator_ids:
                continue
            seen_creator_ids.add(creator_id)
            platform = cls._canonical_platform(creator.get("platform"))
            creators_by_id[creator_id] = platform
            if platform is None:
                continue
            aggregate = aggregates[platform]
            aggregate["creator_count"] += 1
            followers = cls._follower_number(creator.get("followers"))
            if followers is not None:
                aggregate["followers"].append(followers)

        ignored_campaign_creator_count = 0
        for relation in relations:
            if cls._text(relation.get("archived_at")):
                continue
            creator_id = cls._text(relation.get("creator_id"))
            platform = creators_by_id.get(creator_id)
            if platform is None:
                ignored_campaign_creator_count += 1
                continue

            aggregate = aggregates[platform]
            aggregate["campaign_creator_count"] += 1
            if cls._has_publish_links(relation.get("publish_links")):
                aggregate["published_count"] += 1

            for field in ("views", "likes", "comments"):
                value = cls._nonnegative_number(relation.get(field))
                if value is not None:
                    aggregate[f"{field}_total"] += value
            if cls._nonnegative_number(relation.get("cost")) is not None:
                aggregate["cost_records"].append(relation)
            roi = cls._number(relation.get("roi"))
            if roi is not None:
                aggregate["recorded_roi"].append(roi)

        platforms = [cls._finalize(aggregates[platform]) for platform in cls.PLATFORMS]
        return {
            "platforms": platforms,
            "summary": {
                "platform_count": len(cls.PLATFORMS),
                "creator_count": sum(row["creator_count"] for row in platforms),
                "campaign_creator_count": sum(
                    row["campaign_creator_count"] for row in platforms
                ),
                "ignored_campaign_creator_count": ignored_campaign_creator_count,
            },
        }

    @classmethod
    def _finalize(cls, aggregate: dict[str, Any]) -> dict[str, Any]:
        followers = aggregate.pop("followers")
        roi_values = aggregate.pop("recorded_roi")
        cost_summary = grouped_amounts(
            aggregate.pop("cost_records"), "cost", "cost_currency"
        )
        relation_count = aggregate["campaign_creator_count"]
        views_total = aggregate["views_total"]
        return {
            **aggregate,
            "followers_average": cls._rounded(sum(followers) / len(followers))
            if followers else None,
            "followers_median": cls._rounded(median(followers))
            if followers else None,
            "publish_rate": cls._rounded(
                aggregate["published_count"] / relation_count * 100
            ) if relation_count else None,
            "visible_engagement_rate": cls._rounded(
                (aggregate["likes_total"] + aggregate["comments_total"])
                / views_total * 100
            ) if views_total else None,
            "recorded_roi_average": cls._rounded(sum(roi_values) / len(roi_values))
            if roi_values else None,
            "views_total": cls._rounded(aggregate["views_total"]),
            "likes_total": cls._rounded(aggregate["likes_total"]),
            "comments_total": cls._rounded(aggregate["comments_total"]),
            "cost_total": cls._rounded(cost_summary["total"]),
            "cost_totals_by_currency": cost_summary["totals_by_currency"],
            "cost_unknown_currency_total": cost_summary["unknown_currency_total"],
            "cost_multiple_currencies": cost_summary["multiple_currencies"],
        }

    @staticmethod
    def _canonical_platform(value: object) -> str | None:
        normalized = str(value or "").strip().casefold()
        return normalized if normalized in AnalyticsService.PLATFORMS else None

    @classmethod
    def _category(cls, value: object) -> tuple[str, str]:
        name = cls._text(value)
        if not name or name.casefold() == "unknown":
            return "unknown", "Unknown"
        return name.casefold(), name

    @staticmethod
    def _top_categories(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        unknown = [row for row in rows if row["name"] == "Unknown"]
        known = [row for row in rows if row["name"] != "Unknown"]
        known.sort(key=lambda row: (-row["creator_count"], row["name"].casefold()))
        top = known[:10]
        overflow = known[10:]
        if overflow:
            other = next(
                (row for row in top if row["name"].casefold() == "other"),
                None,
            )
            if other is None:
                other = {"name": "Other", "creator_count": 0}
                if "active_creator_count" in known[0]:
                    other["active_creator_count"] = 0
                top.append(other)
            other["creator_count"] += sum(row["creator_count"] for row in overflow)
            if "active_creator_count" in other:
                other["active_creator_count"] += sum(
                    row["active_creator_count"] for row in overflow
                )
        result = top + unknown
        result.sort(key=lambda row: (-row["creator_count"], row["name"].casefold()))
        return result

    @classmethod
    def _publish_month(cls, value: object) -> str | None:
        text = cls._text(value)
        if len(text) < 10:
            return None
        try:
            parsed = date.fromisoformat(text[:10])
        except ValueError:
            return None
        return parsed.strftime("%Y-%m")

    @staticmethod
    def _follower_number(value: object) -> float | None:
        # Reuse Creator Library's established numeric/K/M/B/万/亿 parsing rules.
        number = CreatorRepository._metric_sort_value(value)
        return number if number is not None and math.isfinite(number) and number >= 0 else None

    @staticmethod
    def _number(value: object) -> float | None:
        if isinstance(value, bool) or value is None:
            return None
        try:
            number = float(str(value).replace(",", "").strip())
        except (TypeError, ValueError):
            return None
        return number if math.isfinite(number) else None

    @classmethod
    def _nonnegative_number(cls, value: object) -> float | None:
        number = cls._number(value)
        return number if number is not None and number >= 0 else None

    @classmethod
    def _has_publish_links(cls, value: object) -> bool:
        if isinstance(value, (list, tuple)):
            return any(cls._text(item) for item in value)
        text = cls._text(value)
        if not text:
            return False
        if text.startswith("["):
            try:
                parsed = json.loads(text)
            except (TypeError, json.JSONDecodeError):
                return True
            return not isinstance(parsed, list) or any(cls._text(item) for item in parsed)
        return True

    @staticmethod
    def _rounded(value: float | None) -> int | float | None:
        if value is None:
            return None
        rounded = round(value, 2)
        return int(rounded) if rounded.is_integer() else rounded

    @staticmethod
    def _text(value: object) -> str:
        return str(value or "").strip()
