from __future__ import annotations

import json
import re
from typing import Any

from langchain.agents import create_agent

from app.agent.preferences import DEFAULT_MAX_CREDITS, extract_max_credits
from app.integrations.node_courses import extract_campus, extract_course_codes, fetch_schedule_sections
from app.agent.tools import TOOLS
from app.llm.groq_client import get_groq_llm
from app.rag.course_lookup import lookup_course_descriptions
from app.rag.retriever import retrieve_relevant_courses
from app.scheduler.constraints import normalize_days, parse_time_value
from app.scheduler.optimizer import generate_optimal_schedules


SCHEDULE_INTENT_RE = re.compile(r"\b(schedule|timetable|plan|semester|credits?)\b", re.IGNORECASE)
INSTRUCTOR_COURSE_INTENT_RE = re.compile(
    r"\b(?:course|class|section)\b.+\bwith\s+(?:professor|prof\.?|instructor)?\s*"
    r"[A-Za-z][A-Za-z .'-]{1,90}(?:\s*\([A-Za-z]\))?|"
    r"\bwith\s+(?:professor|prof\.?|instructor)?\s*"
    r"[A-Za-z][A-Za-z .'-]{1,90}(?:\s*\([A-Za-z]\))?\s+(?:instructor|professor|prof\.?)\b",
    re.IGNORECASE,
)
COURSE_REFERENCE_RE = re.compile(
    r"\b(?:this|that|it|its|previous|last|selected|chosen)\s+(?:course|class)\b|"
    r"\b(?:with|alongside|together\s+with)\s+(?:it|this|that)\b",
    re.IGNORECASE,
)
GENERAL_CHAT_RE = re.compile(
    r"^\s*(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|ok(?:ay)?)\s*[!.?]*\s*$",
    re.IGNORECASE,
)
COURSE_DESCRIPTION_INTENT_RE = re.compile(
    r"\b(?:description|describe|details?|summary|what\s+is|tell\s+me\s+about|about)\b",
    re.IGNORECASE,
)
ADDITIVE_SCHEDULE_RE = re.compile(
    r"\b(?:add|append|include|put|insert)\b.+\b(?:previous|current|existing|last|old)\s+"
    r"(?:schedule|timetable|plan)\b|"
    r"\b(?:add|append|include|put|insert)\b.+\bto\s+(?:my\s+)?(?:schedule|timetable|plan)\b",
    re.IGNORECASE,
)
ADDITIVE_SELECTED_COURSE_RE = re.compile(
    r"\b(?:add|append|include|put|insert)\b.+\b(?:it|this|that|these|selected|chosen|course|class|courses|classes)\b",
    re.IGNORECASE,
)
ADDITIVE_ACTION_RE = re.compile(r"\b(?:add|append|include|put|insert)\b", re.IGNORECASE)
REMOVAL_SCHEDULE_RE = re.compile(
    r"\b(?:remove|drop|delete|take\s+out)\b.+\b(?:course|class|schedule|timetable|plan|[A-Z]{2,5}\s*\d{3}|[a-z])|"
    r"\bexclude\s+(?:course|class|[A-Z]{2,5}\s*\d{3})\b",
    re.IGNORECASE,
)
COURSE_INFERENCE_HINT_RE = re.compile(
    r"\b(?:also|plus|include|add|another|extra|related to|about|interested in|focus(?:ed)? on|"
    r"recommend|suggest|pick|choose|select|find|courses?\s+(?:for|about|in|related))\b",
    re.IGNORECASE,
)
MAX_MEMORY_MESSAGES = 20
MAX_CONTEXT_USER_MESSAGES = 4
COURSE_TARGET_LIMIT = 10
ADDITIVE_COURSE_TARGET_LIMIT = 6

TIME_BLOCKS = {
    "morning": ("08:00", "12:00"),
    "early": ("08:00", "10:00"),
    "afternoon": ("12:00", "17:00"),
    "evening": ("17:00", "21:30"),
    "night": ("17:00", "21:30"),
}
DAY_WORDS = {
    "monday": "Mon",
    "mondays": "Mon",
    "mon": "Mon",
    "tuesday": "Tue",
    "tuesdays": "Tue",
    "tue": "Tue",
    "tues": "Tue",
    "wednesday": "Wed",
    "wednesdays": "Wed",
    "wed": "Wed",
    "thursday": "Thu",
    "thursdays": "Thu",
    "thu": "Thu",
    "thur": "Thu",
    "thurs": "Thu",
    "friday": "Fri",
    "fridays": "Fri",
    "fri": "Fri",
}
COURSE_QUERY_STOPWORDS = {
    "add",
    "after",
    "before",
    "class",
    "classes",
    "course",
    "courses",
    "credit",
    "credits",
    "current",
    "existing",
    "generate",
    "give",
    "include",
    "last",
    "make",
    "morning",
    "need",
    "plan",
    "previous",
    "schedule",
    "semester",
    "timetable",
    "want",
    "with",
    "without",
}
COURSE_DEPARTMENT_WORDS = {
    "acc",
    "bio",
    "bus",
    "chm",
    "coe",
    "csc",
    "eco",
    "ele",
    "eng",
    "fin",
    "mgt",
    "phy",
}


