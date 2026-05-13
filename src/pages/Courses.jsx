import React, { useState, useEffect } from "react";
import "./Courses.css";

/**
 * Courses Page
 * 
 * TODO: Implement the following functionality:
 * - Fetch courses from the API
 * - Display courses with descriptions
 * - Search/filter courses
 * - Show course details (credits, prerequisites, etc.)
 * - Course preview/modal
 */

export default function Courses() {
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    // TODO: Implement API call to fetch courses
    // Example:
    // fetchCourses();
  }, [searchQuery]);

  // TODO: Implement fetchCourses function
  // const fetchCourses = async () => {
  //   setLoading(true);
  //   try {
  //     const response = await fetch(`API_URL/courses?search=${searchQuery}`);
  //     const data = await response.json();
  //     setCourses(data);
  //   } catch (err) {
  //     setError(err.message);
  //   } finally {
  //     setLoading(false);
  //   }
  // };

  return (
    <div className="courses-page">
      <div className="courses-header">
        <h1>Courses</h1>
        <p>Browse and discover courses with detailed descriptions</p>
      </div>

      <div className="courses-container">
        {/* TODO: Add search bar here */}
        <div className="courses-search">
          <input
            type="text"
            placeholder="Search courses..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="search-input"
          />
        </div>

        {/* TODO: Add courses list/grid here */}
        <div className="courses-list">
          {loading && <p className="status">Loading courses...</p>}
          {error && <p className="status error">{error}</p>}
          {!loading && courses.length === 0 && (
            <p className="status">No courses found</p>
          )}
          {/* Map through courses and render course cards */}
        </div>
      </div>
    </div>
  );
}
