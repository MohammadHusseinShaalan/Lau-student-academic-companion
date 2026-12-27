from __future__ import annotations

import json
import logging
import re # this import is used for regular expression matching in the code
            # this library is used to define patterns for matching specific types of user input, such as greetings, course description requests, section lookup requests, and schedule generation requests.
            # by matching we mean that the code can check if a user's message fits one of these patterns, which helps the agent determine how to respond appropriately.
from typing import Any

from langchain.agents import create_agent

from app.agent.tools import TOOLS
from app.integrations.node_courses import (
    extract_course_codes,
    extract_crns,
    extract_semester,
    fetch_exact_schedule_sections,
    fetch_schedule_sections,
)
from app.llm.groq_client import get_groq_llm
from app.rag.course_lookup import lookup_course_descriptions
from app.rag.retriever import retrieve_relevant_courses
from app.scheduler.constraints import normalize_days


logger = logging.getLogger(__name__)

GENERAL_CHAT_RE = re.compile(
    r"^\s*(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|ok(?:ay)?)\s*[!.?]*\s*$",
    re.IGNORECASE,
)
COURSE_DESCRIPTION_INTENT_RE = re.compile(
    r"\b(?:description|describe|details?|summary|what\s+is|tell\s+me\s+about|about)\b",
    re.IGNORECASE,
)
SECTION_INTENT_RE = re.compile(
    r"\b(?:sections?|crn|offered|offerings?|timings?|meeting\s+times?|"
    r"when\s+is|who\s+(?:teaches|is\s+teaching)|instructors?\s+for|available\s+times?)\b",
    re.IGNORECASE,
)
INSTRUCTOR_COURSE_INTENT_RE = re.compile(
    r"\b(?:course|class|section)\b.+\bwith\s+(?:professor|prof\.?|instructor)?\s*"
    r"[A-Za-z][A-Za-z .'-]{1,90}(?:\s*\([A-Za-z]\))?|"
    r"\bwith\s+(?:professor|prof\.?|instructor)?\s*"
    r"[A-Za-z][A-Za-z .'-]{1,90}(?:\s*\([A-Za-z]\))?\s+(?:instructor|professor|prof\.?)\b",
    re.IGNORECASE,
)
SCHEDULE_REQUEST_RE = re.compile(
    r"\b(?:generate|build|create|make|optimi[sz]e|plan)\b.{0,40}\b(?:schedule|timetable|semester)\b|"
    r"\b(?:schedule|timetable)\b.{0,30}\b(?:for\s+me|generation)\b|"
    r"\b\d+\s*credits?\b.{0,40}\b(?:schedule|plan|semester)\b",
    re.IGNORECASE,
)
MAX_MEMORY_MESSAGES = 20
MAX_CONTEXT_USER_MESSAGES = 4

SCHEDULE_REMOVED_MESSAGE = (
    "I no longer build schedules automatically. I can still help you with:\n"
    "- Finding courses by topic, department, or interest\n"
    "- Explaining what a specific course covers\n"
    "- Showing the real offered sections, times, campuses, and instructors for a course\n"
    "- Checking whether sections you picked conflict\n\n"
    "Tell me a course code or topic and I will take it from there."
)


