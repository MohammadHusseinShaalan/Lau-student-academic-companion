# Navigation Bar Setup - Team Task Division

## Overview

A new navigation system has been implemented with separate components for each section. The navigation bar appears at the top of the dashboard with three main sections.

## File Structure

```
src/
├── components/
│   ├── NavBar.jsx          # Main navigation bar component
│   └── NavBar.css          # Navigation styling
├── pages/
│   ├── Classes.jsx         # Classes page (skeleton)
│   ├── Classes.css         # Classes styling
│   ├── Courses.jsx         # Courses page (skeleton)
│   ├── Courses.css         # Courses styling
│   ├── Profile.jsx         # Profile page (skeleton)
│   └── Profile.css         # Profile styling
└── App.jsx                 # Updated to include navigation
```

## Navigation Elements

### 1. **Classes Page** (`src/pages/Classes.jsx`)

- **Purpose**: Check available classes and empty slots
- **Features to Implement**:
  - Fetch classes from API
  - Display available classes with details
  - Show empty slots/available spots
  - Filter/search functionality
  - Class status indicators
- **Status**: Skeleton only - ready for team implementation

### 2. **Courses Page** (`src/pages/Courses.jsx`)

- **Purpose**: Browse and discover courses with descriptions
- **Features to Implement**:
  - Fetch courses from API endpoint `/search-courses`
  - Display courses with detailed descriptions
  - Search/filter courses by name and description
  - Show course details (credits, prerequisites, etc.)
  - Course cards with hover effects
- **Status**: Skeleton only - ready for team implementation

### 3. **Profile Page** (`src/pages/Profile.jsx`)

- **Purpose**: User profile and app information
- **Tabs to Implement**:
  - **My Profile**: User information (name, email, student ID, major, year of study)
  - **Settings**: Preferences, notifications, theme, language, privacy, password change
  - **About App**: Version info, features, contact, terms and conditions
- **Status**: Skeleton with tab structure - ready for team implementation

## Navigation Bar Component

### NavBar.jsx Features

- Sticky positioning at top of dashboard
- Three navigation buttons: Classes, Courses, Profile
- Profile dropdown menu with:
  - My Profile
  - Settings
  - About App
  - Logout button
- Active state highlighting for current page
- Responsive design (hides text labels on mobile)

### Styling

- Uses existing color scheme (indigo #4f46e5)
- Consistent with app design (lucide-react icons)
- Smooth transitions and hover effects
- Professional shadow and border styling

## Integration Points

### App.jsx Changes

1. **New imports**: NavBar, Classes, Courses, Profile components
2. **New state**: `dashboardView` tracks current page ("dashboard", "classes", "courses", "profile")
3. **Updated Dashboard**:
   - Accepts `dashboardView` and `onSetDashboardView` props
   - Conditionally renders pages based on `dashboardView`
   - NavBar handles all navigation between pages

## How It Works

1. User clicks a nav item (Classes, Courses, or profile dropdown item)
2. NavBar's `onNavigate` callback updates `dashboardView` state
3. Dashboard component conditionally renders the selected page
4. Page refreshes with appropriate content and styling

## API Endpoints to Connect

- **Classes**: `GET /api/classes` (needs implementation)
- **Courses**: `POST /search-courses` (already exists)
- **Profile**: `GET /api/users/me`, `PUT /api/users/me` (needs implementation)

## TODO Tasks for Team

### Frontend Tasks

- [ ] Implement Classes page features
- [ ] Implement Courses page features
- [ ] Implement Profile page with all three tabs
- [ ] Add API endpoint connections
- [ ] Test navigation between all pages
- [ ] Test responsive design on mobile

### Backend Tasks (if needed)

- [ ] Create/update `/api/classes` endpoint
- [ ] Create `/api/users/me` endpoint for profile data
- [ ] Add settings update functionality
- [ ] Implement logout handler in profile dropdown

## Styling Notes

- All CSS is modular and scoped to component classes
- Color scheme already defined in App.css
- Uses lucide-react icons (already included)
- Responsive breakpoint at 768px
- Follow existing naming conventions (kebab-case for CSS, camelCase for JS)

## Testing Checklist

- [ ] Navigation bar appears on all dashboard pages
- [ ] Clicking each nav item changes the page
- [ ] Profile dropdown opens/closes correctly
- [ ] Active state highlights current page
- [ ] All links and buttons are functional
- [ ] Mobile view hides text labels appropriately
- [ ] Pages load without console errors

## Notes for Developers

1. Each page component has `TODO` comments marking where to implement features
2. All styling includes placeholder comments showing example structures
3. Components use React hooks (useState, useEffect, useMemo)
4. Follow the existing code patterns in App.jsx
5. Import lucide-react icons as needed
6. API responses should follow the normalization patterns in App.jsx

---

**Last Updated**: May 12, 2026
**Status**: Ready for team development
