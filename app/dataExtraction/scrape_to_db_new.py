import os
import re
import sys
from datetime import datetime
from pathlib import Path

import psycopg
from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

# Term code can be supplied as the first CLI argument (e.g. `python scrape_to_db_new.py 202720`)
# or via the TERM_CODE environment variable. Falls back to a default for manual runs.
TERM_CODE = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("TERM_CODE", "202710")
CAMPUS_MAP = {
    "beirut campus": 1,
    "byblos campus": 2,
}

DATABASE_URL = os.environ.get("DATABASE_URL", "")
if not DATABASE_URL:
    print("DATABASE_URL is required. Set it in .env or the environment before running this script.")
    raise SystemExit(1)

try:
    test_connection = psycopg.connect(DATABASE_URL)
    test_connection.close()
    print("Database connection verified successfully")
except psycopg.Error as err:
    print(f"Error connecting to database: {err}")
    raise SystemExit(1)

def get_connection():
    return psycopg.connect(DATABASE_URL)

def parse_course_name(course_name):
    parts = [part.strip() for part in course_name.split(" - ")]
    if len(parts) < 4:
        return course_name.strip(), None, None, None

    course_title = parts[0] or None
    course_crn = safe_int(parts[1])
    course_code = parts[2] or None
    section_number = safe_int(parts[3])
    return course_title, course_crn, course_code, section_number

def safe_int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None

def parse_time(days_text, time_text):
    days = clean_text(days_text)
    raw_time = clean_text(time_text)

    if not raw_time or raw_time.upper() == "TBA":
        return days, None, None

    time_match = re.search(
        r"(\d{1,2}:\d{2}\s*[ap]m)\s*-\s*(\d{1,2}:\d{2}\s*[ap]m)",
        raw_time,
        re.IGNORECASE,
    )
    if not time_match:
        return days, None, None

    start_time = parse_clock_time(time_match.group(1))
    end_time = parse_clock_time(time_match.group(2))
    return days, start_time, end_time

def parse_clock_time(value):
    try:
        return datetime.strptime(value.strip().lower(), "%I:%M %p").time()
    except ValueError:
        return None

def parse_location(location_text):
    location = clean_text(location_text)
    if not location or location.upper() in {"N/A", "TBA"}:
        return None, None

    parts = location.rsplit(" ", 1)
    if len(parts) == 2 and re.search(r"\d", parts[1]):
        return parts[0].strip() or None, parts[1].strip() or None

    return location, None

def clean_text(value):
    if value is None:
        return None

    cleaned = re.sub(r"\s+", " ", value).strip()
    if not cleaned or cleaned.upper() in {"N/A", "TBA"}:
        return None
    return cleaned

def parse_campus(detail_text):
    if detail_text is None:
        return None

    for line in detail_text.splitlines():
        campus_line = clean_text(line)
        if not campus_line:
            continue

        campus_value = CAMPUS_MAP.get(campus_line.lower())
        if campus_value is not None:
            return campus_value

    return None

def create_target_tables():
    create_courses_query = """
    CREATE TABLE IF NOT EXISTS courses (
        course_code TEXT PRIMARY KEY,
        title TEXT NULL DEFAULT NULL,
        credits INTEGER NOT NULL DEFAULT 0,
        prerequisite TEXT NULL DEFAULT NULL,
        description TEXT NULL DEFAULT NULL
    );
    """

    create_sections_query = """
    CREATE TABLE IF NOT EXISTS course_sections (
        crn INTEGER PRIMARY KEY,
        course_code TEXT NULL DEFAULT NULL,
        semester TEXT NULL DEFAULT NULL,
        section_number INTEGER NULL DEFAULT NULL,
        instructor_name TEXT NULL DEFAULT NULL,
        days TEXT NULL DEFAULT NULL,
        room TEXT NULL DEFAULT NULL,
        start_time TIME NULL DEFAULT NULL,
        end_time TIME NULL DEFAULT NULL,
        building TEXT NULL DEFAULT NULL,
        campus INTEGER NULL DEFAULT NULL,
        CONSTRAINT course_sections_course_code_fkey
            FOREIGN KEY (course_code)
            REFERENCES courses (course_code)
            ON UPDATE NO ACTION
            ON DELETE NO ACTION
    );
    """

    conn = get_connection()
    try:
        with conn:
            with conn.cursor() as cursor:
                cursor.execute(create_courses_query)
                cursor.execute(create_sections_query)
        print("Target tables created or already exist")
    except psycopg.Error as err:
        print(f"Error creating tables: {err}")
        conn.rollback()
        raise
    finally:
        conn.close()

