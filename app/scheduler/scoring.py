from __future__ import annotations

from datetime import time
from typing import Any

from app.scheduler.constraints import day_overlap, normalize_days, parse_time_value, time_conflict


def score_course(
    course: dict[str, Any],
    preferred_days: list[str] | None = None,
    preferred_time_blocks: list[dict[str, Any]] | None = None,
    preferred_instructors: list[str] | None = None,
) -> float:
    score = float(course.get("relevance_score") or 0.0)
    days = set(normalize_days(course.get("days")))
    if preferred_days:
        preferred = set(normalize_days(preferred_days))
        if days & preferred:
            score += 0.1
    if preferred_time_blocks and _matches_preferred_time(course, preferred_time_blocks):
        score += 0.15
    if preferred_instructors and _matches_preferred_instructor(course.get("instructor"), preferred_instructors):
        score += 0.4
    start = parse_time_value(course.get("start_time"))
    if start and start >= time(8, 0):
        score += 0.02
    if preferred_time_blocks and _prefers_early_finish(preferred_time_blocks):
        end = parse_time_value(course.get("end_time"))
        if end:
            score += max(0.0, (21 - end.hour - (end.minute / 60)) * 0.015)
    return score


def score_schedule(
    courses: list[dict[str, Any]],
    *,
    max_credits: float,
    preferred_days: list[str] | None = None,
    preferred_time_blocks: list[dict[str, Any]] | None = None,
    preferred_instructors: list[str] | None = None,
) -> float:
    credits = sum(float(course.get("credits") or 0) for course in courses)
    target_score = 1.0 - abs(max_credits - credits) / max(max_credits, 1)
    relevance = sum(
        score_course(course, preferred_days, preferred_time_blocks, preferred_instructors)
        for course in courses
    )
    if preferred_time_blocks and _prefers_early_finish(preferred_time_blocks):
        latest_end = max((parse_time_value(course.get("end_time")) for course in courses), default=None)
        if latest_end:
            relevance += max(0.0, (21 - latest_end.hour - (latest_end.minute / 60)) * 0.03)
    return round(target_score + relevance + (0.03 * len(courses)), 4)


def _matches_preferred_time(course: dict[str, Any], blocks: list[dict[str, Any]]) -> bool:
    for block in blocks:
        block_days = block.get("days")
        if block_days and not day_overlap(course.get("days"), block_days):
            continue
        if time_conflict(
            course.get("start_time"),
            course.get("end_time"),
            block.get("start"),
            block.get("end"),
        ):
            return True
    return False


def _matches_preferred_instructor(section_instructor: Any, preferred_instructors: list[str]) -> bool:
    section_name = _normalize_person_name(section_instructor)
    if not section_name:
        return False
    for instructor in preferred_instructors:
        preferred = _normalize_person_name(instructor)
        if preferred and (preferred in section_name or section_name in preferred):
            return True
    return False


def _prefers_early_finish(blocks: list[dict[str, Any]]) -> bool:
    for block in blocks:
        label = str(block.get("label") or "").lower()
        end = parse_time_value(block.get("end"))
        if "early" in label or "morning" in label:
            return True
        if end and end <= time(12, 0):
            return True
    return False


def _normalize_person_name(value: Any) -> str:
    return " ".join(str(value or "").lower().replace("(p)", "").replace("(f)", "").split())