class AcademicAgent:
    """Conversational assistant for course discovery, descriptions, and section lookup.

    Automatic schedule generation has been removed; a university-rules helper
    will take its place. The agent keeps per-session memory of recent turns and
    the last courses that were discussed.
    """

    def __init__(self) -> None:
        self._agent: Any | None = None
        self._messages: list[dict[str, str]] = []
        self._last_discussed_courses: list[dict[str, Any]] = []

    def run(self, message: str) -> dict[str, Any]:
        try:
            return self._agent_run(message)
        except Exception:
            logger.exception("LangChain agent request failed; attempting deterministic fallback.")
            return self._deterministic_run(message)

    def reset_memory(self) -> None:
        self._messages.clear()
        self._last_discussed_courses.clear()

    def memory_snapshot(self) -> list[dict[str, str]]:
        return list(self._messages)

    def _deterministic_run(self, message: str) -> dict[str, Any]:
        if GENERAL_CHAT_RE.match(message or ""):
            response = (
                "Hi! I can help you find courses, explain course descriptions, "
                "look up real offered sections, and check section conflicts."
            )
            self._remember(message, response)
            return {"response": response, "data": {"tool": "direct_reply", "source": "general_chat"}}

        if SCHEDULE_REQUEST_RE.search(message or ""):
            self._remember(message, SCHEDULE_REMOVED_MESSAGE)
            return {
                "response": SCHEDULE_REMOVED_MESSAGE,
                "data": {"tool": "direct_reply", "source": "schedule_generation_removed"},
            }

        if self._is_section_lookup_request(message):
            result = self._section_lookup_run(message)
        elif _is_course_description_request(message):
            result = self._course_description_run(message)
        else:
            result = self._course_search_run(message)
        self._remember_discussed_courses(result)
        self._remember(message, result["response"])
        return result

    def _agent_run(self, message: str) -> dict[str, Any]:
        context = {
            "last_discussed_courses": self._last_discussed_courses[:5],
            "recent_memory": self._messages[-MAX_CONTEXT_USER_MESSAGES * 2 :],
        }
        agent_input = (
            "Handle the student request. Choose an appropriate tool when the request needs course "
            "data, section lookup, or conflict checking. Answer directly without using a tool for "
            "greetings, thanks, small talk, or unclear messages that need clarification. "
            "When calling a tool, fill its structured fields instead of passing the whole request "
            "as one string. Use section_lookup_tool to show real offered sections for course codes, "
            "CRNs, campuses, days, or instructors. Use course_description_tool only when the student "
            "asks for details or a description of a specific course code. Use course_search_tool for "
            "course discovery, recommendations, or topic searches. Use conflict_checker_tool when the "
            "student asks whether selected sections conflict. For section_lookup_tool, pass a requested "
            "semester as a capitalized term name followed by a space and 4-digit year (for example, "
            "'Summer 2026'); use null when no semester is specified.\n\n"
            "Automatic schedule generation has been removed from this assistant. If the student asks "
            "you to generate, build, or optimize a schedule or semester plan, do not attempt it and "
            "do not call any tool for it; explain that schedule generation is no longer available and "
            "offer course search, course descriptions, section lookup, and conflict checking instead.\n\n"
            "Resolve words like 'this course', 'that course', or 'it' from last_discussed_courses.\n\n"
            f"Context JSON: {json.dumps(context, ensure_ascii=False, default=str)}\n"
            f"Student request: {message}"
        )
        result = self._get_agent().invoke({"messages": [{"role": "user", "content": agent_input}]})
        response = _extract_agent_response_text(result)
        if not response:
            raise RuntimeError("Agent returned an empty response.")
        self._remember_agent_payloads(result)
        self._remember(message, response)
        return {
            "response": response,
            "data": {
                "tool": "langchain_agent",
                "source": "agent_tool_choice",
            },
        }

    def _get_agent(self) -> Any:
        if self._agent:
            return self._agent
        self._agent = create_agent(
            model=get_groq_llm(),
            tools=TOOLS,
            system_prompt=(
                "You are an academic assistant for LAU students. Choose tools only when the "
                "student's intent requires course data, section lookup, or conflict checking. "
                "For greetings, thanks, small talk, or unclear requests, answer directly and ask a "
                "brief helpful follow-up instead of calling a tool. Use course_search_tool for course "
                "discovery and recommendations, course_description_tool for exact course-code "
                "description questions, section_lookup_tool for real offered sections, and "
                "conflict_checker_tool to verify whether selected sections overlap. Fill tool "
                "arguments using their schemas: course_codes, crns, campus, and instructors should be "
                "structured fields, not buried in prose. For section_lookup_tool, pass a requested "
                "semester as a capitalized term name followed by a space and 4-digit year (for example, "
                "'Summer 2026'); use null when no semester is specified. Resolve 'this course', 'that course', and "
                "'it' from last_discussed_courses when it is provided. Automatic schedule generation "
                "is not available: if asked to build or optimize a schedule, say so and offer the "
                "capabilities you do have. Deterministic tools return real data; do not invent "
                "courses, sections, campuses, instructors, days, times, or rooms. When a tool returns "
                "JSON, summarize the useful result clearly for the student."
            ),
        )
        return self._agent

    def search_courses(self, message: str) -> dict[str, Any]:
        if _is_course_description_request(message):
            result = self._course_description_run(message)
        else:
            result = self._course_search_run(message)
        self._remember_discussed_courses(result)
        self._remember(message, result["response"])
        return result

    def _is_section_lookup_request(self, message: str) -> bool:
        if SECTION_INTENT_RE.search(message or "") and extract_course_codes(message):
            return True
        return bool(INSTRUCTOR_COURSE_INTENT_RE.search(message or ""))

    def _course_search_run(self, message: str) -> dict[str, Any]:
        courses = retrieve_relevant_courses(self._contextual_query(message), top_k=10)
        summary = [
            _format_course_result(index, course)
            for index, course in enumerate(courses, start=1)
        ]
        response = "Relevant courses:\n" + "\n".join(summary) if summary else "No relevant courses were found."
        return {
            "response": response,
            "data": {
                "tool": "course_search_tool",
                "source": "course_embeddings",
                "results": json.loads(json.dumps(courses, default=str)),
            },
        }

    def _course_description_run(self, message: str) -> dict[str, Any]:
        requested_codes = extract_course_codes(message)
        courses = lookup_course_descriptions(message)
        summary = [
            _format_course_description_result(index, course)
            for index, course in enumerate(courses, start=1)
        ]
        if summary:
            response = "Course description:\n" + "\n".join(summary)
        else:
            requested = ", ".join(requested_codes) if requested_codes else "that course"
            response = f"I could not find a catalog description for {requested} in course_embeddings."
        return {
            "response": response,
            "data": {
                "tool": "course_description_tool",
                "source": "course_embeddings",
                "course_codes": requested_codes,
                "results": json.loads(json.dumps(courses, default=str)),
            },
        }

    def _section_lookup_run(self, message: str) -> dict[str, Any]:
        codes = extract_course_codes(message)
        crns = extract_crns(message)
        semester = extract_semester(message)
        try:
            if codes or crns:
                sections = fetch_exact_schedule_sections(query=message, semester=semester)
            else:
                sections = fetch_schedule_sections(
                    query=message,
                    include_search_terms=True,
                    semester=semester,
                )
        except RuntimeError:
            response = (
                "I could not reach the live section database right now, so I cannot show "
                "offered sections. Course search and descriptions still work."
            )
            return {
                "response": response,
                "data": {"tool": "section_lookup_tool", "source": "node_postgres", "sections": []},
            }

        if sections:
            lines = [_format_section_line(index, section) for index, section in enumerate(sections[:20], start=1)]
            response = "Offered sections:\n" + "\n".join(lines)
            if len(sections) > 20:
                response += f"\n... and {len(sections) - 20} more section(s)."
        else:
            requested = ", ".join(codes) if codes else "that request"
            response = f"No offered sections were found for {requested}."
        return {
            "response": response,
            "data": {
                "tool": "section_lookup_tool",
                "source": "node_postgres",
                "sections": json.loads(json.dumps(sections, default=str)),
            },
        }

    def _remember_discussed_courses(self, result: dict[str, Any]) -> None:
        courses = _courses_from_result_payload(result.get("data") or {})
        if courses:
            self._last_discussed_courses = _dedupe_course_payloads(courses)[:10]

    def _remember_agent_payloads(self, result: Any) -> None:
        courses: list[dict[str, Any]] = []
        for payload in _extract_agent_payloads(result):
            courses.extend(_courses_from_result_payload(payload))
        if courses:
            self._last_discussed_courses = _dedupe_course_payloads(courses)[:10]

    def _remember(self, user_message: str, assistant_response: str) -> None:
        self._messages.extend(
            [
                {"role": "user", "content": user_message},
                {"role": "assistant", "content": assistant_response},
            ]
        )
        if len(self._messages) > MAX_MEMORY_MESSAGES:
            self._messages = self._messages[-MAX_MEMORY_MESSAGES:]

    def _contextual_query(self, message: str) -> str:
        previous_user_messages = [
            item["content"]
            for item in self._messages
            if item.get("role") == "user"
        ][-MAX_CONTEXT_USER_MESSAGES:]
        if not previous_user_messages:
            return message
        context = "\n".join(f"- {item}" for item in previous_user_messages)
        return f"Previous user requests in this chat:\n{context}\n\nCurrent request:\n{message}"


