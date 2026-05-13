import React, { useState } from "react";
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

export default function Profile() {
  const [activeTab, setActiveTab] = useState("profile");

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
              {/* TODO: Implement profile information display
                - User avatar
                - User name
                - Email
                - Student ID
                - Major/Department
                - Year of study
              */}
              <p className="placeholder">Profile information will be displayed here</p>
            </div>
          )}

          {/* Settings Tab */}
          {activeTab === "settings" && (
            <div className="tab-pane">
              <h2>Settings</h2>
              {/* TODO: Implement settings options
                - Notification preferences
                - Theme preferences
                - Language settings
                - Privacy settings
                - Password change
              */}
              <p className="placeholder">Settings options will be displayed here</p>
            </div>
          )}

          {/* About App Tab */}
          {activeTab === "about" && (
            <div className="tab-pane">
              <h2>About App</h2>
              {/* TODO: Implement about information
                - App version
                - App description
                - Features list
                - Contact information
                - Terms and conditions link
              */}
              <p className="placeholder">App information will be displayed here</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
