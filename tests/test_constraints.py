from __future__ import annotations

import sys
from datetime import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.scheduler.constraints import (
    check_schedule_conflicts,
    day_overlap,
    normalize_days,
    parse_meeting_time,
    parse_time_value,
    prerequisites_satisfied,
    sections_conflict,
    time_conflict,
)


def test_normalize_days_handles_aliases_and_compact_tokens():
    assert normalize_days("MWF") == ["Mon", "Wed", "Fri"]
    assert normalize_days("TTH") == ["Tue", "Thu"]
    assert normalize_days(["Monday", "wednesday"]) == ["Mon", "Wed"]
    assert normalize_days("TBA") == []
    assert normalize_days(None) == []


def test_parse_time_value_supports_multiple_formats():
    assert parse_time_value("09:30") == time(9, 30)
    assert parse_time_value("2:15 pm") == time(14, 15)
    assert parse_time_value("8 AM") == time(8, 0)
    assert parse_time_value("TBA") is None
    assert parse_time_value("garbage") is None


def test_parse_meeting_time_extracts_days_and_range():
    days, start, end = parse_meeting_time("MWF 9:00 AM - 9:50 AM")
    assert days == ["Mon", "Wed", "Fri"]
    assert start == "09:00"
    assert end == "09:50"


def test_time_conflict_detects_overlap_and_respects_boundaries():
    assert time_conflict("09:00", "10:00", "09:30", "10:30") is True
    # Back-to-back sections do not conflict.
    assert time_conflict("09:00", "10:00", "10:00", "11:00") is False
    # Missing times never conflict.
    assert time_conflict(None, "10:00", "09:30", "10:30") is False


def test_sections_conflict_requires_shared_day():
    monday = {"days": "Mon", "start_time": "09:00", "end_time": "10:00"}
    tuesday = {"days": "Tue", "start_time": "09:00", "end_time": "10:00"}
    monday_late = {"days": "Mon", "start_time": "09:30", "end_time": "10:30"}
    assert sections_conflict(monday, tuesday) is False
    assert sections_conflict(monday, monday_late) is True


def test_check_schedule_conflicts_reports_pairs():
    sections = [
        {"course_code": "CSC 310", "section": "1", "days": "MWF", "start_time": "09:00", "end_time": "09:50"},
        {"course_code": "MTH 201", "section": "2", "days": "MW", "start_time": "09:30", "end_time": "10:20"},
        {"course_code": "PHY 101", "section": "3", "days": "TTH", "start_time": "09:00", "end_time": "10:15"},
    ]
    conflicts = check_schedule_conflicts(sections)
    assert len(conflicts) == 1
    assert conflicts[0]["course_a"] == "CSC 310"
    assert conflicts[0]["course_b"] == "MTH 201"


def test_day_overlap():
    assert day_overlap("MWF", "Fri") is True
    assert day_overlap("TTH", "MWF") is False


def test_prerequisites_satisfied():
    course = {"prerequisites": "CSC 245 and MTH 201"}
    ok, missing = prerequisites_satisfied(course, {"CSC 245", "MTH 201"})
    assert ok is True and missing == []
    ok, missing = prerequisites_satisfied(course, {"CSC 245"})
    assert ok is False and missing == ["MTH 201"]
    ok, missing = prerequisites_satisfied({"prerequisites": None}, set())
    assert ok is True