class AcademicAgent:
    def __init__(self) -> None:
        self._agent: Any | None = None
        self._messages: list[dict[str, str]] = []
        self._last_schedule_courses: list[dict[str, Any]] = []
        self._last_discussed_courses: list[dict[str, Any]] = []
        self._last_schedule_preferences: dict[str, Any] = _empty_schedule_preferences()

    def run(
        self,
        message: str,
        *,
        max_credits: float = DEFAULT_MAX_CREDITS,
        completed_courses: list[str] | None = None,
    ) -> dict[str, Any]:
        if self._is_instructor_course_request(message):
            return self._deterministic_run(
                message,
                max_credits=max_credits,
                completed_courses=completed_courses or [],
            )
        try:
            return self._agent_run(
                message,
                max_credits=max_credits,
                completed_courses=completed_courses or [],
            )
        except Exception:
            return self._deterministic_run(
                message,
                max_credits=max_credits,
                completed_courses=completed_courses or [],
            )

    def _deterministic_run(
        self,
        message: str,
        *,
        max_credits: float = DEFAULT_MAX_CREDITS,
        completed_courses: list[str] | None = None,
    ) -> dict[str, Any]:
        if GENERAL_CHAT_RE.match(message or ""):
            response = "Hi! I can help you find courses, explain course descriptions, check conflicts, or build a schedule."
            self._remember(message, response)
            return {"response": response, "data": {"tool": "direct_reply", "source": "general_chat"}}

        if self._is_instructor_course_request(message):
            return self.generate_schedule(
                message,
                max_credits=max_credits,
                completed_courses=completed_courses or [],
            )

        if not SCHEDULE_INTENT_RE.search(message):
            return self.search_courses(message)

        return self.generate_schedule(
            message,
            max_credits=max_credits,
            completed_courses=completed_courses or [],
        )

    def _agent_run(
        self,
        message: str,
        *,
        max_credits: float,
        completed_courses: list[str],
    ) -> dict[str, Any]:
        context = {
            "default_max_credits": DEFAULT_MAX_CREDITS,
            "requested_max_credits": extract_max_credits(message, max_credits),
            "completed_courses": completed_courses,
            "last_discussed_courses": self._last_discussed_courses[:5],
            "last_schedule_courses": self._last_schedule_courses[:8],
            "recent_memory": self._messages[-MAX_CONTEXT_USER_MESSAGES * 2 :],
        }
        agent_input = (
            "Handle the student request. Choose an appropriate tool when the request needs course "
            "data, schedule generation, or conflict checking. Answer directly without using a tool "
            "for greetings, thanks, small talk, or unclear messages that need clarification. "
            "When calling a tool, fill its structured fields instead of passing the whole request "
            "as one string. Use section_lookup_tool to show real offered sections for course codes, "
            "CRNs, campuses, days, or instructors without optimizing. Use schedule_generator_tool "
            "for schedule, timetable, semester plan, credit-load, add/drop, or conflict-resolution "
            "requests. Use course_description_tool only when the student asks for details or a "
            "description of a specific course code. Use course_search_tool for course discovery, "
            "recommendations, or topic searches. Use conflict_checker_tool when the student asks "
            "whether selected sections conflict.\n\n"
            "Resolve words like 'this course', 'that course', or 'it' from last_discussed_courses. "
            "For requests like 'this course with another two biology courses', include the referenced "
            "course and set max_courses to 3. For 'with instructor X', put X in preferred_instructors "
            "or instructors, not avoided_instructors.\n\n"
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

    def search_courses(self, message: str) -> dict[str, Any]:
        if _is_course_description_request(message):
            result = self._course_description_run(message)
        else:
            result = self._course_search_run(message)
        self._remember_discussed_courses(result)
        self._remember(message, result["response"])
        return result

    def generate_schedule(
        self,
        message: str,
        *,
        max_credits: float = DEFAULT_MAX_CREDITS,
        completed_courses: list[str] | None = None,
        preferred_days: list[str] | None = None,
        selected_courses: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        preferences = _extract_schedule_preferences(message, preferred_days=preferred_days or [])
        target_credits = extract_max_credits(message, max_credits)
        max_courses = _extract_course_count_limit(
            message,
            pinned_count=1 if self._references_previous_course(message) and self._last_discussed_courses else 0,
        )
        if self._is_removal_schedule_request(message):
            result = self._remove_from_current_schedule(
                message,
                selected_courses=selected_courses or [],
            )
            self._remember_generated_schedule(result, preferences, merge_preferences=False)
            self._remember(message, result["response"])
            return result

        if self._is_additive_schedule_request(message, selected_courses=selected_courses or []):
            preferences = _merge_schedule_preferences(self._last_schedule_preferences, preferences)
            result = self._add_to_previous_schedule(
                message,
                max_credits=target_credits,
                completed_courses=completed_courses or [],
                selected_courses=selected_courses or [],
                preferences=preferences,
            )
            self._remember_generated_schedule(result, preferences, merge_preferences=True)
            self._remember(message, result["response"])
            return result

        course_targets = self._resolve_schedule_courses(
            message,
            selected_courses=selected_courses or [],
            limit=COURSE_TARGET_LIMIT,
        )
        course_targets = _apply_campus_to_courses(course_targets, preferences.get("campus"))
        result = self._schedule_from_database_run(
            message,
            max_credits=target_credits,
            completed_courses=completed_courses or [],
            preferred_days=preferences["preferred_days"],
            avoided_days=preferences["avoided_days"],
            avoided_instructors=preferences["avoided_instructors"],
            avoided_time_blocks=preferences["avoided_time_blocks"],
            preferred_time_blocks=preferences["preferred_time_blocks"],
            selected_courses=course_targets,
            max_courses=max_courses,
        )
        self._remember_generated_schedule(result, preferences, merge_preferences=False)
        self._remember(message, result["response"])
        return result

    def _get_agent(self) -> Any:
        if self._agent:
            return self._agent
        self._agent = create_agent(
            model=get_groq_llm(),
            tools=TOOLS,
            system_prompt=(
                "You are an academic scheduling assistant for LAU students. Choose tools only when "
                "the student's intent requires course data, schedule generation, or conflict checking. "
                "For greetings, thanks, small talk, or unclear requests, answer directly and ask a "
                "brief helpful follow-up instead of calling a tool. Use course_search_tool for course "
                "discovery and recommendations, course_description_tool for exact course-code "
                "description questions, section_lookup_tool for real offered sections without "
                "optimization, schedule_generator_tool for schedule or semester planning requests, "
                "and conflict_checker_tool to verify selected schedules. Fill tool arguments using "
                "their schemas: course_codes, campus, max_credits, preferred_days, avoided_days, "
                "preferred_instructors, avoided_instructors, selected_courses, max_courses, and time "
                "blocks should be structured fields, not buried in prose. Resolve 'this course', "
                "'that course', and 'it' from last_discussed_courses when it is provided. If the "
                f"student states a credit target, use it; otherwise use {DEFAULT_MAX_CREDITS:g} "
                "credits. Deterministic tools enforce constraints; do not invent courses, sections, "
                "campuses, instructors, days, times, or rooms. When a tool returns JSON, summarize "
                "the useful result clearly for the student."
            ),
        )
        return self._agent

    def reset_memory(self) -> None:
        self._messages.clear()
        self._last_schedule_courses.clear()
        self._last_discussed_courses.clear()
        self._last_schedule_preferences = _empty_schedule_preferences()

    def memory_snapshot(self) -> list[dict[str, str]]:
        return list(self._messages)

    def _schedule_fallback_run(
        self,
        message: str,
        *,
        max_credits: float,
        completed_courses: list[str],
    ) -> dict[str, Any]:
        max_credits = extract_max_credits(message, max_credits)
        retrieval_query = self._contextual_query(message)
        courses = retrieve_relevant_courses(retrieval_query, top_k=40, unique_courses=False)
        generated = generate_optimal_schedules(
            courses,
            max_credits=max_credits,
            completed_courses=completed_courses,
            enforce_prerequisites=bool(completed_courses),
        )
        best = generated["best_schedule"]
        best["explanation"] = _format_schedule_response(best, message)
        return {"response": best["explanation"], "data": generated}

    def _schedule_from_database_run(
        self,
        message: str,
        *,
        max_credits: float,
        completed_courses: list[str],
        preferred_days: list[str],
        avoided_days: list[str],
        avoided_instructors: list[str],
        avoided_time_blocks: list[dict[str, Any]],
        preferred_time_blocks: list[dict[str, Any]],
        selected_courses: list[dict[str, Any]],
        pinned_courses: list[dict[str, Any]] | None = None,
        max_courses: int | None = None,
    ) -> dict[str, Any]:
        try:
            sections = fetch_schedule_sections(
                query=message,
                selected_courses=selected_courses,
                include_search_terms=True,
            )
        except RuntimeError:
            sections = []
        if not sections:
            return _empty_schedule_response(message)

        generated = generate_optimal_schedules(
            sections,
            max_credits=max_credits,
            completed_courses=completed_courses,
            preferred_days=preferred_days,
            avoided_days=avoided_days,
            avoided_instructors=avoided_instructors,
            avoided_time_blocks=avoided_time_blocks,
            preferred_time_blocks=preferred_time_blocks,
            pinned_courses=pinned_courses or [],
            enforce_prerequisites=bool(completed_courses),
            max_courses=max_courses,
            required_course_codes=[
                str(course.get("course_code") or "").strip()
                for course in selected_courses
                if str(course.get("course_code") or "").strip()
            ],
        )
        best = generated["best_schedule"]
        best["explanation"] = (
            _format_schedule_response(best, message)
            if best.get("selected_courses")
            else _no_valid_schedule_response(message, generated)
        )
        generated["source"] = "node_postgres"
        generated["preferences"] = _public_preferences(
            preferred_days=preferred_days,
            avoided_days=avoided_days,
            avoided_instructors=avoided_instructors,
            avoided_time_blocks=avoided_time_blocks,
            preferred_time_blocks=preferred_time_blocks,
            max_courses=max_courses,
        )
        return {"response": best["explanation"], "data": generated}

    def _add_to_previous_schedule(
        self,
        message: str,
        *,
        max_credits: float,
        completed_courses: list[str],
        selected_courses: list[dict[str, Any]],
        preferences: dict[str, Any],
    ) -> dict[str, Any]:
        if not self._last_schedule_courses:
            return _no_previous_schedule_response(message)

        addition_targets = self._resolve_schedule_courses(
            message,
            selected_courses=selected_courses,
            limit=ADDITIVE_COURSE_TARGET_LIMIT,
        )
        addition_targets = _remove_already_scheduled_targets(addition_targets, self._last_schedule_courses)
        addition_targets = _apply_campus_to_courses(addition_targets, preferences.get("campus"))
        if not addition_targets and not extract_course_codes(message):
            return _unchanged_previous_schedule_response(
                message,
                self._last_schedule_courses,
                "I kept the previous schedule because I could not identify which new course or topic to add.",
            )

        result = self._schedule_from_database_run(
            message,
            max_credits=max_credits,
            completed_courses=completed_courses,
            preferred_days=preferences["preferred_days"],
            avoided_days=preferences["avoided_days"],
            avoided_instructors=preferences["avoided_instructors"],
            avoided_time_blocks=preferences["avoided_time_blocks"],
            preferred_time_blocks=preferences["preferred_time_blocks"],
            selected_courses=addition_targets,
            pinned_courses=self._last_schedule_courses,
            max_courses=_extract_course_count_limit(message, pinned_count=len(self._last_schedule_courses)),
        )
        best = result.get("data", {}).get("best_schedule", {})
        selected = best.get("selected_courses") or []
        added = _newly_added_courses(selected, self._last_schedule_courses)
        if selected and added:
            best["explanation"] = _format_schedule_response(best, message, heading="Updated LAU schedule:")
            result["response"] = best["explanation"]
            result["data"]["best_schedule"] = best
            return result

        return _unchanged_previous_schedule_response(
            message,
            self._last_schedule_courses,
            "I kept the previous schedule because no valid added section fit the current constraints.",
            rejected_conflicts=result.get("data", {}).get("rejected_conflicts", []),
        )

    def _is_additive_schedule_request(
        self,
        message: str,
        *,
        selected_courses: list[dict[str, Any]] | None = None,
    ) -> bool:
        if ADDITIVE_SCHEDULE_RE.search(message or ""):
            return True
        has_previous_schedule = bool(self._last_schedule_courses)
        has_course_target = bool(selected_courses) or bool(extract_course_codes(message))
        if not has_previous_schedule or not has_course_target:
            return False
        return bool(ADDITIVE_SELECTED_COURSE_RE.search(message or "")) or bool(ADDITIVE_ACTION_RE.search(message or ""))

    def _is_instructor_course_request(self, message: str) -> bool:
        return bool(INSTRUCTOR_COURSE_INTENT_RE.search(message or ""))

    def _references_previous_course(self, message: str) -> bool:
        return bool(COURSE_REFERENCE_RE.search(message or ""))

    def _is_removal_schedule_request(self, message: str) -> bool:
        return bool(REMOVAL_SCHEDULE_RE.search(message or ""))

    def _remove_from_current_schedule(
        self,
        message: str,
        *,
        selected_courses: list[dict[str, Any]],
    ) -> dict[str, Any]:
        current_courses = _current_schedule_courses(
            selected_courses=selected_courses,
            remembered_courses=self._last_schedule_courses,
        )
        if not current_courses:
            return _no_previous_schedule_response(message)

        remaining, removed = _remove_matching_courses(current_courses, message)
        if not removed:
            return _unchanged_previous_schedule_response(
                message,
                current_courses,
                "I kept the schedule unchanged because I could not match the course you asked to remove.",
            )

        explanation = _format_removed_schedule_response(remaining, removed)
        schedule = {
            "selected_courses": remaining,
            "total_credits": sum(float(course.get("credits") or 0) for course in remaining),
            "score": 0.0,
            "conflicts": [],
            "explanation": explanation,
        }
        return {
            "response": explanation,
            "data": {
                "best_schedule": schedule,
                "alternative_schedules": [],
                "rejected_conflicts": [],
                "source": "session_schedule",
            },
        }

    def _resolve_schedule_courses(
        self,
        message: str,
        *,
        selected_courses: list[dict[str, Any]],
        limit: int,
    ) -> list[dict[str, Any]]:
        resolved: list[dict[str, Any]] = []
        seen: set[str] = set()

        def add_course(course: dict[str, Any]) -> None:
            code = course.get("course_code") or course.get("code") or course.get("course_id")
            code_text = str(code or "").strip()
            if not code_text:
                return
            key = _compact_code(code_text)
            if key in seen:
                return
            seen.add(key)
            resolved.append(dict(course, course_code=code_text.upper()))

        for course in selected_courses:
            add_course(course)

        if self._references_previous_course(message):
            for course in self._last_discussed_courses[:1]:
                add_course(course)

        for code in extract_course_codes(message):
            add_course({"course_code": code})

        if _should_infer_courses_from_preferences(message, selected_courses):
            for course in self._infer_courses_from_preferences(message, limit=limit):
                add_course(course)
                if len(resolved) >= limit:
                    break

        return resolved[:limit]

    def _infer_courses_from_preferences(self, message: str, *, limit: int) -> list[dict[str, Any]]:
        try:
            courses = retrieve_relevant_courses(message, top_k=limit, unique_courses=True)
        except Exception:
            return []
        targets = []
        for course in courses:
            code = course.get("course_code") or course.get("code")
            if not code:
                continue
            targets.append(
                {
                    "course_code": str(code).strip(),
                    "course_name": course.get("course_name") or course.get("title"),
                    "description": course.get("description"),
                }
            )
        return targets

    def _remember_generated_schedule(
        self,
        result: dict[str, Any],
        preferences: dict[str, Any],
        *,
        merge_preferences: bool,
    ) -> None:
        best = (result.get("data") or {}).get("best_schedule") or {}
        selected = best.get("selected_courses") or []
        if not selected:
            if (result.get("data") or {}).get("source") == "session_schedule":
                self._last_schedule_courses.clear()
                self._last_schedule_preferences = _empty_schedule_preferences()
            return
        self._last_schedule_courses = [dict(course) for course in selected]
        self._last_schedule_preferences = (
            _merge_schedule_preferences(self._last_schedule_preferences, preferences)
            if merge_preferences
            else _copy_schedule_preferences(preferences)
        )

    def _remember_discussed_courses(self, result: dict[str, Any]) -> None:
        courses = _courses_from_result_payload(result.get("data") or {})
        if courses:
            self._last_discussed_courses = courses[:10]

    def _remember_agent_payloads(self, result: Any) -> None:
        courses: list[dict[str, Any]] = []
        for payload in _extract_agent_payloads(result):
            courses.extend(_courses_from_result_payload(payload))
        if courses:
            self._last_discussed_courses = _dedupe_course_payloads(courses)[:10]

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
    best_schedule = payload.get("best_schedule")
    if isinstance(best_schedule, dict) and isinstance(best_schedule.get("selected_courses"), list):
        candidates.extend(best_schedule["selected_courses"])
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


def _empty_schedule_response(message: str) -> dict[str, Any]:
    requested = extract_course_codes(message)
    requested_text = ", ".join(requested) if requested else "the requested courses"
    explanation = (
        f"No LAU section data was returned for {requested_text}. "
        "I did not generate a schedule because there are no real sections, times, or campuses to use."
    )
    empty_schedule = {
        "selected_courses": [],
        "total_credits": 0.0,
        "score": 0.0,
        "conflicts": [],
        "explanation": explanation,
    }
    return {
        "response": explanation,
        "data": {
            "best_schedule": empty_schedule,
            "alternative_schedules": [],
            "rejected_conflicts": [],
            "source": "node_postgres",
        },
    }


def _no_valid_schedule_response(message: str, generated: dict[str, Any]) -> str:
    requested = extract_course_codes(message)
    requested_text = ", ".join(requested) if requested else "the requested courses"
    rejected = generated.get("rejected_conflicts") or []
    explanation = (
        f"LAU section data was found for {requested_text}, but no valid schedule could be created "
        "with the current constraints."
    )
    if rejected:
        reasons = []
        for item in rejected[:5]:
            code = item.get("course_code") or "Unknown course"
            section = item.get("section") or "N/A"
            reason = item.get("reason") or "Rejected by scheduler constraints."
            reasons.append(f"- {code} section {section}: {reason}")
        explanation += "\n" + "\n".join(reasons)
    return explanation


def _format_schedule_response(
    schedule: dict[str, Any],
    message: str,
    *,
    heading: str = "Suggested LAU schedule:",
) -> str:
    selected = schedule.get("selected_courses") or []
    requested = extract_course_codes(message)
    missing = _missing_requested_courses(requested, selected)
    total_credits = float(schedule.get("total_credits") or 0)
    weekly_hours = _weekly_hours(selected)
    conflicts = schedule.get("conflicts") or []

    if not selected:
        return _empty_schedule_response(message)["response"]

    lines = [heading]
    lines.extend(_format_section_line(index, course) for index, course in enumerate(selected, start=1))
    lines.append("")
    lines.append("Summary:")
    lines.append(f"- Courses scheduled: {len(selected)}")
    lines.append(f"- Total credits: {total_credits:g}")
    lines.append(f"- Weekly hours: {weekly_hours:g}")
    if conflicts:
        lines.append(f"- Conflicts: {len(conflicts)}")
    if missing:
        lines.append(f"- Not scheduled: {', '.join(missing)}")
    reason = _format_schedule_reason(selected, message)
    if reason:
        lines.append("")
        lines.append(f"Why this schedule: {reason}")
    return "\n".join(lines)


def _format_section_line(index: int, course: dict[str, Any]) -> str:
    code = course.get("course_code") or "N/A"
    name = course.get("course_name") or "N/A"
    section = course.get("section") or "N/A"
    campus = course.get("campus") or "N/A"
    days = _display_days(course.get("days"))
    start = course.get("start_time") or "N/A"
    end = course.get("end_time") or "N/A"
    instructor = course.get("instructor") or "N/A"
    room = course.get("room") or "N/A"
    return (
        f"{index}. {code} - {name} | Sec {section} | {campus} | "
        f"{days} {start}-{end} | {instructor} | {room}"
    )


def _missing_requested_courses(requested: list[str], selected: list[dict[str, Any]]) -> list[str]:
    selected_codes = {_compact_code(course.get("course_code")) for course in selected}
    return [code for code in requested if _compact_code(code) not in selected_codes]


def _compact_code(value: Any) -> str:
    return re.sub(r"\s+", "", str(value or "").upper())


def _display_days(value: Any) -> str:
    if isinstance(value, list):
        return "/".join(str(item) for item in value) if value else "N/A"
    days = normalize_days(value)
    return "/".join(days) if days else str(value or "N/A")


def _weekly_hours(courses: list[dict[str, Any]]) -> float:
    total_minutes = 0
    for course in courses:
        start = parse_time_value(course.get("start_time"))
        end = parse_time_value(course.get("end_time"))
        if not start or not end:
            continue
        day_count = len(normalize_days(course.get("days")))
        start_minutes = start.hour * 60 + start.minute
        end_minutes = end.hour * 60 + end.minute
        if end_minutes > start_minutes:
            total_minutes += (end_minutes - start_minutes) * day_count
    return round(total_minutes / 60, 2)


def _format_schedule_reason(courses: list[dict[str, Any]], message: str) -> str:
    reasons = ["it keeps the selected sections non-conflicting"]
    text = (message or "").lower()
    campuses = _dedupe_values([course.get("campus") for course in courses if course.get("campus")])
    if campuses:
        reasons.append(f"uses the requested/available campus ({', '.join(campuses)})")
    if re.search(r"\b(?:early|morning|finish\s+(?:early|earlier)|before\s+noon)\b", text):
        latest = _latest_end_time(courses)
        if latest:
            reasons.append(f"prioritizes earlier classes; the latest class ends at {latest}")
        else:
            reasons.append("prioritizes earlier class times where section data allows")
    if INSTRUCTOR_COURSE_INTENT_RE.search(message or ""):
        instructors = _dedupe_values([course.get("instructor") for course in courses if course.get("instructor")])
        if instructors:
            reasons.append(f"matches the requested instructor when available ({', '.join(instructors)})")
    if _extract_course_count_limit(message, pinned_count=0):
        reasons.append("respects the requested number of courses")
    return ", and ".join(reasons) + "."


def _latest_end_time(courses: list[dict[str, Any]]) -> str:
    latest = None
    latest_text = ""
    for course in courses:
        parsed = parse_time_value(course.get("end_time"))
        if parsed and (latest is None or parsed > latest):
            latest = parsed
            latest_text = str(course.get("end_time") or parsed.strftime("%H:%M"))
    return latest_text


def _extract_schedule_preferences(
    message: str,
    *,
    preferred_days: list[str],
) -> dict[str, Any]:
    return {
        "preferred_days": normalize_days(preferred_days) or _extract_preferred_days(message),
        "avoided_days": _extract_avoided_days(message),
        "avoided_instructors": _extract_avoided_instructors(message),
        "avoided_time_blocks": _extract_avoided_time_blocks(message),
        "preferred_time_blocks": _extract_preferred_time_blocks(message),
        "campus": extract_campus(message),
    }


def _empty_schedule_preferences() -> dict[str, Any]:
    return {
        "preferred_days": [],
        "avoided_days": [],
        "avoided_instructors": [],
        "avoided_time_blocks": [],
        "preferred_time_blocks": [],
        "campus": None,
    }


def _merge_schedule_preferences(base: dict[str, Any], current: dict[str, Any]) -> dict[str, Any]:
    merged = _copy_schedule_preferences(base)
    for key in ("preferred_days", "avoided_days", "avoided_instructors"):
        merged[key] = _dedupe_values([*merged.get(key, []), *current.get(key, [])])
    for key in ("avoided_time_blocks", "preferred_time_blocks"):
        merged[key] = _dedupe_time_blocks([*merged.get(key, []), *current.get(key, [])])
    merged["campus"] = current.get("campus") or base.get("campus")
    return merged


def _copy_schedule_preferences(preferences: dict[str, Any]) -> dict[str, Any]:
    return {
        "preferred_days": list(preferences.get("preferred_days") or []),
        "avoided_days": list(preferences.get("avoided_days") or []),
        "avoided_instructors": list(preferences.get("avoided_instructors") or []),
        "avoided_time_blocks": [dict(block) for block in preferences.get("avoided_time_blocks") or []],
        "preferred_time_blocks": [dict(block) for block in preferences.get("preferred_time_blocks") or []],
        "campus": preferences.get("campus"),
    }


def _public_preferences(
    *,
    preferred_days: list[str],
    avoided_days: list[str],
    avoided_instructors: list[str],
    avoided_time_blocks: list[dict[str, Any]],
    preferred_time_blocks: list[dict[str, Any]],
    max_courses: int | None = None,
) -> dict[str, Any]:
    return {
        "preferred_days": preferred_days,
        "avoided_days": avoided_days,
        "avoided_instructors": avoided_instructors,
        "avoided_time_blocks": avoided_time_blocks,
        "preferred_time_blocks": preferred_time_blocks,
        "max_courses": max_courses,
    }


def _should_infer_courses_from_preferences(
    message: str,
    selected_courses: list[dict[str, Any]],
) -> bool:
    if extract_course_codes(message):
        return False
    if not _has_meaningful_course_query(message):
        return False
    if not selected_courses:
        return True
    return bool(COURSE_INFERENCE_HINT_RE.search(message or ""))


def _has_meaningful_course_query(message: str) -> bool:
    text = re.sub(r"\b\d+(?:\.\d+)?\s*(?:credits?|crs?)\b", " ", message or "", flags=re.IGNORECASE)
    text = re.sub(
        r"\b(?:without|avoid|exclude|not with|do not want|don't want|dont want)\s+"
        r"(?:professor|prof\.?|instructor)?\s*[A-Za-z][A-Za-z .'-]{1,70}|"
        r"\bno\s+(?:professor|prof\.?|instructor)\s+[A-Za-z][A-Za-z .'-]{1,70}",
        " ",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(r"\b(?:beirut|byblos|jbeil|jbiel)\b", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"\b(?:mwf|tth|tr)\b", " ", text, flags=re.IGNORECASE)
    for word in DAY_WORDS:
        text = re.sub(rf"\b{re.escape(word)}\b", " ", text, flags=re.IGNORECASE)
    tokens = [
        token
        for token in re.findall(r"[a-zA-Z]{2,}", text.lower())
        if token not in COURSE_QUERY_STOPWORDS
    ]
    return bool(tokens)


def _extract_course_count_limit(message: str, *, pinned_count: int = 0) -> int | None:
    text = str(message or "").lower()
    number_words = {
        "one": 1,
        "two": 2,
        "three": 3,
        "four": 4,
        "five": 5,
        "six": 6,
    }
    number_pattern = "|".join(number_words)
    another = re.search(
        rf"\b(?:another|other|additional|extra)\s+(?P<count>\d+|{number_pattern})\s+"
        r"(?:[a-z]+\s+){0,3}(?:courses?|classes?)\b",
        text,
    )
    if another:
        count = _parse_count(another.group("count"))
        if count:
            if re.search(r"\b(?:with|plus|alongside|together\s+with)\s+(?:it|this|that)\b", text):
                return count + max(pinned_count, 1)
            return count + pinned_count if pinned_count else count

    exact = re.search(
        rf"\b(?P<count>\d+|{number_pattern})\s+(?:[a-z]+\s+){{0,3}}(?:courses?|classes?)\b",
        text,
    )
    if exact:
        return _parse_count(exact.group("count"))

    if re.search(r"\b(?:a|one|1)\s+(?:[a-z]+\s+){0,3}(?:course|class|section)\b", text):
        return 1 + pinned_count if pinned_count else 1
    return None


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


def _extract_preferred_days(message: str) -> list[str]:
    text = (message or "").lower()
    days: list[str] = []
    if re.search(r"\bmwf\b", text):
        days.extend(["Mon", "Wed", "Fri"])
    if re.search(r"\b(?:tr|tth)\b", text):
        days.extend(["Tue", "Thu"])

    for word, day in DAY_WORDS.items():
        if re.search(rf"\b{re.escape(word)}\b", text) and not _has_avoid_context(text, word):
            days.append(day)
    return normalize_days(_dedupe_values(days))


def _extract_avoided_days(message: str) -> list[str]:
    text = (message or "").lower()
    days: list[str] = []
    for word, day in DAY_WORDS.items():
        if _has_avoid_context(text, word) or re.search(rf"\b{re.escape(word)}\b.{0,16}\b(?:off|free)\b", text):
            days.append(day)
    return normalize_days(_dedupe_values(days))


def _extract_avoided_instructors(message: str) -> list[str]:
    instructors: list[str] = []
    patterns = [
        r"\b(?:without|avoid|exclude|do not want|don't want|dont want|no)\s+"
        r"[^.?!,]{0,80}?\bwith\s+(?:professor|prof\.?|instructor)?\s*"
        r"(?P<name>[A-Za-z][A-Za-z .'-]{1,70})",
        r"\b(?:do not take|don't take|dont take|not take|not taking)\s+"
        r"[^.?!,]{0,80}?\bwith\s+(?:professor|prof\.?|instructor)?\s*"
        r"(?P<name>[A-Za-z][A-Za-z .'-]{1,70})",
        r"\b(?:without|avoid|exclude|not with|no|do not want|don't want|dont want)\s+"
        r"(?:professor|prof\.?|instructor)?\s*(?P<name>[A-Za-z][A-Za-z .'-]{1,70})",
    ]
    for pattern in patterns:
        for match in re.finditer(pattern, message or "", re.IGNORECASE):
            name = _clean_instructor_name(match.group("name"))
            if name:
                instructors.append(name)
    return _dedupe_values(instructors)


def _clean_instructor_name(value: str) -> str:
    name = re.split(
        r"\b(?:and|or|but|on|at|after|before|from|during|classes?|courses?|schedule|timetable|in)\b|[,.;!?]",
        value,
        maxsplit=1,
        flags=re.IGNORECASE,
    )[0]
    name = " ".join(name.strip(" -").split())
    lowered = name.lower()
    if not name or lowered in TIME_BLOCKS or lowered in DAY_WORDS:
        return ""
    if lowered in COURSE_DEPARTMENT_WORDS:
        return ""
    if lowered in {"morning", "afternoon", "evening", "night", "early"}:
        return ""
    return name


def _extract_preferred_time_blocks(message: str) -> list[dict[str, Any]]:
    text = (message or "").lower()
    blocks: list[dict[str, Any]] = []

    for label, (start, end) in TIME_BLOCKS.items():
        if re.search(rf"\b{label}\b", text) and not _has_avoid_context(text, label):
            blocks.append(_time_block(start, end, label=label))

    for match in re.finditer(
        r"\bbetween\s+(?P<start>\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+"
        r"(?:and|to|-)\s+(?P<end>\d{1,2}(?::\d{2})?\s*(?:am|pm)?)",
        text,
        re.IGNORECASE,
    ):
        if _has_avoid_context(text, match.group(0)):
            continue
        start = _parse_user_time(match.group("start"), assume_pm_for_small=False)
        end = _parse_user_time(match.group("end"), assume_pm_for_small=True)
        if start and end:
            blocks.append(_time_block(start, end, label="preferred time"))

    for match in re.finditer(r"\bafter\s+(?P<time>\d{1,2}(?::\d{2})?\s*(?:am|pm)?)", text, re.IGNORECASE):
        if _has_avoid_context(text, match.group(0)):
            continue
        start = _parse_user_time(match.group("time"), assume_pm_for_small=True)
        if start:
            blocks.append(_time_block(start, "21:30", label="after"))

    for match in re.finditer(r"\bbefore\s+(?P<time>\d{1,2}(?::\d{2})?\s*(?:am|pm)?)", text, re.IGNORECASE):
        if _has_avoid_context(text, match.group(0)):
            continue
        end = _parse_user_time(match.group("time"), assume_pm_for_small=False)
        if end:
            blocks.append(_time_block("08:00", end, label="before"))

    return _dedupe_time_blocks(blocks)


def _extract_avoided_time_blocks(message: str) -> list[dict[str, Any]]:
    text = (message or "").lower()
    blocks: list[dict[str, Any]] = []

    for label, (start, end) in TIME_BLOCKS.items():
        if _has_avoid_context(text, label):
            blocks.append(_time_block(start, end, label=f"avoid {label}"))

    for match in re.finditer(
        r"\b(?:busy|unavailable|avoid|without|no classes?|not available)\s+"
        r"(?:from\s+)?(?P<start>\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+"
        r"(?:to|-|until|and)\s+(?P<end>\d{1,2}(?::\d{2})?\s*(?:am|pm)?)",
        text,
        re.IGNORECASE,
    ):
        start = _parse_user_time(match.group("start"), assume_pm_for_small=False)
        end = _parse_user_time(match.group("end"), assume_pm_for_small=True)
        if start and end:
            blocks.append(_time_block(start, end, label="avoid time"))

    for match in re.finditer(
        r"\b(?:avoid|without|no classes?|not)\s+after\s+"
        r"(?P<time>\d{1,2}(?::\d{2})?\s*(?:am|pm)?)",
        text,
        re.IGNORECASE,
    ):
        start = _parse_user_time(match.group("time"), assume_pm_for_small=True)
        if start:
            blocks.append(_time_block(start, "23:59", label="avoid after"))

    for match in re.finditer(
        r"\b(?:avoid|without|no classes?|not)\s+before\s+"
        r"(?P<time>\d{1,2}(?::\d{2})?\s*(?:am|pm)?)",
        text,
        re.IGNORECASE,
    ):
        end = _parse_user_time(match.group("time"), assume_pm_for_small=False)
        if end:
            blocks.append(_time_block("00:00", end, label="avoid before"))

    return _dedupe_time_blocks(blocks)


def _has_avoid_context(text: str, target: str) -> bool:
    target_pattern = re.escape(target.lower())
    return bool(
        re.search(
            rf"\b(?:avoid|without|no|not|free|off|busy|unavailable|can't|cannot|do not want|don't want|dont want)\b"
            rf"[^.?!]{{0,45}}\b{target_pattern}\b",
            text,
            re.IGNORECASE,
        )
    )


def _parse_user_time(value: str, *, assume_pm_for_small: bool) -> str | None:
    raw = re.sub(r"\s+", " ", str(value or "").strip().lower())
    raw = re.sub(r"(\d)(am|pm)\b", r"\1 \2", raw)
    has_meridiem = bool(re.search(r"\b(?:am|pm)\b", raw))
    if not has_meridiem:
        match = re.match(r"^(?P<hour>\d{1,2})(?::(?P<minute>\d{2}))?$", raw)
        if not match:
            return None
        hour = int(match.group("hour"))
        minute = int(match.group("minute") or 0)
        if assume_pm_for_small and 1 <= hour <= 7:
            hour += 12
        if hour > 23 or minute > 59:
            return None
        return f"{hour:02d}:{minute:02d}"

    parsed = parse_time_value(raw)
    return parsed.strftime("%H:%M") if parsed else None


def _time_block(start: str, end: str, *, label: str) -> dict[str, Any]:
    return {"start": start, "end": end, "label": label}


def _dedupe_time_blocks(blocks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen = set()
    deduped: list[dict[str, Any]] = []
    for block in blocks:
        key = (
            block.get("start"),
            block.get("end"),
            tuple(normalize_days(block.get("days") or [])),
        )
        if key in seen:
            continue
        seen.add(key)
        deduped.append(block)
    return deduped


def _dedupe_values(values: list[Any]) -> list[Any]:
    seen = set()
    deduped = []
    for value in values:
        normalized = re.sub(r"\s+", " ", str(value or "").strip())
        key = normalized.lower()
        if not key or key in seen:
            continue
        seen.add(key)
        deduped.append(normalized)
    return deduped


def _apply_campus_to_courses(courses: list[dict[str, Any]], campus: Any) -> list[dict[str, Any]]:
    campus_value = str(campus or "").strip()
    if not campus_value:
        return courses
    return [
        dict(course, campus=course.get("campus") or campus_value)
        for course in courses
    ]


def _remove_already_scheduled_targets(
    targets: list[dict[str, Any]],
    scheduled: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    scheduled_codes = {_compact_code(course.get("course_code")) for course in scheduled}
    return [target for target in targets if _compact_code(target.get("course_code")) not in scheduled_codes]


def _newly_added_courses(
    selected: list[dict[str, Any]],
    previous: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    previous_codes = {_compact_code(course.get("course_code")) for course in previous}
    return [course for course in selected if _compact_code(course.get("course_code")) not in previous_codes]


def _current_schedule_courses(
    *,
    selected_courses: list[dict[str, Any]],
    remembered_courses: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    source = remembered_courses or selected_courses
    return [dict(course) for course in source]


def _remove_matching_courses(
    courses: list[dict[str, Any]],
    message: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    targets = _removal_targets(message)
    if not targets:
        return courses, []

    remaining = []
    removed = []
    for course in courses:
        if any(_course_matches_removal_target(course, target) for target in targets):
            removed.append(course)
        else:
            remaining.append(course)
    return remaining, removed


def _removal_targets(message: str) -> list[str]:
    targets = [*extract_course_codes(message)]
    for match in re.finditer(
        r"\b(?:remove|drop|delete|take\s+out|exclude)\s+(?P<target>[^.?!]+)",
        message or "",
        re.IGNORECASE,
    ):
        target = match.group("target")
        target = re.split(
            r"\b(?:from|out\s+of|off)\b",
            target,
            maxsplit=1,
            flags=re.IGNORECASE,
        )[0]
        target = re.sub(r"\b(?:the|a|an|course|class)\b", " ", target, flags=re.IGNORECASE)
        cleaned = " ".join(target.strip(" ,;:-").split())
        if cleaned:
            targets.append(cleaned)
    return _dedupe_values(targets)


def _course_matches_removal_target(course: dict[str, Any], target: str) -> bool:
    compact_target = _compact_code(target)
    if compact_target and compact_target == _compact_code(course.get("course_code")):
        return True

    normalized_target = _normalize_match_text(target)
    if not normalized_target:
        return False
    candidates = [
        course.get("course_code"),
        course.get("course_name"),
        course.get("title"),
        course.get("course_id"),
        course.get("id"),
    ]
    combined = _normalize_match_text(" ".join(str(value or "") for value in candidates))
    return normalized_target in combined


def _normalize_match_text(value: Any) -> str:
    return " ".join(re.sub(r"[^a-z0-9]+", " ", str(value or "").lower()).split())


def _format_removed_schedule_response(
    remaining: list[dict[str, Any]],
    removed: list[dict[str, Any]],
) -> str:
    removed_text = ", ".join(
        f"{course.get('course_code') or 'N/A'} - {course.get('course_name') or 'N/A'}"
        for course in removed
    )
    if not remaining:
        return f"Removed {removed_text}. The schedule is now empty."

    schedule = {
        "selected_courses": remaining,
        "total_credits": sum(float(course.get("credits") or 0) for course in remaining),
        "conflicts": [],
    }
    return (
        f"Removed {removed_text}.\n\n"
        + _format_schedule_response(schedule, "", heading="Updated LAU schedule:")
    )


def _no_previous_schedule_response(message: str) -> dict[str, Any]:
    explanation = (
        "I cannot edit a previous schedule yet because this session does not have one generated. "
        "Generate a schedule first, then ask me to add or remove courses from it."
    )
    return _empty_payload(explanation, source="node_postgres")


def _unchanged_previous_schedule_response(
    message: str,
    previous_courses: list[dict[str, Any]],
    explanation: str,
    *,
    rejected_conflicts: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    schedule = {
        "selected_courses": previous_courses,
        "total_credits": sum(float(course.get("credits") or 0) for course in previous_courses),
        "score": 0.0,
        "conflicts": [],
        "explanation": explanation,
    }
    return {
        "response": explanation,
        "data": {
            "best_schedule": schedule,
            "alternative_schedules": [],
            "rejected_conflicts": rejected_conflicts or [],
            "source": "node_postgres",
        },
    }


def _empty_payload(explanation: str, *, source: str) -> dict[str, Any]:
    empty_schedule = {
        "selected_courses": [],
        "total_credits": 0.0,
        "score": 0.0,
        "conflicts": [],
        "explanation": explanation,
    }
    return {
        "response": explanation,
        "data": {
            "best_schedule": empty_schedule,
            "alternative_schedules": [],
            "rejected_conflicts": [],
            "source": source,
        },
    }
