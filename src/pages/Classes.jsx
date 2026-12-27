import React, { useState, useEffect, useRef } from "react";
import { ChevronDown, ChevronLeft, CalendarDays } from "lucide-react";
import TermSelect from "../components/TermSelect";
import { useTerm } from "../context/TermContext";
import "./Classes.css";

const API_BASE_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const DAY_SHORT = { Monday: "MONDAY", Tuesday: "TUESDAY", Wednesday: "WEDNESDAY", Thursday: "THURSDAY", Friday: "FRIDAY" };

const HOUR_START = 8;
const HOUR_END = 21;
const HOUR_HEIGHT = 64;
const TOTAL_HEIGHT = (HOUR_END - HOUR_START) * HOUR_HEIGHT;

const COLOR_MAP = {
  indigo:  { accent: "#4f46e5", soft: "#eef2ff", text: "#312e81" },
  sky:     { accent: "#0284c7", soft: "#e0f2fe", text: "#075985" },
  emerald: { accent: "#059669", soft: "#d1fae5", text: "#065f46" },
  amber:   { accent: "#d97706", soft: "#fef3c7", text: "#92400e" },
  rose:    { accent: "#e11d48", soft: "#ffe4e6", text: "#9f1239" },
  violet:  { accent: "#7c3aed", soft: "#ede9fe", text: "#5b21b6" },
  teal:    { accent: "#0f766e", soft: "#ccfbf1", text: "#115e59" },
  slate:   { accent: "#475569", soft: "#f1f5f9", text: "#334155" },
};

