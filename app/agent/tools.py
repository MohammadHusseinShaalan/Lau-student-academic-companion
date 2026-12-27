from __future__ import annotations

import json
from typing import Any

from langchain_core.tools import tool
from pydantic import BaseModel, Field

from app.integrations.node_courses import fetch_exact_schedule_sections, fetch_schedule_sections
from app.rag.course_lookup import lookup_course_descriptions
from app.rag.retriever import retrieve_relevant_courses
from app.scheduler.constraints import check_schedule_conflicts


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
    semester: str | None = Field(
        default=None,
        description=(
            "Optional semester filter. Use a capitalized term name followed by a space and a 4-digit year, "
            "for example 'Summer 2026'. Use null if the user did not specify a semester."
        ),
    )
    limit_per_course: int = Field(default=20, ge=1, le=50, description="Maximum sections per course.")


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
    semester: str | None = None,
    limit_per_course: int = 20,
) -> str:
    """Look up real offered sections from the Node/PostgreSQL course API."""
    lookup_query = _build_lookup_query(
        query,
        course_codes=course_codes,
        crns=crns,
        instructors=instructors,
        campus=campus,
        semester=semester,
    )
    selected_courses = _selected_courses_from_codes(course_codes or [], campus)
    try:
        if course_codes or crns:
            sections = fetch_exact_schedule_sections(
                query=lookup_query,
                selected_courses=selected_courses,
                semester=semester,
                limit_per_course=limit_per_course,
            )
        else:
            sections = fetch_schedule_sections(
                query=lookup_query,
                selected_courses=selected_courses,
                include_search_terms=True,
                semester=semester,
                limit_per_course=limit_per_course,
            )
    except RuntimeError as exc:
        return json.dumps({"source": "node_postgres", "error": str(exc), "sections": []}, ensure_ascii=False)
    return json.dumps({"source": "node_postgres", "sections": sections}, ensure_ascii=False)


@tool(args_schema=ConflictCheckerInput)
def conflict_checker_tool(selected_courses: list[dict[str, Any]]) -> str:
    """Check selected course sections for day/time conflicts."""
    return json.dumps({"conflicts": check_schedule_conflicts(selected_courses)}, ensure_ascii=False)


def _join_query_parts(*parts: Any) -> str:
    return " ".join(str(part).strip() for part in parts if str(part or "").strip())


def _build_lookup_query( #this is used to build a query string for looking up course sections based on various parameters such as course codes, CRNs, instructors, and campus.
    request: str = "",
    *,
    course_codes: list[str] | None = None,
    crns: list[str] | None = None,
    instructors: list[str] | None = None,
    campus: str | None = None,
    semester: str | None = None,
) -> str:
    campus_text = f" campus {campus}" if campus else ""
    semester_text = f" {semester}" if semester else ""
    instructor_text = " ".join(f"with {name}" for name in instructors or [])
    return _join_query_parts(
        request,
        *(course_codes or []),
        *(crns or []),
        instructor_text,
        campus_text,
        semester_text,
    )


def _selected_courses_from_codes(course_codes: list[str], campus: str | None) -> list[dict[str, str]]:
    return [
        {"course_code": str(code).strip().upper(), "campus": campus or ""}
        for code in course_codes
        if str(code or "").strip()
    ]


# The automatic schedule_generator_tool was removed. When the university-rules
# helper is implemented, register its tool here and add it to TOOLS below.
TOOLS = [
    course_search_tool,
    course_description_tool,
    section_lookup_tool,
    conflict_checker_tool,
]
