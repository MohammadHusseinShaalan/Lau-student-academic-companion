import React, { useState, useRef, useEffect } from "react";
import { Plus, Trash2, GraduationCap } from "lucide-react";
import "./GPA.css";

const API_BASE_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");

const GRADE_POINTS = {
  "A":  4.0, "A-": 3.7,
  "B+": 3.3, "B":  3.0, "B-": 2.7,
  "C+": 2.3, "C":  2.0, "C-": 1.7,
  "D+": 1.3, "D":  1.0,
  "F":  0.0,
};

const GRADES = Object.keys(GRADE_POINTS);

function calcGPA(courses) {
  const valid = courses.filter((c) => c.credits > 0 && c.grade);
  const totalCredits = valid.reduce((s, c) => s + Number(c.credits), 0);
  if (totalCredits === 0) return null;
  const totalPoints = valid.reduce((s, c) => s + GRADE_POINTS[c.grade] * Number(c.credits), 0);
  return (totalPoints / totalCredits).toFixed(2);
}

function calcCGPA(semesterGPA, semesterCredits, prevGPA, prevCredits) {
  const sc = Number(semesterCredits);
  const pc = Number(prevCredits);
  const sg = Number(semesterGPA);
  const pg = Number(prevGPA);
  if (!sc || !sg) return null;
  if (!pc || !pg) return semesterGPA;
  return ((sg * sc + pg * pc) / (sc + pc)).toFixed(2);
}

function gpaColor(gpa) {
  if (gpa === null) return "#64748b";
  const g = Number(gpa);
  if (g >= 3.5) return "#059669";
  if (g >= 3.0) return "#0284c7";
  if (g >= 2.0) return "#d97706";
  return "#e11d48";
}

let rowIdCounter = 0;
function newRow() {
  return { id: ++rowIdCounter, courseCode: "", title: "", credits: "", grade: "", suggestions: [], searching: false };
}

