from __future__ import annotations

import re
from typing import Any

from app.agent.preferences import DEFAULT_MAX_CREDITS
from app.scheduler.constraints import (
    check_schedule_conflicts,
    day_overlap,
    normalize_course_code,
    normalize_days,
    parse_time_value,
    prerequisites_satisfied,
    sections_conflict,
    time_conflict,
)
from app.scheduler.scoring import score_course, score_schedule


def generate_optimal_schedules(
    candidate_courses: list[dict[str, Any]],
    *,
    max_credits: float = DEFAULT_MAX_CREDITS,
    completed_courses: list[str] | None = None,
    preferred_days: list[str] | None = None,
    avoided_days: list[str] | None = None,
    preferred_instructors: list[str] | None = None,
    avoided_instructors: list[str] | None = None,
    avoided_time_blocks: list[dict[str, Any]] | None = None,
    preferred_time_blocks: list[dict[str, Any]] | None = None,
    pinned_courses: list[dict[str, Any]] | None = None,
    enforce_prerequisites: bool = False,
    max_courses: int | None = None,
    required_course_codes: list[str] | None = None,
    limit: int = 3,
) -> dict[str, Any]:
    completed = {normalize_course_code(code) for code in (completed_courses or [])}
    pinned = list(pinned_courses or [])
    pinned_codes = {normalize_course_code(course.get("course_code")) for course in pinned}
    required_codes = {normalize_course_code(code) for code in (required_course_codes or [])}
    pinned_credits = sum(float(course.get("credits") or 0) for course in pinned)
    rejected: list[dict[str, Any]] = []
    eligible = _eligible_courses(
        candidate_courses,
        completed,
        rejected,
        enforce_prerequisites,
        avoided_days=avoided_days,
        avoided_instructors=avoided_instructors,
        avoided_time_blocks=avoided_time_blocks,
        preferred_time_blocks=preferred_time_blocks,
        pinned_codes=pinned_codes,
    )
    grouped = _group_by_course(eligible)

    groups = sorted(
        grouped.values(),
        key=lambda items: max(
            score_course(item, preferred_days, preferred_time_blocks, preferred_instructors)
            for item in items
        ),
        reverse=True,
    )
    groups = groups[:18]

    schedules: list[list[dict[str, Any]]] = []

    def backtrack(index: int, selected: list[dict[str, Any]], credits: float) -> None:
        if index >= len(groups):
            if selected or pinned:
                schedule = [*pinned, *selected]
                selected_codes = {normalize_course_code(course.get("course_code")) for course in schedule}
                if required_codes and not required_codes.issubset(selected_codes):
                    return
                schedules.append(schedule)
            return

        backtrack(index + 1, selected, credits)

        if max_courses is not None and len(pinned) + len(selected) >= max_courses:
            return

        for section in sorted(
            groups[index],
            key=lambda item: score_course(item, preferred_days, preferred_time_blocks, preferred_instructors),
            reverse=True,
        ):
            section_credits = float(section.get("credits") or 0)
            if credits + section_credits > max_credits:
                rejected.append(_rejection(section, "Credit limit would be exceeded."))
                continue
            conflict = next((chosen for chosen in [*pinned, *selected] if sections_conflict(chosen, section)), None)
            if conflict:
                rejected.append(
                    _rejection(
                        section,
                        f"Time conflict with {conflict.get('course_code')} section {conflict.get('section')}.",
                    )
                )
                continue
            selected.append(section)
            backtrack(index + 1, selected, credits + section_credits)
            selected.pop()

    backtrack(0, [], pinned_credits)
    ranked = sorted(
        schedules,
        key=lambda items: score_schedule(
            items,
            max_credits=max_credits,
            preferred_days=preferred_days,
            preferred_time_blocks=preferred_time_blocks,
            preferred_instructors=preferred_instructors,
        ),
        reverse=True,
    )

    alternatives = [
        _summarize_schedule(schedule, max_credits, preferred_days, preferred_time_blocks, preferred_instructors)
        for schedule in ranked[:limit]
    ]
    best = alternatives[0] if alternatives else _summarize_schedule(
        [],
        max_credits,
        preferred_days,
        preferred_time_blocks,
        preferred_instructors,
    )
    return {
        "best_schedule": best,
        "alternative_schedules": alternatives[1:],
        "rejected_conflicts": _dedupe_rejections(rejected)[:50],
    }


