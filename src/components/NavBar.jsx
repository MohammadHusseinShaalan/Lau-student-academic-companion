import React, { useState, useEffect } from "react";
import { BookOpen, Building2, CalendarDays, User, ChevronDown, LogOut, Settings, Info, Search, GraduationCap } from "lucide-react";
import "./NavBar.css";

/**
 * Modern Stylish NavBar
 * - Items pushed to far left
 * - Profile pushed to far right
 * - Glassmorphism effect
 */
export default function NavBar({ onNavigate, currentPage }) {
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);

  // Close dropdown when clicking outside
  useEffect(() => {
    const closeDropdown = () => setProfileDropdownOpen(false);
    if (profileDropdownOpen) {
      window.addEventListener("click", closeDropdown);
    }
    return () => window.removeEventListener("click", closeDropdown);
  }, [profileDropdownOpen]);

  const handleNavClick = (e, page) => {
    e.stopPropagation(); // Prevent immediate closing from the window listener
    onNavigate(page);
    setProfileDropdownOpen(false);
  };

  const toggleProfileDropdown = (e) => {
    e.stopPropagation();
    setProfileDropdownOpen(!profileDropdownOpen);
  };

  return (
    <nav className="navbar">
      <div className="navbar-container">
        
        {/* Left Section: Navigation Links */}
        <div className="navbar-left">
          <button
            className={`nav-link ${currentPage === "dashboard" ? "active" : ""}`}
            onClick={(e) => handleNavClick(e, "dashboard")}
          >
            <CalendarDays size={18} />
            <span>Schedule</span>
          </button>

          <button
            className={`nav-link ${currentPage === "classes" ? "active" : ""}`}
            onClick={(e) => handleNavClick(e, "classes")}
          >
            <Building2 size={18} />
            <span>Classes</span>
          </button>

          <button
            className={`nav-link ${currentPage === "courses" ? "active" : ""}`}
            onClick={(e) => handleNavClick(e, "courses")}
          >
            <BookOpen size={18} />
            <span>Courses</span>
          </button>

          <button
            className={`nav-link ${currentPage === "freerooms" ? "active" : ""}`}
            onClick={(e) => handleNavClick(e, "freerooms")}
          >
            <Search size={18} />
            <span>Free Rooms</span>
          </button>

          <button
            className={`nav-link ${currentPage === "gpa" ? "active" : ""}`}
            onClick={(e) => handleNavClick(e, "gpa")}
          >
            <GraduationCap size={18} />
            <span>GPA</span>
          </button>
        </div>

        {/* Right Section: Profile Dropdown */}
        <div className="navbar-right">
          <div className="profile-wrapper">
            <button
              className={`profile-trigger ${profileDropdownOpen ? "active" : ""}`}
              onClick={toggleProfileDropdown}
            >
              <div className="avatar-circle">
                <User size={18} />
              </div>
              <span>Profile</span>
              <ChevronDown size={14} className={`chevron ${profileDropdownOpen ? "rotate" : ""}`} />
            </button>

            {profileDropdownOpen && (
              <div className="modern-dropdown">
                <div className="dropdown-header">
                  <p className="user-name">Student Account</p>
                  <p className="user-email">student@university.edu</p>
                </div>
                
                <div className="dropdown-divider" />
                
                <button className="dropdown-item" onClick={(e) => handleNavClick(e, "profile")}>
                  <User size={16} /> My Profile
                </button>
                <button className="dropdown-item">
                  <Settings size={16} /> Settings
                </button>
                <button className="dropdown-item">
                  <Info size={16} /> About App
                </button>
                
                <div className="dropdown-divider" />
                
                <button className="dropdown-item logout">
                  <LogOut size={16} /> Logout
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}