from __future__ import annotations

import json
import re
from typing import Any

from langchain_core.tools import tool
from pydantic import BaseModel, Field

from app.agent.preferences import extract_max_credits
from app.integrations.node_courses import fetch_exact_schedule_sections, fetch_schedule_sections
from app.rag.course_lookup import lookup_course_descriptions
from app.rag.retriever import retrieve_relevant_courses
from app.scheduler.constraints import check_schedule_conflicts
from app.scheduler.optimizer import generate_optimal_schedules


class TimeBlockInput(BaseModel):
    start: str = Field(description="Start time in 24-hour HH:MM format.")
    end: str = Field(description="End time in 24-hour HH:MM format.")
    days: list[str] = Field(default_factory=list, description="Optional day constraint such as Mon, Tue, Wed.")
    label: str = Field(default="", description="Short reason or label for the time block.")


class CourseSearchInput(BaseModel):
    query: str = Field(description="Natural-language topic, title, department, or concept to search for.")
    top_k: int = Field(default=10, ge=1, le=25, description="Maximum number of ranked courses to return.")
    filters: dict[str, Any] | None = Field(default=None, description="Optional Chroma metadata filters.")
    unique_courses: bool = Field(default=True, description="Return at most one result per course code when true.")


class CourseDescriptionInput(BaseModel):
    query: str = Field(default="", description="Original user request or course-description question.")
    course_codes: list[str] = Field(
        default_factory=list,
        description="Exact course codes to describe, for example ['CSC 320', 'MTH 201'].",
    )


class SectionLookupInput(BaseModel):
    query: str = Field(default="", description="Original user request, title, CRN, instructor, or search text.")
    course_codes: list[str] = Field(default_factory=list, description="Exact course codes to look up.")
    crns: list[str] = Field(default_factory=list, description="Exact CRNs to look up.")
    instructors: list[str] = Field(
        default_factory=list,
        description="Instructor names to search for, for example ['Helen Georges Saad (P)'].",
    )
    campus: str | None = Field(default=None, description="Optional campus filter: Beirut or Jbeil.")
    limit_per_course: int = Field(default=20, ge=1, le=50, description="Maximum sections per course.")


class ScheduleGeneratorInput(BaseModel):
    request: str = Field(default="", description="Original student request for traceability and fallback parsing.")
    course_codes: list[str] = Field(default_factory=list, description="Courses that should be considered.")
    selected_courses: list[dict[str, Any]] = Field(
        default_factory=list,
        description="Already selected course or section objects from the UI.",
    )
    campus: str | None = Field(default=None, description="Optional campus preference: Beirut or Jbeil.")
    max_credits: float | None = Field(default=None, gt=0, le=24, description="Requested credit limit or target.")
    max_courses: int | None = Field(
        default=None,
        ge=1,
        le=12,
        description=(
            "Maximum total number of courses to schedule. Use 3 for requests like "
            "'this course with another two biology courses'."
        ),
    )
    completed_courses: list[str] = Field(default_factory=list, description="Completed course codes for prerequisites.")
    preferred_days: list[str] = Field(default_factory=list, description="Preferred meeting days.")
    avoided_days: list[str] = Field(default_factory=list, description="Days that must be avoided.")
    preferred_instructors: list[str] = Field(
        default_factory=list,
        description="Instructor names the student wants, for example ['Helen Georges Saad (P)'].",
    )
    avoided_instructors: list[str] = Field(default_factory=list, description="Instructor names to avoid.")
    preferred_time_blocks: list[TimeBlockInput] = Field(
        default_factory=list,
        description="Preferred time windows.",
    )
    avoided_time_blocks: list[TimeBlockInput] = Field(
        default_factory=list,
        description="Unavailable or avoided time windows.",
    )
    include_search_terms: bool = Field(
        default=True,
        description="Allow title/topic search terms when exact course codes are not provided.",
    )
    enforce_prerequisites: bool = Field(
        default=False,
        description="Reject courses with missing prerequisites when completed_courses are provided.",
    )


class ConflictCheckerInput(BaseModel):
    selected_courses: list[dict[str, Any]] = Field(
        default_factory=list,
        description="Selected course sections with days, start_time, and end_time fields.",
    )


