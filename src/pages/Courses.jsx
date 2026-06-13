import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, BookOpen, CalendarClock, Download, ExternalLink, Search, Send, X } from "lucide-react";
import "./Courses.css";

const API_BASE_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");
const CATALOG_URL = "https://catalog.lau.edu.lb/2025-2026/courses/";
const MAX_COURSES_PER_REQUEST = 300;

// Banner Add/Drop worksheet has exactly 10 CRN boxes.
const MAX_WORKSHEET_CRNS = 10;
const BANNER_MENU_URL = "https://banweb.lau.edu.lb/prod/twbkwbis.P_GenMenu?name=bmenu.P_MainMnu";

// Term code = `${year}${suffix}`. The student never types the number — it's
// derived from these two dropdowns (kept in sync with register.js).
const TERM_SUFFIX = {
  "Academic Year": "05",
  Fall: "10",
  Spring: "20",
  Summer: "30"
};
const TERM_OPTIONS = Object.keys(TERM_SUFFIX);
const YEAR_OPTIONS = (() => {
  const base = new Date().getFullYear();
  return [base, base + 1, base + 2];
})();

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

export default function Courses({ selectedCourses = [] }) {
  const [courses, setCourses] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("all");

  // Auto-registration modal state.
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [termType, setTermType] = useState("Fall");
  const [termYear, setTermYear] = useState(YEAR_OPTIONS[0]);
  const [targetDatetime, setTargetDatetime] = useState("");
  const [retryCount, setRetryCount] = useState(5);
  const [retryIntervalSeconds, setRetryIntervalSeconds] = useState(30);
  const [registerError, setRegisterError] = useState("");
  const [registerSent, setRegisterSent] = useState(false);
  // "schedule" = pull CRNs from selected courses; "manual" = student types them.
  const [crnMode, setCrnMode] = useState("schedule");
  const [manualCrns, setManualCrns] = useState(() => Array(MAX_WORKSHEET_CRNS).fill(""));

  // CRNs come straight from the student's selected courses (deduped, in order).
  const selectedCrns = useMemo(() => {
    const seen = new Set();
    const result = [];
    for (const course of selectedCourses) {
      const crn = String(course?.crn ?? "").trim();
      if (crn && !seen.has(crn)) {
        seen.add(crn);
        result.push(crn);
      }
    }
    return result;
  }, [selectedCourses]);

  const cappedCrns = selectedCrns.slice(0, MAX_WORKSHEET_CRNS);
  const hasCrnOverflow = selectedCrns.length > MAX_WORKSHEET_CRNS;
  const termCode = `${termYear}${TERM_SUFFIX[termType]}`;

  // Manually typed CRNs: keep only valid 1-5 digit entries, deduped.
  const manualCrnList = useMemo(() => {
    const seen = new Set();
    const result = [];
    for (const value of manualCrns) {
      const crn = String(value || "").trim();
      if (/^\d{1,5}$/.test(crn) && !seen.has(crn)) {
        seen.add(crn);
        result.push(crn);
      }
    }
    return result;
  }, [manualCrns]);

  // Whichever source is active feeds both the download and the extension handoff.
  const activeCrns = crnMode === "manual" ? manualCrnList : cappedCrns;
  const emptyCrnMessage =
    crnMode === "manual"
      ? "Enter at least one CRN."
      : "No CRNs found in your selected courses. Add courses to your schedule first.";

  function updateManualCrn(index, value) {
    const digitsOnly = value.replace(/\D/g, "").slice(0, 5);
    setManualCrns((current) => {
      const next = [...current];
      next[index] = digitsOnly;
      return next;
    });
  }

  function handleDownloadConfig() {
    if (activeCrns.length === 0) {
      setRegisterError(emptyCrnMessage);
      return;
    }
    if (!targetDatetime) {
      setRegisterError("Pick the target date and time.");
      return;
    }
    const attempts = Number(retryCount);
    const interval = Number(retryIntervalSeconds);
    if (!Number.isInteger(attempts) || attempts < 1) {
      setRegisterError("Retry count must be a whole number of at least 1.");
      return;
    }
    if (!Number.isFinite(interval) || interval < 1) {
      setRegisterError("Retry interval must be at least 1 second.");
      return;
    }

    setRegisterError("");
    const config = {
      startUrl: BANNER_MENU_URL,
      termCode,
      crns: activeCrns,
      targetDatetime,
      retryCount: attempts,
      retryIntervalSeconds: interval
    };

    const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "register.config.json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setShowRegisterModal(false);
  }

  // Hand the selected CRNs to the browser extension (picked up by app-bridge.js).
  // The extension's "From my schedule" tab then prefills them.
  function handleSendToExtension() {
    if (activeCrns.length === 0) {
      setRegisterError(emptyCrnMessage);
      return;
    }
    setRegisterError("");
    window.postMessage({ type: "LAU_AUTOREG_SCHEDULE", crns: activeCrns, termCode }, "*");
    setRegisterSent(true);
    window.setTimeout(() => setRegisterSent(false), 4000);
  }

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
        <button
          type="button"
          className="auto-register-btn"
          onClick={() => {
            setRegisterError("");
            setShowRegisterModal(true);
          }}
        >
          <CalendarClock size={16} />
          Auto-Register
        </button>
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

      {showRegisterModal && (
        <div className="register-overlay" role="dialog" aria-modal="true" aria-label="Auto-register setup">
          <div className="register-modal">
            <div className="register-modal-header">
              <h2>Auto-Register</h2>
              <button
                type="button"
                className="register-close"
                onClick={() => setShowRegisterModal(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <p className="register-intro">
              This downloads a <code>register.config.json</code>. Drop it into the{" "}
              <code>register/</code> folder and run <code>node register/register.js</code> shortly
              before the target time. You log in to Banner yourself; no credentials are stored.
            </p>

            <div className="register-mode">
              <button
                type="button"
                className={crnMode === "schedule" ? "register-mode-tab is-active" : "register-mode-tab"}
                onClick={() => {
                  setCrnMode("schedule");
                  setRegisterError("");
                }}
              >
                From my schedule
              </button>
              <button
                type="button"
                className={crnMode === "manual" ? "register-mode-tab is-active" : "register-mode-tab"}
                onClick={() => {
                  setCrnMode("manual");
                  setRegisterError("");
                }}
              >
                Enter CRNs manually
              </button>
            </div>

            {crnMode === "manual" ? (
              <div className="register-field">
                <span className="register-label">CRNs (type up to {MAX_WORKSHEET_CRNS})</span>
                <div className="register-crn-grid">
                  {manualCrns.map((value, index) => (
                    <input
                      key={index}
                      type="text"
                      inputMode="numeric"
                      maxLength={5}
                      placeholder={String(index + 1)}
                      value={value}
                      onChange={(event) => updateManualCrn(index, event.target.value)}
                    />
                  ))}
                </div>
              </div>
            ) : (
              <div className="register-field">
                <span className="register-label">CRNs (from your selected courses)</span>
                {cappedCrns.length === 0 ? (
                  <p className="register-warning">
                    <AlertTriangle size={15} />
                    No CRNs in your selected courses yet. Add courses to your schedule first.
                  </p>
                ) : (
                  <div className="register-crns">
                    {cappedCrns.map((crn) => (
                      <span className="register-crn-pill" key={crn}>{crn}</span>
                    ))}
                  </div>
                )}
                {hasCrnOverflow && (
                  <p className="register-warning">
                    <AlertTriangle size={15} />
                    You selected {selectedCrns.length} courses, but the worksheet holds only{" "}
                    {MAX_WORKSHEET_CRNS}. Only the first {MAX_WORKSHEET_CRNS} will be registered.
                  </p>
                )}
              </div>
            )}

            <div className="register-row">
              <label className="register-field">
                <span className="register-label">Term</span>
                <select value={termType} onChange={(event) => setTermType(event.target.value)}>
                  {TERM_OPTIONS.map((option) => (
                    <option value={option} key={option}>{option}</option>
                  ))}
                </select>
              </label>

              <label className="register-field">
                <span className="register-label">Year</span>
                <select value={termYear} onChange={(event) => setTermYear(Number(event.target.value))}>
                  {YEAR_OPTIONS.map((option) => (
                    <option value={option} key={option}>{option}</option>
                  ))}
                </select>
              </label>
            </div>

            <p className="register-derived">
              Banner term code: <strong>{termCode}</strong>
            </p>

            <label className="register-field">
              <span className="register-label">Target date &amp; time</span>
              <input
                type="datetime-local"
                value={targetDatetime}
                onChange={(event) => setTargetDatetime(event.target.value)}
              />
            </label>

            <div className="register-row">
              <label className="register-field">
                <span className="register-label">Retry count</span>
                <input
                  type="number"
                  min="1"
                  value={retryCount}
                  onChange={(event) => setRetryCount(event.target.value)}
                />
              </label>

              <label className="register-field">
                <span className="register-label">Retry interval (seconds)</span>
                <input
                  type="number"
                  min="1"
                  value={retryIntervalSeconds}
                  onChange={(event) => setRetryIntervalSeconds(event.target.value)}
                />
              </label>
            </div>

            {registerError && (
              <p className="register-warning">
                <AlertTriangle size={15} />
                {registerError}
              </p>
            )}

            {registerSent && (
              <p className="register-sent">
                Sent to the extension. Open it and choose “From my schedule”.
              </p>
            )}

            <div className="register-actions">
              <button type="button" className="register-cancel" onClick={() => setShowRegisterModal(false)}>
                Cancel
              </button>
              <button type="button" className="register-secondary" onClick={handleDownloadConfig}>
                <Download size={16} />
                Download config
              </button>
              <button type="button" className="register-submit" onClick={handleSendToExtension}>
                <Send size={16} />
                Send to extension
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
