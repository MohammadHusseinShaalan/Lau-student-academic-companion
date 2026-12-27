import os
import re
from pathlib import Path

import psycopg
from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

DATABASE_URL = os.environ.get("DATABASE_URL", "")
if not DATABASE_URL:
    print("DATABASE_URL is required. Set it in .env or the environment before running this script.")
    raise SystemExit(1)

def get_connection():
    return psycopg.connect(DATABASE_URL)

def create_courses_table():
    query = """
    CREATE TABLE IF NOT EXISTS courses (
        course_code TEXT PRIMARY KEY,
        title TEXT NULL DEFAULT NULL,
        credits INTEGER NOT NULL DEFAULT 0,
        prerequisite TEXT NULL DEFAULT NULL,
        description TEXT NULL DEFAULT NULL
    );
    """
    conn = get_connection()
    try:
        with conn:
            with conn.cursor() as cursor:
                cursor.execute(query)
    finally:
        conn.close()

def clean_course_code(code):
    """Standardizes format to 'COE 543'."""
    if code:
        return re.sub(r'([a-zA-Z]+)\s*(\d+)', r'\1 \2', code.strip()).upper()
    return None

def extract_credits(credit_string):
    """Extracts integer credits from '[3–0, 3 cr.]'."""
    if not credit_string:
        return None
    match = re.search(r',\s*(\d+)\s*cr', credit_string, re.IGNORECASE)
    return int(match.group(1)) if match else None

def save_to_db(courses_data):
    query = """
    INSERT INTO courses (course_code, title, credits, prerequisite, description)
    VALUES (%s, %s, %s, %s, %s)
    ON CONFLICT (course_code) DO UPDATE
    SET title = EXCLUDED.title,
        credits = EXCLUDED.credits,
        prerequisite = EXCLUDED.prerequisite,
        description = EXCLUDED.description;
    """
    conn = get_connection()
    try:
        with conn:
            with conn.cursor() as cursor:
                for c in courses_data:
                    c_code = clean_course_code(c['code'])
                    c_credits = extract_credits(c['raw_credits'])
                    
                    if not c_code:
                        continue

                    cursor.execute(query, (
                        c_code,
                        c['title'],
                        c_credits,
                        c['prerequisite'],
                        c['description']
                    ))
        print(f"   Successfully synced {len(courses_data)} courses to database.")
    except psycopg.Error as e:
        print(f"   Database Error: {e}")
        raise
    finally:
        conn.close()

def scrape_catalog_to_db():
    create_courses_table()

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()

        print("Step 1: Navigating to the Catalog...")
        page.goto("https://catalog.lau.edu.lb/2025-2026/courses/")

        dept_links_locator = page.locator(".linklist li a")
        total_depts = dept_links_locator.count()

        for i in range(total_depts):
            link = page.locator(".linklist li a").nth(i)
            dept_code = link.locator("span").inner_text().strip()
            
            print(f"[{i+1}/{total_depts}] Entering Department: {dept_code}")

            with page.expect_navigation():
                link.click()

            # JavaScript block with fix: replaced .strip() with .trim()
            department_courses = page.evaluate('''() => {
                let results = [];
                let headers = document.querySelectorAll('h3');
                
                headers.forEach(h3 => {
                    let crnSpan = h3.querySelector('span.crn');
                    if (!crnSpan) return;

                    let code = crnSpan.innerText.trim();
                    let title = h3.innerText.replace(code, '').trim();
                    
                    let raw_credits = null;
                    let description = null;
                    let prerequisite = null;

                    let sibling = h3.nextElementSibling;
                    while (sibling && sibling.tagName !== 'H3') {
                        if (sibling.tagName === 'H4' && sibling.classList.contains('courseData')) {
                            raw_credits = sibling.innerText.trim();
                        } 
                        else if (sibling.tagName === 'P') {
                            let text = sibling.innerText.trim();
                            if (text.toLowerCase().startsWith('prerequisite:')) {
                                prerequisite = text;
                            } else if (!description && text.length > 5) {
                                description = text;
                            }
                        }
                        sibling = sibling.nextElementSibling;
                    }

                    results.push({
                        code: code,
                        title: title,
                        raw_credits: raw_credits,
                        description: description || "No description available",
                        prerequisite: prerequisite
                    });
                });
                return results;
            }''')

            if department_courses:
                save_to_db(department_courses)

            print(f"   Finished {dept_code}. Returning to main list...")
            with page.expect_navigation():
                page.click(".coursesListBtn")

        browser.close()

if __name__ == "__main__":
    scrape_catalog_to_db()