@tool(args_schema=CourseSearchInput)
def course_search_tool(
    query: str,
    top_k: int = 10,
    filters: dict[str, Any] | None = None,
    unique_courses: bool = True,
) -> str:
    """Search university courses semantically with RAG using structured search options."""
    courses = retrieve_relevant_courses(query, top_k=top_k, filters=filters, unique_courses=unique_courses)
    return json.dumps(
        {
            "source": "course_embeddings",
            "query": query,
            "results": courses,
        },
        ensure_ascii=False,
    )


@tool(args_schema=CourseDescriptionInput)
def course_description_tool(query: str = "", course_codes: list[str] | None = None) -> str:
    """Look up exact catalog course descriptions by course code from course_embeddings."""
    lookup_query = _join_query_parts(query, *(course_codes or []))
    courses = lookup_course_descriptions(lookup_query)
    return json.dumps({"courses": courses}, ensure_ascii=False)


@tool(args_schema=SectionLookupInput)
def section_lookup_tool(
    query: str = "",
    course_codes: list[str] | None = None,
    crns: list[str] | None = None,
    instructors: list[str] | None = None,
    campus: str | None = None,
    limit_per_course: int = 20,
) -> str:
    """Look up real offered sections from the Node/PostgreSQL course API without optimizing a schedule."""
    lookup_query = _build_lookup_query(
        query,
        course_codes=course_codes,
        crns=crns,
        instructors=instructors,
        campus=campus,
    )
    selected_courses = _selected_courses_from_codes(course_codes or [], campus)
    try:
        if course_codes or crns:
            sections = fetch_exact_schedule_sections(
                query=lookup_query,
                selected_courses=selected_courses,
                limit_per_course=limit_per_course,
            )
        else:
            sections = fetch_schedule_sections(
                query=lookup_query,
                selected_courses=selected_courses,
                include_search_terms=True,
                limit_per_course=limit_per_course,
            )
    except RuntimeError as exc:
        return json.dumps({"source": "node_postgres", "error": str(exc), "sections": []}, ensure_ascii=False)
    return json.dumps({"source": "node_postgres", "sections": sections}, ensure_ascii=False)


@tool(args_schema=ScheduleGeneratorInput)
def schedule_generator_tool(
    request: str = "",
    course_codes: list[str] | None = None,
    selected_courses: list[dict[str, Any]] | None = None,
    campus: str | None = None,
    max_credits: float | None = None,
    max_courses: int | None = None,
    completed_courses: list[str] | None = None,
    preferred_days: list[str] | None = None,
    avoided_days: list[str] | None = None,
    preferred_instructors: list[str] | None = None,
    avoided_instructors: list[str] | None = None,
    preferred_time_blocks: list[TimeBlockInput] | None = None,
    avoided_time_blocks: list[TimeBlockInput] | None = None,
    include_search_terms: bool = True,
    enforce_prerequisites: bool = False,
) -> str:
    """Generate a deterministic non-conflicting schedule from structured constraints.

    The LLM must send course codes, campus, credit target, days, instructors,
    and time windows as structured fields instead of packing everything into
    the request text.
    """
    selected = [
        *_selected_courses_from_codes(course_codes or [], campus),
        *[dict(course) for course in (selected_courses or [])],
    ]
    lookup_query = _build_lookup_query(
        request,
        course_codes=course_codes,
        instructors=preferred_instructors,
        campus=campus,
    )
    try:
        courses = fetch_schedule_sections(
            query=lookup_query,
            selected_courses=selected,
            include_search_terms=include_search_terms,
        )
        source = "node_postgres"
    except RuntimeError:
        courses = []
    if not courses:
        courses = retrieve_relevant_courses(lookup_query or request, top_k=40, unique_courses=False)
        source = "course_embeddings"

    credit_limit = max_credits if max_credits is not None else extract_max_credits(request)
    course_limit = max_courses or _extract_course_count_limit(request, pinned_count=len(selected_courses or []))
    schedule = generate_optimal_schedules(
        courses,
        max_credits=credit_limit,
        max_courses=course_limit,
        required_course_codes=[
            str(course.get("course_code") or "").strip()
            for course in selected
            if str(course.get("course_code") or "").strip()
        ],
        completed_courses=completed_courses or [],
        preferred_days=preferred_days or [],
        avoided_days=avoided_days or [],
        preferred_instructors=preferred_instructors or [],
        avoided_instructors=avoided_instructors or [],
        preferred_time_blocks=_dump_time_blocks(preferred_time_blocks or []),
        avoided_time_blocks=_dump_time_blocks(avoided_time_blocks or []),
        enforce_prerequisites=enforce_prerequisites or bool(completed_courses),
    )
    schedule["source"] = source
    schedule["constraints"] = {
        "course_codes": course_codes or [],
        "campus": campus,
        "max_credits": credit_limit,
        "max_courses": course_limit,
        "completed_courses": completed_courses or [],
        "preferred_days": preferred_days or [],
        "avoided_days": avoided_days or [],
        "preferred_instructors": preferred_instructors or [],
        "avoided_instructors": avoided_instructors or [],
        "preferred_time_blocks": _dump_time_blocks(preferred_time_blocks or []),
        "avoided_time_blocks": _dump_time_blocks(avoided_time_blocks or []),
    }
    return json.dumps(schedule, ensure_ascii=False)


