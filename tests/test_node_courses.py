from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.integrations.node_courses import extract_campus, extract_course_codes, extract_crns


def test_extract_course_codes_normalizes_and_dedupes():
    codes = extract_course_codes("I want csc310 and CSC 310 plus MTH 201")
    assert codes == ["CSC 310", "MTH 201"]


def test_extract_course_codes_handles_empty_input():
    assert extract_course_codes("") == []
    assert extract_course_codes(None) == []


def test_extract_campus_maps_byblos_variants_to_jbeil():
    assert extract_campus("courses in Byblos please") == "Jbeil"
    assert extract_campus("in beirut") == "Beirut"
    assert extract_campus("no campus mentioned") is None


def test_extract_crns():
    assert extract_crns("register 12345 and 6789") == ["12345", "6789"]
    assert extract_crns("no crn here") == []