def _format_course_result(index: int, course: dict[str, Any]) -> str:
    fields = [
        ("Course Code", course.get("course_code")),
        ("Name", course.get("course_name")),
        ("Department", _join_non_empty(course.get("department"), course.get("department_name"))),
        ("Credits", _format_credits(course.get("credits"))),
        ("Semester", course.get("semester")),
        ("Section", course.get("section")),
        ("CRN", course.get("crn")),
        ("Instructor", course.get("instructor")),
        ("Days", course.get("days")),
        ("Time", _format_time_range(course.get("start_time"), course.get("end_time"))),
        ("Location", course.get("location")),
        ("Prerequisites", course.get("prerequisites") or "None listed"),
        ("Description", course.get("description")),
        ("Rerank Score", _format_score(course.get("rerank_score") or course.get("relevance_score"))),
        ("Vector Score", _format_score(course.get("vector_relevance_score"))),
        ("Vector Rank", course.get("vector_rank")),
    ]
    details = " | ".join(f"{label}: {value}" for label, value in fields if _has_value(value))
    return f"{index}. {details}"


def _format_course_description_result(index: int, course: dict[str, Any]) -> str:
    fields = [
        ("Course Code", course.get("course_code")),
        ("Name", course.get("course_name")),
        ("Department", _join_non_empty(course.get("department"), course.get("department_name"))),
        ("Credits", _format_credits(course.get("credits"))),
        ("Prerequisites", course.get("prerequisites") or "None listed"),
        ("Description", course.get("description") or "No description listed"),
    ]
    details = " | ".join(f"{label}: {value}" for label, value in fields if _has_value(value))
    return f"{index}. {details}"