@tool(args_schema=ConflictCheckerInput)
def conflict_checker_tool(selected_courses: list[dict[str, Any]]) -> str:
    """Check selected course sections for day/time conflicts."""
    return json.dumps({"conflicts": check_schedule_conflicts(selected_courses)}, ensure_ascii=False)


def _join_query_parts(*parts: Any) -> str:
    return " ".join(str(part).strip() for part in parts if str(part or "").strip())


def _build_lookup_query(
    request: str = "",
    *,
    course_codes: list[str] | None = None,
    crns: list[str] | None = None,
    instructors: list[str] | None = None,
    campus: str | None = None,
) -> str:
    campus_text = f" campus {campus}" if campus else ""
    instructor_text = " ".join(f"with {name}" for name in instructors or [])
    return _join_query_parts(request, *(course_codes or []), *(crns or []), instructor_text, campus_text)


def _selected_courses_from_codes(course_codes: list[str], campus: str | None) -> list[dict[str, str]]:
    return [
        {"course_code": str(code).strip().upper(), "campus": campus or ""}
        for code in course_codes
        if str(code or "").strip()
    ]


def _dump_time_blocks(blocks: list[TimeBlockInput]) -> list[dict[str, Any]]:
    dumped = []
    for block in blocks:
        if isinstance(block, dict):
            dumped.append(dict(block))
        elif hasattr(block, "model_dump"):
            dumped.append(block.model_dump())
        else:
            dumped.append(block.dict())
    return dumped


def _extract_course_count_limit(request: str, *, pinned_count: int = 0) -> int | None:
    text = str(request or "").lower()
    number_words = {
        "one": 1,
        "two": 2,
        "three": 3,
        "four": 4,
        "five": 5,
        "six": 6,
    }
    number_pattern = "|".join(number_words)
    match = re.search(
        rf"\b(?:another|other|additional|extra)\s+(?P<count>\d+|{number_pattern})\s+"
        r"(?:[a-z]+\s+){0,3}(?:courses?|classes?)\b",
        text,
    )
    if not match:
        match = re.search(
            rf"\b(?P<count>\d+|{number_pattern})\s+(?:[a-z]+\s+){{0,3}}(?:courses?|classes?)\b",
            text,
        )
        if not match:
            return None
        return _parse_count(match.group("count"))

    count = _parse_count(match.group("count"))
    if not count:
        return None
    if re.search(r"\b(?:with|plus|alongside)\s+(?:it|this|that|the\s+previous\s+course)\b", text):
        return count + max(pinned_count, 1)
    return count + pinned_count if pinned_count else count


def _parse_count(value: str) -> int | None:
    words = {
        "one": 1,
        "two": 2,
        "three": 3,
        "four": 4,
        "five": 5,
        "six": 6,
    }
    if str(value).isdigit():
        return int(value)
    return words.get(str(value).lower())


TOOLS = [
    course_search_tool,
    course_description_tool,
    section_lookup_tool,
    schedule_generator_tool,
    conflict_checker_tool,
]
