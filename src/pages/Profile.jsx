import React, { useState } from "react";
import {
  Bot,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Database,
  DoorOpen,
  GraduationCap,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  Monitor,
  Moon,
  Bell,
  ShieldCheck,
  SlidersHorizontal,
  User
} from "lucide-react";
import "./Profile.css";

/**
 * Profile Page
 * 
 * TODO: Implement the following functionality:
 * - User profile display (name, email, etc.)
 * - Settings section (preferences, notifications, etc.)
 * - About App section
 * - Profile edit functionality
 */

function safeText(value, fallback = "N/A") {
  if (value === null || value === undefined || String(value).trim() === "") {
    return fallback;
  }

  return String(value).trim();
}

function getDisplayName(currentUser) {
  return safeText(currentUser?.username || currentUser?.name, "Student");
}

function getInitials(name) {
  const parts = safeText(name, "S").split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "S";
}

function getScheduleCredits(courses) {
  return courses.reduce((total, course) => {
    const credits = Number(course.credits);
    return total + (Number.isFinite(credits) ? credits : 0);
  }, 0);
}

function formatCourseTime(course) {
  if (course.time && course.time !== "N/A") {
    return course.time;
  }

  if (course.start_time && course.end_time) {
    return `${course.start_time} - ${course.end_time}`;
  }

  return "Time N/A";
}

