from __future__ import annotations

import json
from typing import Any

from langchain_core.tools import tool

from app.agent.preferences import extract_max_credits
from app.integrations.node_courses import fetch_schedule_sections
from app.rag.course_lookup import lookup_course_descriptions
from app.rag.retriever import retrieve_relevant_courses
from app.scheduler.constraints import check_schedule_conflicts
from app.scheduler.optimizer import generate_optimal_schedules


@tool
def course_search_tool(query: str) -> str:
    """Search university courses semantically with RAG."""
    courses = retrieve_relevant_courses(query, top_k=10)
    return json.dumps(courses, ensure_ascii=False)


@tool
def course_description_tool(query: str) -> str:
    """Look up exact catalog course descriptions by course code from course_embeddings."""
    courses = lookup_course_descriptions(query)
    return json.dumps({"courses": courses}, ensure_ascii=False)


@tool
def schedule_generator_tool(request: str) -> str:
    """Generate a deterministic non-conflicting schedule for an academic request.

    If the request names concrete course codes, retrieve real sections from the
    Node/PostgreSQL course API. Otherwise fall back to semantic catalog RAG.
    """
    try:
        courses = fetch_schedule_sections(query=request)
    except RuntimeError:
        courses = []
    if not courses:
        courses = retrieve_relevant_courses(request, top_k=40, unique_courses=False)
    schedule = generate_optimal_schedules(
        courses,
        max_credits=extract_max_credits(request),
        enforce_prerequisites=False,
    )
    return json.dumps(schedule, ensure_ascii=False)


@tool
def conflict_checker_tool(schedule_json: str) -> str:
    """Check selected course sections for day/time conflicts."""
    try:
        payload: Any = json.loads(schedule_json)
    except json.JSONDecodeError:
        return json.dumps({"error": "Input must be JSON."})
    courses = payload.get("selected_courses", payload if isinstance(payload, list) else [])
    return json.dumps({"conflicts": check_schedule_conflicts(courses)}, ensure_ascii=False)


TOOLS = [course_search_tool, course_description_tool, schedule_generator_tool, conflict_checker_tool]
