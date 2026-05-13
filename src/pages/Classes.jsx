import React, { useState, useEffect } from "react";
import "./Classes.css";

/**
 * Classes Page
 * 
 * TODO: Implement the following functionality:
 * - Fetch available classes from the API
 * - Display available classes with details
 * - Show empty slots/available spots
 * - Filter/search classes
 * - Class status indicators
 */

export default function Classes() {
  const [classes, setClasses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    // TODO: Implement API call to fetch classes
    // Example:
    // fetchClasses();
  }, []);

  // TODO: Implement fetchClasses function
  // const fetchClasses = async () => {
  //   setLoading(true);
  //   try {
  //     const response = await fetch('API_URL/classes');
  //     const data = await response.json();
  //     setClasses(data);
  //   } catch (err) {
  //     setError(err.message);
  //   } finally {
  //     setLoading(false);
  //   }
  // };

  return (
    <div className="classes-page">
      <div className="classes-header">
        <h1>Available Classes</h1>
        <p>Check available classes and empty slots</p>
      </div>

      <div className="classes-container">
        {/* TODO: Add filter/search section here */}
        <div className="classes-filters">
          {/* Implement filters like: department, semester, availability, etc. */}
        </div>

        {/* TODO: Add classes list/grid here */}
        <div className="classes-list">
          {loading && <p className="status">Loading classes...</p>}
          {error && <p className="status error">{error}</p>}
          {!loading && classes.length === 0 && (
            <p className="status">No classes available</p>
          )}
          {/* Map through classes and render class cards */}
        </div>
      </div>
    </div>
  );
}