export default function Profile({ currentUser = null, selectedCourses = [], onLogout }) {
  const [activeTab, setActiveTab] = useState("profile");
  const displayName = getDisplayName(currentUser);
  const email = safeText(currentUser?.email, "Not signed in");
  const scheduleCredits = getScheduleCredits(selectedCourses);

  return (
    <div className="profile-page">
      <div className="profile-header">
        <h1>Profile</h1>
        <p>Manage your account and preferences</p>
      </div>

      <div className="profile-container">
        {/* Tab Navigation */}
        <div className="profile-tabs">
          <button
            className={`tab-btn ${activeTab === "profile" ? "active" : ""}`}
            onClick={() => setActiveTab("profile")}
          >
            My Profile
          </button>
          <button
            className={`tab-btn ${activeTab === "settings" ? "active" : ""}`}
            onClick={() => setActiveTab("settings")}
          >
            Settings
          </button>
          <button
            className={`tab-btn ${activeTab === "about" ? "active" : ""}`}
            onClick={() => setActiveTab("about")}
          >
            About App
          </button>
        </div>

        {/* Tab Content */}
        <div className="profile-content">
          {/* My Profile Tab */}
          {activeTab === "profile" && (
            <div className="tab-pane">
              <h2>My Profile</h2>
              <section className="profile-overview">
                <div className="profile-avatar" aria-hidden="true">
                  {getInitials(displayName)}
                </div>
                <div className="profile-identity">
                  <p className="profile-label">Authenticated student account</p>
                  <h3>{displayName}</h3>
                  <span><Mail size={15} /> {email}</span>
                </div>
              </section>

              <section className="profile-stat-grid">
                <article>
                  <User size={20} />
                  <div>
                    <span>Account ID</span>
                    <strong>{safeText(currentUser?.id, "N/A")}</strong>
                  </div>
                </article>
                <article>
                  <GraduationCap size={20} />
                  <div>
                    <span>Major</span>
                    <strong>Not captured yet</strong>
                  </div>
                </article>
                <article>
                  <CalendarDays size={20} />
                  <div>
                    <span>Selected Courses</span>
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
                    <p className="profile-label">Current semester</p>
                    <h3>Saved Schedule Summary</h3>
                  </div>
                  <span className="profile-count-pill">{selectedCourses.length} sections</span>
                </div>

                {selectedCourses.length === 0 ? (
                  <p className="profile-empty-state">
                    No schedule sections are selected yet. Add sections from the Schedule page to show them here.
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
                  </div>
                )}
              </section>
            </div>
          )}

          {/* Settings Tab */}
          {activeTab === "settings" && (
            <div className="tab-pane">
              <h2>Settings</h2>
              <section className="settings-layout">
                <div className="settings-main">
                  <section className="settings-card">
                    <div className="settings-card-heading">
                      <User size={19} />
                      <div>
                        <h3>Account</h3>
                        <p>Basic student account information used across the platform.</p>
                      </div>
                    </div>
                    <div className="settings-detail-list">
                      <div>
                        <span>Display name</span>
                        <strong>{displayName}</strong>
                      </div>
                      <div>
                        <span>Email address</span>
                        <strong>{email}</strong>
                      </div>
                      <div>
                        <span>Account ID</span>
                        <strong>{safeText(currentUser?.id, "N/A")}</strong>
                      </div>
                    </div>
                  </section>

                  <section className="settings-card">
                    <div className="settings-card-heading">
                      <ShieldCheck size={19} />
                      <div>
                        <h3>Security</h3>
                        <p>Security controls currently enforced by the backend.</p>
                      </div>
                    </div>
                    <div className="settings-check-list">
                      <div>
                        <CheckCircle2 size={16} />
                        <span>Passwords are stored as bcrypt hashes.</span>
                      </div>
                      <div>
                        <CheckCircle2 size={16} />
                        <span>Login queries use parameterized SQL to reduce injection risk.</span>
                      </div>
                      <div>
                        <KeyRound size={16} />
                        <span>Password changes are planned for the next settings iteration.</span>
                      </div>
                    </div>
                  </section>

                  <section className="settings-card">
                    <div className="settings-card-heading">
                      <Bell size={19} />
                      <div>
                        <h3>Notifications</h3>
                        <p>Planned reminders for schedule, AI planning, and academic tasks.</p>
                      </div>
                    </div>
                    <div className="settings-option-list">
                      <label className="settings-toggle-row">
                        <span>
                          <strong>Schedule conflict alerts</strong>
                          <small>Show warnings when selected sections overlap.</small>
                        </span>
                        <input type="checkbox" checked readOnly />
                      </label>
                      <label className="settings-toggle-row">
                        <span>
                          <strong>Saved schedule reminders</strong>
                          <small>Future reminder support for selected courses and deadlines.</small>
                        </span>
                        <input type="checkbox" readOnly />
                      </label>
                    </div>
                  </section>

                  <section className="settings-card">
                    <div className="settings-card-heading">
                      <SlidersHorizontal size={19} />
                      <div>
                        <h3>Preferences</h3>
                        <p>Workspace preferences for the planning experience.</p>
                      </div>
                    </div>
                    <div className="settings-preference-grid">
                      <div>
                        <Monitor size={17} />
                        <span>Interface</span>
                        <strong>Web dashboard</strong>
                      </div>
                      <div>
                        <Moon size={17} />
                        <span>Theme</span>
                        <strong>Light mode</strong>
                      </div>
                      <div>
                        <CalendarDays size={17} />
                        <span>Schedule view</span>
                        <strong>Weekly timetable</strong>
                      </div>
                    </div>
                  </section>
                </div>

                <aside className="settings-side">
                  <section className="settings-session-card">
                    <p className="profile-label">Current session</p>
                    <h3>{displayName}</h3>
                    <p>{email}</p>
                    <span className="settings-status">Active</span>
                    <button className="profile-logout-button" type="button" onClick={onLogout}>
                      <LogOut size={17} />
                      Sign Out
                    </button>
                  </section>
                  <section className="settings-note-card">
                    <h3>Settings Scope</h3>
                    <p>
                      Profile editing, password change, and notification persistence are planned features.
                      This panel documents current account state and implemented security behavior.
                    </p>
                  </section>
                </aside>
              </section>
            </div>
          )}

          {/* About App Tab */}
          {activeTab === "about" && (
            <div className="tab-pane">
              <h2>About App</h2>
              <section className="about-hero">
                <p className="about-kicker">LAU Academic Student Companion</p>
                <h3>Your semester planning workspace, built around real LAU academic data.</h3>
                <p>
                  LAU Academic Student Companion helps students plan smarter before registration week becomes stressful.
                  It brings course discovery, schedule building, conflict detection, classroom availability, GPA planning,
                  and AI academic guidance into one web app. The platform does not register courses for students; it helps
                  them prepare a clear, informed plan before confirming final decisions through official LAU systems.
                </p>
              </section>

              <section className="about-section">
                <h3>How Students Use It</h3>
                <div className="usage-flow" aria-label="App usage flow">
                  <div className="usage-step">
                    <BookOpen size={20} />
                    <span>Browse Courses</span>
                    <small>Search course descriptions, credits, prerequisites, and campus data.</small>
                  </div>
                  <div className="usage-connector" />
                  <div className="usage-step">
                    <CalendarDays size={20} />
                    <span>Build Schedule</span>
                    <small>Add sections and visualize the weekly timetable.</small>
                  </div>
                  <div className="usage-connector" />
                  <div className="usage-step">
                    <CheckCircle2 size={20} />
                    <span>Check Conflicts</span>
                    <small>Overlapping sections are detected and highlighted.</small>
                  </div>
                  <div className="usage-connector" />
                  <div className="usage-step">
                    <Bot size={20} />
                    <span>Ask AI</span>
                    <small>Get advisory help for load, days, prerequisites, and course choices.</small>
                  </div>
                  <div className="usage-connector" />
                  <div className="usage-step">
                    <DoorOpen size={20} />
                    <span>Find Rooms</span>
                    <small>Look up available classrooms for study or group work.</small>
                  </div>
                </div>
              </section>

              <section className="about-section">
                <h3>Core Features</h3>
                <div className="about-feature-grid">
                  <article>
                    <CalendarDays size={19} />
                    <div>
                      <h4>Course Scheduler</h4>
                      <p>Search sections, add courses to a timetable, and detect time conflicts.</p>
                    </div>
                  </article>
                  <article>
                    <BookOpen size={19} />
                    <div>
                      <h4>Courses Catalog</h4>
                      <p>Browse database-backed course details including descriptions and prerequisites.</p>
                    </div>
                  </article>
                  <article>
                    <Bot size={19} />
                    <div>
                      <h4>AI Academic Assistant</h4>
                      <p>Receive planning guidance grounded in LAU course data and scheduling tools.</p>
                    </div>
                  </article>
                  <article>
                    <DoorOpen size={19} />
                    <div>
                      <h4>Free Rooms Finder</h4>
                      <p>Filter available classrooms by campus, building, day, and time.</p>
                    </div>
                  </article>
                  <article>
                    <GraduationCap size={19} />
                    <div>
                      <h4>GPA Calculator</h4>
                      <p>Estimate GPA by entering courses, credits, and expected grades.</p>
                    </div>
                  </article>
                  <article>
                    <ShieldCheck size={19} />
                    <div>
                      <h4>Secure Accounts</h4>
                      <p>Passwords are stored as bcrypt hashes, and SQL queries use parameters.</p>
                    </div>
                  </article>
                </div>
              </section>

              <section className="about-section about-architecture">
                <h3>How It Works</h3>
                <div className="architecture-strip">
                  <span>React Frontend</span>
                  <span>Node.js API</span>
                  <span><Database size={16} /> PostgreSQL Database</span>
                  <span>FastAPI + LangChain</span>
                  <span>Gemini AI</span>
                </div>
                <p>
                  Standard browsing actions use the React frontend and Node.js API to read course, classroom, schedule,
                  and user data from PostgreSQL. AI planning requests use the FastAPI and LangChain flow, while still
                  grounding responses in real course data.
                </p>
              </section>

              <section className="about-section about-disclaimer">
                <h3>Disclaimer</h3>
                <p>
                  This app is an academic planning assistant. It does not officially register courses, reserve rooms,
                  or replace LAU advisors. Students should confirm final course availability, registration rules,
                  prerequisites, and degree requirements through official LAU systems and academic advisors.
                </p>
              </section>

              <section className="about-section">
                <h3>Development Team</h3>
                <p className="team-list">Ayla Abdulsater, Abbass Aoun, Hussien Hassan, Mohammad Hussien Shaalan</p>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