def _format_section_line(index: int, course: dict[str, Any]) -> str:
    code = course.get("course_code") or "N/A"
    name = course.get("course_name") or "N/A"
    section = course.get("section") or "N/A"
    campus = course.get("campus") or "N/A"
    days = _display_days(course.get("days"))
    start = course.get("start_time") or "N/A"
    end = course.get("end_time") or "N/A"
    instructor = course.get("instructor") or "N/A"
    room = course.get("room") or course.get("location") or "N/A"
    crn = course.get("crn") or "N/A"
    return (
        f"{index}. {code} - {name} | Sec {section} | CRN {crn} | {campus} | "
        f"{days} {start}-{end} | {instructor} | {room}"
    )


def _is_course_description_request(message: str) -> bool:
    return bool(extract_course_codes(message)) and bool(COURSE_DESCRIPTION_INTENT_RE.search(message or ""))


def _extract_agent_response_text(result: Any) -> str:
    if isinstance(result, dict):
        messages = result.get("messages")
        if isinstance(messages, list) and messages:
            last_message = messages[-1]
            content = getattr(last_message, "content", None)
            if content is None and isinstance(last_message, dict):
                content = last_message.get("content")
            return _stringify_agent_content(content)
        for key in ("output", "response", "content"):
            if key in result:
                return _stringify_agent_content(result.get(key))
    content = getattr(result, "content", None)
    if content is not None:
        return _stringify_agent_content(content)
    return str(result or "").strip()


def _extract_agent_payloads(result: Any) -> list[dict[str, Any]]:
    payloads: list[dict[str, Any]] = []
    if not isinstance(result, dict):
        return payloads
    messages = result.get("messages")
    if not isinstance(messages, list):
        return payloads
    for message in messages:
        content = getattr(message, "content", None)
        if content is None and isinstance(message, dict):
            content = message.get("content")
        parsed = _parse_json_payload(content)
        if isinstance(parsed, dict):
            payloads.append(parsed)
        elif isinstance(parsed, list):
            payloads.append({"results": parsed})
    return payloads


def _parse_json_payload(content: Any) -> Any:
    if isinstance(content, (dict, list)):
        return content
    if not isinstance(content, str):
        return None
    text = content.strip()
    if not text or text[0] not in "[{":
        return None
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return None


def _courses_from_result_payload(payload: dict[str, Any]) -> list[dict[str, Any]]:
    candidates: list[Any] = []
    for key in ("results", "courses", "sections", "selected_courses"):
        value = payload.get(key)
        if isinstance(value, list):
            candidates.extend(value)
    return [
        dict(course)
        for course in candidates
        if isinstance(course, dict) and (course.get("course_code") or course.get("code") or course.get("course_id"))
    ]


def _dedupe_course_payloads(courses: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen = set()
    deduped = []
    for course in courses:
        code = _compact_code(course.get("course_code") or course.get("code") or course.get("course_id"))
        campus = str(course.get("campus") or "").lower()
        key = (code, campus)
        if not code or key in seen:
            continue
        seen.add(key)
        deduped.append(course)
    return deduped


def _stringify_agent_content(content: Any) -> str:
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, dict):
                parts.append(str(item.get("text") or item.get("content") or "").strip())
            else:
                parts.append(str(item).strip())
        return "\n".join(part for part in parts if part)
    return str(content or "").strip()


def _has_value(value: Any) -> bool:
    return value not in (None, "")


def _join_non_empty(*values: Any) -> str:
    return " - ".join(str(value).strip() for value in values if str(value or "").strip())


def _format_credits(value: Any) -> str:
    if isinstance(value, (int, float)) and value:
        return f"{value:g}"
    return ""


def _format_time_range(start_time: Any, end_time: Any) -> str:
    start_text = str(start_time or "").strip()
    end_text = str(end_time or "").strip()
    if start_text and end_text:
        return f"{start_text}-{end_text}"
    return start_text or end_text


def _format_score(value: Any) -> str:
    if value is None:
        return ""
    try:
        return f"{float(value):.3f}"
    except (TypeError, ValueError):
        return str(value)


def _display_days(value: Any) -> str:
    if isinstance(value, list):
        return "/".join(str(item) for item in value) if value else "N/A"
    days = normalize_days(value)
    return "/".join(days) if days else str(value or "N/A")


def _compact_code(value: Any) -> str:
    return re.sub(r"\s+", "", str(value or "").upper())
