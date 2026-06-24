import React, { useState, useEffect } from "react";
import { Search, Building2, CalendarDays } from "lucide-react";
import TermSelect from "../components/TermSelect";
import { useTerm } from "../context/TermContext";
import "./FreeRooms.css";

const API_BASE_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");

function formatTime(date) {
  const h = date.getHours();
  const m = date.getMinutes();
  const suffix = h >= 12 ? "PM" : "AM";
  const displayH = h % 12 || 12;
  return `${displayH}:${String(m).padStart(2, "0")} ${suffix}`;
}

export default function FreeRooms() {
  const { term } = useTerm();
  const [campus, setCampus] = useState("");
  const [rooms, setRooms] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [lastFetched, setLastFetched] = useState(null);

  async function fetchFreeRooms(selectedCampus) {
    if (!term) {
      setRooms(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ semester: term });
      if (selectedCampus) params.set("campus", selectedCampus);
      const res = await fetch(`${API_BASE_URL}/api/free-rooms/now?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load free rooms");
      const data = await res.json();
      setRooms(data.rooms || {});
      setLastFetched(new Date());
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchFreeRooms(campus);
  }, [campus, term]);

  const buildings = rooms ? Object.keys(rooms) : [];
  const totalRooms = rooms ? Object.values(rooms).reduce((s, r) => s + r.length, 0) : 0;
  const now = new Date();
  const twoHoursLater = new Date(now.getTime() + 120 * 60 * 1000);

  return (
    <div className="fr-page">
      <div className="fr-header">
        <div className="fr-title-row">
          <Search size={22} className="fr-icon" />
          <h1>Free Rooms Right Now</h1>
        </div>
        <p className="fr-subtitle">
          Rooms with no class from <strong>{formatTime(now)}</strong> to <strong>{formatTime(twoHoursLater)}</strong>
          {lastFetched && <span className="fr-updated"> · updated {formatTime(lastFetched)}</span>}
        </p>
      </div>

      <div className="fr-controls">
        <div className="fr-term-select">
          <TermSelect variant="block" label="Term" />
        </div>

        <div className="fr-campus-tabs">
          {["", "Beirut", "Jbeil"].map((c) => (
            <button
              key={c || "all"}
              className={`fr-tab${campus === c ? " active" : ""}`}
              onClick={() => setCampus(c)}
              disabled={!term}
            >
              {c || "All Campuses"}
            </button>
          ))}
          <button
            className="fr-refresh"
            onClick={() => fetchFreeRooms(campus)}
            disabled={loading || !term}
          >
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>
      </div>

      {!term && (
        <div className="fr-empty fr-term-gate">
          <CalendarDays size={26} />
          <p>Select a term to find available rooms.</p>
        </div>
      )}

      {term && error && <p className="fr-error">{error}</p>}

      {!loading && rooms && totalRooms === 0 && (
        <div className="fr-empty">No free rooms found for this time.</div>
      )}

      {loading && (
        <div className="fr-empty">Searching for free rooms...</div>
      )}

      {!loading && buildings.length > 0 && (
        <>
          <p className="fr-count">{totalRooms} room{totalRooms !== 1 ? "s" : ""} available across {buildings.length} building{buildings.length !== 1 ? "s" : ""}</p>
          <div className="fr-grid">
            {buildings.map((building) => (
              <div key={building} className="fr-card">
                <div className="fr-card-header">
                  <Building2 size={16} className="fr-building-icon" />
                  <span className="fr-building-name">{building}</span>
                  <span className="fr-room-count">{rooms[building].length} room{rooms[building].length !== 1 ? "s" : ""}</span>
                </div>
                <div className="fr-rooms">
                  {rooms[building].map((room) => (
                    <span key={room} className="fr-room-badge">{room}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
