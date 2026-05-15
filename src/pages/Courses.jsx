import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, ExternalLink, Search } from "lucide-react";
import "./Courses.css";

const API_BASE_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");
const CATALOG_URL = "https://catalog.lau.edu.lb/2025-2026/courses/";
const MAX_COURSES_PER_REQUEST = 300;

function cleanText(value, fallback = "N/A") {
  const text = String(value ?? "")
    .replace(/\u00c2\u00a0/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/\u00c2\u00b7/g, "-")
    .replace(/\s+/g, " ")
    .trim();

  return text || fallback;
}

function getDepartmentCode(courseCode) {
  const match = cleanText(courseCode, "").match(/^[A-Z]+/i);
  return match ? match[0].toUpperCase() : "N/A";
}

function formatPrerequisites(prerequisites) {
  if (!Array.isArray(prerequisites) || prerequisites.length === 0) {
    return "N/A";
  }

  const validPrerequisites = prerequisites.map((item) => cleanText(item, "")).filter(Boolean);
  return validPrerequisites.length > 0 ? validPrerequisites.join(", ") : "N/A";
}

function normalizeCourse(course) {
  const courseCode = cleanText(course.course_code);
  const departmentCode = getDepartmentCode(courseCode);

  return {
    id: cleanText(course.course_id || course.id || courseCode),
    courseCode,
    courseName: cleanText(course.course_name),
    credits: cleanText(course.credits),
    prerequisites: formatPrerequisites(course.prerequisites),
    campus: cleanText(course.campus),
    description: cleanText(course.description, "No description available in the database."),
    departmentCode,
    sourceUrl: departmentCode === "N/A" ? CATALOG_URL : `${CATALOG_URL}${departmentCode.toLowerCase()}.php`
  };
}

function getDepartmentOptions(courses) {
  return Array.from(new Set(courses.map((course) => course.departmentCode).filter((code) => code !== "N/A")))
    .sort()
    .map((code) => ({ code }));
}

async function fetchCourseCatalog(searchQuery, signal) {
  const url = new URL(`${API_BASE_URL}/api/courses/catalog`);
  url.searchParams.set("limit", String(MAX_COURSES_PER_REQUEST));

  if (searchQuery.trim()) {
    url.searchParams.set("search", searchQuery.trim());
  }

  const response = await fetch(url, { signal });
  const data = await response.json().catch(() => ({}));

  if (!response.ok || data.success === false) {
    throw new Error(data.message || "Unable to load courses from the database.");
  }

  return Array.isArray(data) ? data.map(normalizeCourse) : [];
}

export default function Courses() {
  const [courses, setCourses] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("all");

  useEffect(() => {
    const controller = new AbortController();
    const requestDelay = window.setTimeout(async () => {
      setIsLoading(true);
      setErrorMessage("");

      try {
        const catalog = await fetchCourseCatalog(searchQuery, controller.signal);
        setCourses(catalog);
      } catch (error) {
        if (error.name !== "AbortError") {
          setCourses([]);
          setErrorMessage(error.message || "Unable to load courses from the database.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }, 250);

    return () => {
      window.clearTimeout(requestDelay);
      controller.abort();
    };
  }, [searchQuery]);

  const departmentOptions = useMemo(() => getDepartmentOptions(courses), [courses]);

  const visibleCourses = useMemo(() => {
    if (departmentFilter === "all") {
      return courses;
    }

    return courses.filter((course) => course.departmentCode === departmentFilter);
  }, [courses, departmentFilter]);

  useEffect(() => {
    if (departmentFilter !== "all" && !departmentOptions.some((department) => department.code === departmentFilter)) {
      setDepartmentFilter("all");
    }
  }, [departmentFilter, departmentOptions]);

  return (
    <div className="courses-page">
      <div className="courses-header">
        <div>
          <h1>Courses</h1>
          <p>Browse database courses with their official catalog descriptions.</p>
        </div>
        <a className="catalog-source-link" href={CATALOG_URL} target="_blank" rel="noreferrer">
          <ExternalLink size={16} />
          LAU Catalog 2025-2026
        </a>
      </div>

      <div className="courses-container">
        <section className="courses-toolbar">
          <label className="courses-search">
            <Search size={19} />
            <input
              type="text"
              placeholder="Search code, course name, or description..."
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="search-input"
            />
          </label>

          <select
            className="department-filter"
            value={departmentFilter}
            onChange={(event) => setDepartmentFilter(event.target.value)}
            aria-label="Filter by department"
          >
            <option value="all">All departments</option>
            {departmentOptions.map((department) => (
              <option value={department.code} key={department.code}>
                {department.code}
              </option>
            ))}
          </select>
        </section>

        <div className="courses-summary">
          <span>{visibleCourses.length} courses shown</span>
          <span>{courses.length} loaded from database</span>
        </div>

        <div className="courses-list">
          {isLoading && (
            <p className="status">Loading courses from the database...</p>
          )}

          {!isLoading && errorMessage && (
            <p className="status error">{errorMessage}</p>
          )}

          {!isLoading && !errorMessage && visibleCourses.map((course) => (
            <article className="course-card" key={course.id}>
              <div className="course-card-icon">
                <BookOpen size={18} />
              </div>
              <div className="course-card-body">
                <div className="course-card-header">
                  <div>
                    <p className="course-code">{course.courseCode}</p>
                    <h2>{course.courseName}</h2>
                  </div>
                  <span className="department-pill">{course.departmentCode}</span>
                </div>
                <div className="course-meta">
                  <span>{course.credits} credits</span>
                  <span>{course.campus}</span>
                  <span>Prerequisites: {course.prerequisites}</span>
                </div>
                <p className="course-description">{course.description}</p>
                <a className="course-source-link" href={course.sourceUrl} target="_blank" rel="noreferrer">
                  View catalog source
                  <ExternalLink size={14} />
                </a>
              </div>
            </article>
          ))}

          {!isLoading && !errorMessage && courses.length === MAX_COURSES_PER_REQUEST && (
            <p className="status">
              Showing up to {MAX_COURSES_PER_REQUEST} database results. Use search to narrow the list.
            </p>
          )}

          {!isLoading && !errorMessage && visibleCourses.length === 0 && (
            <p className="status">No courses found for this search.</p>
          )}
        </div>
      </div>
    </div>
  );
}