export default function GPA() {
  const [rows, setRows] = useState([newRow(), newRow(), newRow()]);
  const [prevGPA, setPrevGPA] = useState("");
  const [prevCredits, setPrevCredits] = useState("");
  const [openSuggest, setOpenSuggest] = useState(null);
  const suggestRef = useRef(null);

  const semesterGPA = calcGPA(rows);
  const semesterCredits = rows.filter((r) => r.credits > 0 && r.grade).reduce((s, r) => s + Number(r.credits), 0);
  const cgpa = calcCGPA(semesterGPA, semesterCredits, prevGPA, prevCredits);

  useEffect(() => {
    function handleClick(e) {
      if (suggestRef.current && !suggestRef.current.contains(e.target)) {
        setOpenSuggest(null);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  function updateRow(id, patch) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  async function searchCourse(id, value) {
    updateRow(id, { courseCode: value, suggestions: [], searching: true });
    setOpenSuggest(id);
    if (value.trim().length < 2) {
      updateRow(id, { searching: false, suggestions: [] });
      return;
    }
    try {
      const res = await fetch(`${API_BASE_URL}/api/courses/catalog?search=${encodeURIComponent(value)}&limit=8`);
      const data = await res.json();
      updateRow(id, { suggestions: Array.isArray(data) ? data : [], searching: false });
    } catch {
      updateRow(id, { searching: false });
    }
  }

  function pickSuggestion(id, course) {
    updateRow(id, {
      courseCode: course.course_code,
      title: course.title || "",
      credits: course.credits ?? "",
      suggestions: [],
    });
    setOpenSuggest(null);
  }

  function addRow() {
    setRows((prev) => [...prev, newRow()]);
  }

  function removeRow(id) {
    setRows((prev) => prev.length > 1 ? prev.filter((r) => r.id !== id) : prev);
  }

  return (
    <div className="gpa-page">
      <div className="gpa-header">
        <GraduationCap size={22} className="gpa-icon" />
        <div>
          <h1>GPA Calculator</h1>
          <p>LAU 4.0 scale · credits auto-filled from course catalog</p>
        </div>
      </div>

      <div className="gpa-layout">
        {/* Left: course table */}
        <div className="gpa-main">
          <div className="gpa-card">
            <div className="gpa-table-head">
              <span className="col-course">Course</span>
              <span className="col-credits">Credits</span>
              <span className="col-grade">Grade</span>
              <span className="col-points">Points</span>
              <span className="col-del" />
            </div>

            {rows.map((row) => {
              const points = row.credits && row.grade
                ? (GRADE_POINTS[row.grade] * Number(row.credits)).toFixed(1)
                : "—";
              return (
                <div key={row.id} className="gpa-row">
                  {/* Course search */}
                  <div className="col-course gpa-search-wrap" ref={openSuggest === row.id ? suggestRef : null}>
                    <input
                      className="gpa-input"
                      placeholder="e.g. CSC 214"
                      value={row.courseCode}
                      onChange={(e) => searchCourse(row.id, e.target.value)}
                      onFocus={() => row.suggestions.length > 0 && setOpenSuggest(row.id)}
                    />
                    {row.title && <span className="gpa-course-title">{row.title}</span>}
                    {openSuggest === row.id && (row.suggestions.length > 0 || row.searching) && (
                      <ul className="gpa-suggestions">
                        {row.searching && <li className="gpa-suggest-loading">Searching...</li>}
                        {row.suggestions.map((s) => (
                          <li key={s.course_code} className="gpa-suggest-item" onMouseDown={() => pickSuggestion(row.id, s)}>
                            <span className="suggest-code">{s.course_code}</span>
                            <span className="suggest-title">{s.title}</span>
                            <span className="suggest-credits">{s.credits} cr</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Credits */}
                  <div className="col-credits">
                    <input
                      className="gpa-input gpa-input-sm"
                      type="number"
                      min="0"
                      max="6"
                      placeholder="3"
                      value={row.credits}
                      onChange={(e) => updateRow(row.id, { credits: e.target.value })}
                    />
                  </div>

                  {/* Grade */}
                  <div className="col-grade">
                    <select
                      className="gpa-select"
                      value={row.grade}
                      onChange={(e) => updateRow(row.id, { grade: e.target.value })}
                    >
                      <option value="">—</option>
                      {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                    </select>
                  </div>

                  {/* Quality points */}
                  <div className="col-points gpa-points">{points}</div>

                  {/* Delete */}
                  <div className="col-del">
                    <button className="gpa-del-btn" onClick={() => removeRow(row.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}

            <button className="gpa-add-btn" onClick={addRow}>
              <Plus size={15} /> Add Course
            </button>
          </div>
        </div>

        {/* Right: results + CGPA */}
        <div className="gpa-sidebar">
          <div className="gpa-result-card">
            <p className="gpa-result-label">Semester GPA</p>
            <p className="gpa-result-value" style={{ color: gpaColor(semesterGPA) }}>
              {semesterGPA ?? "—"}
            </p>
            <p className="gpa-result-sub">{semesterCredits} credit{semesterCredits !== 1 ? "s" : ""} this semester</p>
          </div>

          <div className="gpa-card gpa-cgpa-card">
            <h3>Cumulative GPA</h3>
            <p className="gpa-cgpa-hint">Enter your previous results to calculate CGPA</p>

            <label className="gpa-label">Previous GPA</label>
            <input
              className="gpa-input"
              type="number"
              min="0"
              max="4"
              step="0.01"
              placeholder="e.g. 3.20"
              value={prevGPA}
              onChange={(e) => setPrevGPA(e.target.value)}
            />

            <label className="gpa-label" style={{ marginTop: 12 }}>Previous Total Credits</label>
            <input
              className="gpa-input"
              type="number"
              min="0"
              placeholder="e.g. 60"
              value={prevCredits}
              onChange={(e) => setPrevCredits(e.target.value)}
            />

            <div className="gpa-cgpa-result">
              <span>CGPA</span>
              <span className="gpa-cgpa-value" style={{ color: gpaColor(cgpa) }}>
                {cgpa ?? "—"}
              </span>
            </div>
          </div>

          <div className="gpa-scale-card">
            <h3>Grade Scale</h3>
            <div className="gpa-scale-grid">
              {GRADES.map((g) => (
                <div key={g} className="gpa-scale-row">
                  <span className="scale-grade">{g}</span>
                  <span className="scale-points">{GRADE_POINTS[g].toFixed(1)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