def _eligible_courses(
    courses: list[dict[str, Any]],
    completed: set[str],
    rejected: list[dict[str, Any]],
    enforce_prerequisites: bool,
    *,
    avoided_days: list[str] | None,
    avoided_instructors: list[str] | None,
    avoided_time_blocks: list[dict[str, Any]] | None,
    preferred_time_blocks: list[dict[str, Any]] | None,
    pinned_codes: set[str],
) -> list[dict[str, Any]]:
    eligible = []
    for course in courses:
        if normalize_course_code(course.get("course_code")) in pinned_codes:
            rejected.append(_rejection(course, "Course is already in the pinned previous schedule."))
            continue
        if enforce_prerequisites:
            ok, missing = prerequisites_satisfied(course, completed)
            if not ok:
                rejected.append(_rejection(course, f"Missing prerequisite(s): {', '.join(missing)}."))
                continue
        preference_reason = _preference_rejection_reason(
            course,
            avoided_days=avoided_days,
            avoided_instructors=avoided_instructors,
            avoided_time_blocks=avoided_time_blocks,
            preferred_time_blocks=preferred_time_blocks,
        )
        if preference_reason:
            rejected.append(_rejection(course, preference_reason))
            continue
        eligible.append(course)
    return eligible


def _group_by_course(courses: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    grouped: dict[str, list[dict[str, Any]]] = {}
    for course in courses:
        code = normalize_course_code(course.get("course_code")) or str(course.get("id"))
        grouped.setdefault(code, []).append(course)
    return grouped


def _summarize_schedule(
    courses: list[dict[str, Any]],
    max_credits: float,
    preferred_days: list[str] | None,
    preferred_time_blocks: list[dict[str, Any]] | None,
    preferred_instructors: list[str] | None,
) -> dict[str, Any]:
    total_credits = sum(float(course.get("credits") or 0) for course in courses)
    return {
        "selected_courses": courses,
        "total_credits": total_credits,
        "score": score_schedule(
            courses,
            max_credits=max_credits,
            preferred_days=preferred_days,
            preferred_time_blocks=preferred_time_blocks,
            preferred_instructors=preferred_instructors,
        ),
        "conflicts": check_schedule_conflicts(courses),
    }


def _preference_rejection_reason(
    course: dict[str, Any],
    *,
    avoided_days: list[str] | None,
    avoided_instructors: list[str] | None,
    avoided_time_blocks: list[dict[str, Any]] | None,
    preferred_time_blocks: list[dict[str, Any]] | None,
) -> str | None:
    avoided_day_values = normalize_days(avoided_days or [])
    if avoided_day_values and set(normalize_days(course.get("days"))) & set(avoided_day_values):
        return f"Uses avoided day(s): {', '.join(avoided_day_values)}."

    for instructor in avoided_instructors or []:
        if _instructor_matches(course.get("instructor"), instructor):
            return f"Uses avoided instructor: {instructor}."

    if _section_conflicts_time_blocks(course, avoided_time_blocks or []):
        return "Overlaps an avoided time window."

    if _section_outside_preferred_blocks(course, preferred_time_blocks or []):
        return "Falls outside the requested time window."

    return None


def _instructor_matches(section_instructor: Any, avoided_instructor: str) -> bool:
    section_name = _normalize_person_name(section_instructor)
    avoided_name = _normalize_person_name(avoided_instructor)
    if not section_name or not avoided_name:
        return False
    if avoided_name in section_name:
        return True
    avoided_tokens = set(avoided_name.split())
    section_tokens = set(section_name.split())
    return len(avoided_tokens) > 1 and avoided_tokens.issubset(section_tokens)


def _normalize_person_name(value: Any) -> str:
    return " ".join(re.sub(r"[^a-z0-9]+", " ", str(value or "").lower()).split())


def _section_conflicts_time_blocks(course: dict[str, Any], blocks: list[dict[str, Any]]) -> bool:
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


def _section_outside_preferred_blocks(
    course: dict[str, Any], preferred_time_blocks: list[dict[str, Any]]
) -> bool:
    """Return True if the section falls entirely outside every preferred time window.

    A section is considered inside a block only when it starts at or after the block
    start AND ends at or before the block end (fully contained, not just overlapping).
    If course times cannot be parsed the section is not rejected.
    """
    if not preferred_time_blocks:
        return False
    course_start = parse_time_value(course.get("start_time"))
    course_end = parse_time_value(course.get("end_time"))
    if not course_start or not course_end:
        return False
    course_days = course.get("days")
    for block in preferred_time_blocks:
        block_days = block.get("days")
        if block_days and not day_overlap(course_days, block_days):
            continue
        block_start = parse_time_value(block.get("start"))
        block_end = parse_time_value(block.get("end"))
        if not block_start or not block_end:
            continue
        if course_start >= block_start and course_end <= block_end:
            return False
    return True


def _rejection(course: dict[str, Any], reason: str) -> dict[str, Any]:
    return {
        "course_code": course.get("course_code"),
        "course_name": course.get("course_name"),
        "section": course.get("section"),
        "reason": reason,
    }


def _dedupe_rejections(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen = set()
    deduped = []
    for item in items:
        key = (item.get("course_code"), item.get("section"), item.get("reason"))
        if key in seen:
            continue
        seen.add(key)
        deduped.append(item)
    return deduped