def save_courses_to_db(courses_list, semester):
    course_insert_query = """
    INSERT INTO courses (course_code, title, credits, prerequisite, description)
    VALUES (%s, %s, %s, %s, %s)
    ON CONFLICT (course_code) DO UPDATE
    SET title = COALESCE(EXCLUDED.title, courses.title),
        credits = COALESCE(courses.credits, EXCLUDED.credits),
        prerequisite = COALESCE(courses.prerequisite, EXCLUDED.prerequisite),
        description = COALESCE(courses.description, EXCLUDED.description);
    """

    section_insert_query = """
    INSERT INTO course_sections (
        crn, course_code, semester, section_number, instructor_name,
        days, room, start_time, end_time, building, campus
    )
    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
    ON CONFLICT (crn) DO UPDATE
    SET course_code = COALESCE(EXCLUDED.course_code, course_sections.course_code),
        semester = COALESCE(EXCLUDED.semester, course_sections.semester),
        section_number = COALESCE(EXCLUDED.section_number, course_sections.section_number),
        instructor_name = COALESCE(EXCLUDED.instructor_name, course_sections.instructor_name),
        days = COALESCE(EXCLUDED.days, course_sections.days),
        room = COALESCE(EXCLUDED.room, course_sections.room),
        start_time = COALESCE(EXCLUDED.start_time, course_sections.start_time),
        end_time = COALESCE(EXCLUDED.end_time, course_sections.end_time),
        building = COALESCE(EXCLUDED.building, course_sections.building),
        campus = COALESCE(EXCLUDED.campus, course_sections.campus);
    """

    conn = get_connection()
    saved_sections = 0
    try:
        with conn:
            with conn.cursor() as cursor:
                for course in courses_list:
                    course_title, course_crn, course_code, section_number = parse_course_name(
                        course["course_name"]
                    )

                    if not course_code or course_crn is None:
                        print(f"Skipping unparseable course entry: {course['course_name']}")
                        continue

                    days, start_time, end_time = parse_time(
                        course["days"],
                        course["time"],
                    )
                    building, room = parse_location(course["location"])
                    instructor_name = clean_text(course["instructor"])
                    campus = parse_campus(course["details"])

                    cursor.execute(
                        course_insert_query,
                        (course_code, course_title, 0, None, None),
                    )
                    cursor.execute(
                        section_insert_query,
                        (
                            course_crn,
                            course_code,
                            semester,
                            section_number,
                            instructor_name,
                            days,
                            room,
                            start_time,
                            end_time,
                            building,
                            campus,
                        ),
                    )
                    saved_sections += 1

        print(f"Successfully saved {saved_sections} course sections to database")
    except psycopg.Error as err:
        print(f"Error saving to database: {err}")
        raise
    finally:
        conn.close()

def scrape_and_save_courses():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()

        print("Step 1: Navigating to the schedule page...")
        page.goto("https://banweb.lau.edu.lb/prod/bwckschd.p_disp_dyn_sched")

        term_dropdown = page.locator("#term_input_id")
        term_dropdown.select_option(value=TERM_CODE)
        semester = term_dropdown.locator("option:checked").inner_text().strip().replace(" (View only)", "")

        with page.expect_navigation():
            page.locator('input[value="Submit"]').click()

        print("Step 2: Selecting all subjects...")
        subj_dropdown = page.locator("#subj_id")
        all_subjects = subj_dropdown.locator("option").evaluate_all(
            "options => options.map(option => option.value).filter(Boolean)"
        )
        subj_dropdown.select_option(value=all_subjects)

        print("Step 3: Loading results (this may take a moment)...")
        with page.expect_navigation(timeout=90000):
            page.locator('input[value="Class Search"]').click()

        print("Step 4: Extracting data from results...")
        courses_list = []
        
        # Get count of headers to loop exactly that many times
        headers_count = page.locator("th.ddtitle").count()
        print(f"Found {headers_count} course headers.")

        for i in range(headers_count):
            header = page.locator("th.ddtitle").nth(i)
            course_name = header.inner_text().strip()
            
            # Use XPath to safely find the specific 'td.dddefault' immediately following this header
            # This ensures we don't accidentally grab a table from the next course if this one lacks a table.
            details_cell = header.locator("xpath=../following-sibling::tr[1]/td[contains(@class, 'dddefault')]")
            
            if details_cell.count() == 0:
                print(f"Skipping {course_name}: No details container found.")
                continue

            details_text = details_cell.inner_text()
            
            # Default empty values in case there's no meeting table
            time_info = days_info = location_info = instructor_info = None
            
            # Look for the table strictly inside the specific details cell
            meeting_table = details_cell.locator('table[summary^="This table lists"]')
            
            if meeting_table.count() > 0:
                rows = meeting_table.locator("tr").all()
                if len(rows) > 1:
                    cols = rows[1].locator("td").all()
                    time_info = cols[1].inner_text().strip() if len(cols) > 1 else None
                    days_info = cols[2].inner_text().strip() if len(cols) > 2 else None
                    location_info = cols[3].inner_text().strip() if len(cols) > 3 else None
                    instructor_info = cols[6].inner_text().strip() if len(cols) > 6 else None

            courses_list.append(
                {
                    "course_name": course_name,
                    "time": time_info,
                    "days": days_info,
                    "location": location_info,
                    "instructor": instructor_info,
                    "details": details_text,
                }
            )

        save_courses_to_db(courses_list, semester)
        browser.close()

if __name__ == "__main__":
    create_target_tables()
    scrape_and_save_courses()