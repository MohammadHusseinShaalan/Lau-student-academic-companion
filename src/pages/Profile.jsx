import React, { useState } from "react";
import {
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock3,
  LogOut,
  Mail,
  MapPin,
  User
} from "lucide-react";
import "./Profile.css";

function safeText(value, fallback = "Not provided") {
  if (value === null || value === undefined || String(value).trim() === "") {
    return fallback;
  }
  return String(value).trim();
}

function getDisplayName(currentUser) {
  return safeText(currentUser?.username || currentUser?.name, "Student");
}

function getInitials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "S";
}

function getScheduleCredits(courses) {
  return courses.reduce((total, course) => {
    const credits = Number(course.credits);
    return total + (Number.isFinite(credits) ? credits : 0);
  }, 0);
}

function formatCourseTime(course) {
  if (course.time && course.time !== "N/A") return course.time;
  if (course.start_time && course.end_time) return `${course.start_time} - ${course.end_time}`;
  return "Time not listed";
}

export default function Profile({ currentUser = null, selectedCourses = [], onLogout }) {
  const [activeTab, setActiveTab] = useState("profile");
  const displayName = getDisplayName(currentUser);
  const email = safeText(currentUser?.email);
  const scheduleCredits = getScheduleCredits(selectedCourses);

  return (
    <div className="profile-page">
      <div className="profile-header">
        <h1>Profile</h1>
        <p>View your account details and schedule summary.</p>
      </div>

      <div className="profile-container">
        <div className="profile-tabs" role="tablist" aria-label="Profile sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "profile"}
            className={`tab-btn ${activeTab === "profile" ? "active" : ""}`}
            onClick={() => setActiveTab("profile")}
          >
            My Profile
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "how-to-use"}
            className={`tab-btn ${activeTab === "how-to-use" ? "active" : ""}`}
            onClick={() => setActiveTab("how-to-use")}
          >
            How to Use
          </button>
        </div>

        <div className="profile-content">
          {activeTab === "profile" ? (
            <div className="tab-pane">
              <h2>My Profile</h2>
              <section className="profile-overview">
                <div className="profile-avatar" aria-hidden="true">{getInitials(displayName)}</div>
                <div className="profile-identity">
                  <p className="profile-label">Account</p>
                  <h3>{displayName}</h3>
                  <span><Mail size={15} /> {email}</span>
                </div>
              </section>

              <section className="profile-stat-grid">
                <article>
                  <CalendarDays size={20} />
                  <div>
                    <span>Selected Sections</span>
                    <strong>{selectedCourses.length}</strong>
                  </div>
                </article>
                <article>
                  <BookOpen size={20} />
                  <div>
                    <span>Total Credits</span>
                    <strong>{scheduleCredits}</strong>
                  </div>
                </article>
              </section>

              <section className="profile-section">
                <div className="profile-section-heading">
                  <div>
                    <p className="profile-label">Schedule</p>
                    <h3>Selected Sections</h3>
                  </div>
                  <span className="profile-count-pill">{selectedCourses.length} sections</span>
                </div>

                {selectedCourses.length === 0 ? (
                  <p className="profile-empty-state">
                    Your schedule is empty. Add sections from the Schedule page to see them here.
                  </p>
                ) : (
                  <div className="profile-course-list">
                    {selectedCourses.slice(0, 6).map((course) => (
                      <article className="profile-course-row" key={course.id}>
                        <div>
                          <strong>{safeText(course.course_code)}</strong>
                          <span>{safeText(course.course_name)}</span>
                        </div>
                        <small><Clock3 size={13} /> {formatCourseTime(course)}</small>
                        <small><MapPin size={13} /> {safeText(course.room)}</small>
                      </article>
                    ))}
                    {selectedCourses.length > 6 && (
                      <p className="profile-empty-state">
                        And {selectedCourses.length - 6} more selected sections.
                      </p>
                    )}
                  </div>
                )}
              </section>

              <button className="profile-logout-button" type="button" onClick={onLogout}>
                <LogOut size={17} />
                Sign Out
              </button>
            </div>
          ) : (
            <div className="tab-pane">
              <h2>How to Use</h2>
              <p className="profile-help-intro">
                Use the scheduler to plan a term, review class times, and check your selections before registering through official university systems.
              </p>
              <div className="about-feature-grid profile-how-to">
                <article>
                  <CalendarDays size={19} />
                  <div>
                    <h4>Build a schedule</h4>
                    <p>Choose a term, add sections from All Sections, review the weekly timetable and conflicts, then save your schedule.</p>
                  </div>
                </article>
                <article>
                  <BookOpen size={19} />
                  <div>
                    <h4>Get planning help</h4>
                    <p>Open the AI assistant to ask about courses, instructors, offered sections, or your selected schedule.</p>
                  </div>
                </article>
                <article>
                  <CheckCircle2 size={19} />
                  <div>
                    <h4>Check classroom times</h4>
                    <p>In Classes, choose a campus, building, and room, then select a weekday to see when classes are scheduled and when the room is open.</p>
                  </div>
                </article>
              </div>
              <p className="profile-help-note">
                Confirm course availability, prerequisites, and registration requirements through official university resources before registering.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
