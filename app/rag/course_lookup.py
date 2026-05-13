from __future__ import annotations

import re
from typing import Any

from app.integrations.node_courses import extract_course_codes
from app.rag.ingest import get_course_collection


def lookup_course_descriptions(text: str) -> list[dict[str, Any]]:
    courses: list[dict[str, Any]] = []
    seen_codes: set[str] = set()

    for raw_code in extract_course_codes(text):
        course = lookup_course_description(raw_code)
        if not course:
            continue
        key = _compact_code(course.get("course_code") or raw_code)
        if key in seen_codes:
            continue
        seen_codes.add(key)
        courses.append(course)

    return courses


def lookup_course_description(course_code: str) -> dict[str, Any] | None:
    for variant in _course_code_variants(course_code):
        course = _get_course_by_code(variant)
        if course:
            return course
    return None


def _get_course_by_code(course_code: str) -> dict[str, Any] | None:
    collection = get_course_collection()
    result = collection.get(
        where={"course_code": course_code},
        limit=10,
        include=["metadatas", "documents"],
    )
    metadatas = result.get("metadatas") or []
    documents = result.get("documents") or []

    if not metadatas:
        return None

    best = max(
        enumerate(metadatas),
        key=lambda item: _description_quality(item[1]),
    )
    index, metadata = best
    course = dict(metadata or {})
    course["document"] = documents[index] if index < len(documents) else ""
    course["source"] = "course_embeddings"
    return course


def _description_quality(metadata: dict[str, Any] | None) -> int:
    if not metadata:
        return 0
    score = len(str(metadata.get("description") or ""))
    if not metadata.get("section"):
        score += 1000
    return score


def _course_code_variants(course_code: str) -> list[str]:
    compact = _compact_code(course_code)
    variants = [compact]
    match = re.match(r"^([A-Z]+)(\d+[A-Z]?)$", compact)
    if match:
        variants.append(f"{match.group(1)} {match.group(2)}")
    return list(dict.fromkeys(variants))


def _compact_code(value: Any) -> str:
    return re.sub(r"[^A-Z0-9]+", "", str(value or "").upper())