function timeValueToMinutes(t) {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

function formatMinsAsTime(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const suffix = h >= 12 ? "PM" : "AM";
  const displayH = h % 12 || 12;
  return `${displayH}:${String(m).padStart(2, "0")} ${suffix}`;
}

function getRoomAvailability(roomSections) {
  const now = new Date();
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const todayName = dayNames[now.getDay()];
  const currentMin = now.getHours() * 60 + now.getMinutes();

  const todaySections = roomSections
    .filter((s) => Array.isArray(s.day_names) && s.day_names.includes(todayName))
    .map((s) => ({ startMin: timeValueToMinutes(s.start_time_value), endMin: timeValueToMinutes(s.end_time_value) }))
    .filter((s) => s.startMin !== null && s.endMin !== null)
    .sort((a, b) => a.startMin - b.startMin);

  if (todaySections.length === 0) return { text: "Free all day", type: "free" };

  for (const s of todaySections) {
    if (currentMin >= s.startMin && currentMin < s.endMin) {
      return { text: `Occupied — free at ${formatMinsAsTime(s.endMin)}`, type: "occupied" };
    }
  }

  const next = todaySections.find((s) => s.startMin > currentMin);
  if (next) {
    const mins = next.startMin - currentMin;
    return { text: `Free until ${formatMinsAsTime(next.startMin)} (${mins} mins)`, type: "soon" };
  }

  return { text: "Free for the rest of the day", type: "free" };
}

export default function Classes() {
  const { term } = useTerm();
  const [view, setView] = useState("select");
  const [selectedDay, setSelectedDay] = useState(() => {
    const today = new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(new Date());
    return DAYS.includes(today) ? today : "Monday";
  });
  const [selectedCampus, setSelectedCampus] = useState("");
  const [buildings, setBuildings] = useState([]);
  const [selectedBuilding, setSelectedBuilding] = useState("");
  const [buildingSections, setBuildingSections] = useState([]);
  const [selectedRoom, setSelectedRoom] = useState("");
  const [roomOpen, setRoomOpen] = useState(false);
  const [loadingBuildings, setLoadingBuildings] = useState(false);
  const [loadingSections, setLoadingSections] = useState(false);
  const [error, setError] = useState(null);
  const roomDropdownRef = useRef(null);

  const rooms = [...new Set(buildingSections.map((s) => s.room_number).filter(Boolean))].sort();

  const sectionsByRoom = {};
  buildingSections.forEach((s) => {
    if (!sectionsByRoom[s.room_number]) sectionsByRoom[s.room_number] = [];
    sectionsByRoom[s.room_number].push(s);
  });

  const roomAvailability = {};
  rooms.forEach((r) => { roomAvailability[r] = getRoomAvailability(sectionsByRoom[r] || []); });

  const timetableSections = sectionsByRoom[selectedRoom] || [];
  const scheduleByDay = {};
  DAYS.forEach((d) => { scheduleByDay[d] = []; });
  timetableSections.forEach((s) => {
    (s.day_names || []).forEach((d) => { if (scheduleByDay[d]) scheduleByDay[d].push(s); });
  });

  useEffect(() => {
    setSelectedBuilding("");
    setSelectedRoom("");
    setBuildingSections([]);
    if (!term) {
      setBuildings([]);
      return;
    }
    fetchBuildings(selectedCampus);
  }, [selectedCampus, term]);

  useEffect(() => {
    if (!selectedBuilding) return;
    setSelectedRoom("");
    setBuildingSections([]);
    fetchBuildingSections(selectedBuilding);
  }, [selectedBuilding]);

  useEffect(() => {
    function handleOutsideClick(e) {
      if (roomDropdownRef.current && !roomDropdownRef.current.contains(e.target)) {
        setRoomOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  async function fetchBuildings(campus = "") {
    setLoadingBuildings(true);
    setError(null);
    try {
      const params = new URLSearchParams({ semester: term });
      if (campus) params.set("campus", campus);
      const res = await fetch(`${API_BASE_URL}/api/classrooms/buildings?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load buildings");
      const data = await res.json();
      setBuildings(data.buildings || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingBuildings(false);
    }
  }

  async function fetchBuildingSections(building) {
    setLoadingSections(true);
    setError(null);
    try {
      const params = new URLSearchParams({ building, semester: term });
      const res = await fetch(`${API_BASE_URL}/api/classrooms/sections?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load sections");
      const data = await res.json();
      setBuildingSections(data.sections || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingSections(false);
    }
  }

  const hours = [];
  for (let h = HOUR_START; h <= HOUR_END; h++) hours.push(h);

  if (view === "timetable") {
    return (
      <div className="classes-page">
        <div className="timetable-header">
          <button className="back-btn" onClick={() => setView("select")}>
            <ChevronLeft size={16} /> Back
          </button>
          <div>
            <h1>{selectedBuilding} — Room {selectedRoom}</h1>
            <p>Choose a day to view class times. Empty times are available.</p>
          </div>
        </div>

        <div className="day-picker" role="group" aria-label="Choose a day">
          {DAYS.map((day) => (
            <button
              key={day}
              type="button"
              className={`day-picker-button${selectedDay === day ? " active" : ""}`}
              aria-pressed={selectedDay === day}
              onClick={() => setSelectedDay(day)}
            >
              {day}
            </button>
          ))}
        </div>

        <div className="timetable-scroll">
          <div className="timetable">
            <div className="time-col">
              <div className="col-header" />
              <div className="col-body" style={{ height: TOTAL_HEIGHT }}>
                {hours.map((h) => (
                  <div key={h} className="hour-label" style={{ top: (h - HOUR_START) * HOUR_HEIGHT }}>
                    {h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`}
                  </div>
                ))}
              </div>
            </div>

            {[selectedDay].map((day) => (
              <div key={day} className="day-col">
                <div className="col-header">{DAY_SHORT[day]}</div>
                <div className="col-body" style={{ height: TOTAL_HEIGHT }}>
                  {hours.map((h) => (
                    <div key={h} className="hour-line" style={{ top: (h - HOUR_START) * HOUR_HEIGHT }} />
                  ))}
                  {scheduleByDay[day].map((section) => {
                    const startMin = timeValueToMinutes(section.start_time_value);
                    const endMin = timeValueToMinutes(section.end_time_value);
                    if (startMin === null || endMin === null) return null;
                    const top = (startMin - HOUR_START * 60) * (HOUR_HEIGHT / 60);
                    const height = Math.max((endMin - startMin) * (HOUR_HEIGHT / 60), 24);
                    const colors = COLOR_MAP[section.color] || COLOR_MAP.slate;
                    return (
                      <div
                        key={section.crn}
                        className="course-block"
                        style={{ top, height, background: colors.soft, borderColor: colors.accent, color: colors.text }}
                        title={`${section.course_name}\n${section.instructor}\n${section.time}`}
                      >
                        <span className="block-code">{section.course_code}</span>
                        <span className="block-time">{section.time}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {scheduleByDay[selectedDay].length === 0 && (
          <p className="empty-note">No classes scheduled on {selectedDay} — this room is available all day.</p>
        )}
      </div>
    );
  }

  return (
    <div className="classes-page selector-bg">
      <div className="selector-card">
        <h2>Select Classroom</h2>

        {error && <p className="selector-error">{error}</p>}

        <div className="field-group">
          <label className="field-label">Term</label>
          <TermSelect variant="block" label="" />
        </div>

        <div className="campus-tabs">
          {["", "Beirut", "Jbeil"].map((c) => (
            <button
              key={c || "all"}
              className={`campus-tab${selectedCampus === c ? " active" : ""}`}
              onClick={() => setSelectedCampus(c)}
              disabled={!term}
            >
              {c || "All Campuses"}
            </button>
          ))}
        </div>

        {!term && (
          <div className="selector-hint">
            <CalendarDays size={18} />
            <span>Select a term to choose a classroom.</span>
          </div>
        )}

        <div className="field-group">
          <label className="field-label">Building</label>
          <select
            className="field-select"
            value={selectedBuilding}
            onChange={(e) => setSelectedBuilding(e.target.value)}
            disabled={loadingBuildings || !term}
          >
            <option value="">{!term ? "Select a term first" : loadingBuildings ? "Loading..." : "Select Building"}</option>
            {buildings.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </div>

        <div className="field-group" ref={roomDropdownRef}>
          <label className="field-label">Room</label>
          <div className={`custom-select${!selectedBuilding ? " cs-disabled" : ""}`}>
            <button
              className="cs-btn"
              onClick={() => selectedBuilding && !loadingSections && setRoomOpen((o) => !o)}
              disabled={!selectedBuilding || loadingSections}
            >
              <span>{loadingSections ? "Loading..." : selectedRoom || "Select Room"}</span>
              <ChevronDown size={16} className={`cs-chevron${roomOpen ? " open" : ""}`} />
            </button>

            {roomOpen && rooms.length > 0 && (
              <ul className="cs-list">
                {rooms.map((room) => {
                  const avail = roomAvailability[room];
                  return (
                    <li
                      key={room}
                      className={`cs-option${selectedRoom === room ? " cs-active" : ""}`}
                      onClick={() => { setSelectedRoom(room); setRoomOpen(false); }}
                    >
                      <span className="cs-room-num">{room}</span>
                      {avail && (
                        <span className={`cs-avail avail-${avail.type}`}>{avail.text}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <button
          className="select-btn"
          onClick={() => setView("timetable")}
          disabled={!selectedBuilding || !selectedRoom}
        >
          Select
        </button>
      </div>
    </div>
  );
}
