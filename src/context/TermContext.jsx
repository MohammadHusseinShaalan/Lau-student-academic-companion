import React, { createContext, useContext, useEffect, useState } from "react";

const API_BASE_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");

const TermContext = createContext(null);

/**
 * Holds the single term/semester selection shared across the whole app
 * (Schedule, class picker, Free Rooms, Classes). The list of available terms
 * is the set of distinct `course_sections.semester` values from the database.
 */
export function TermProvider({ children }) {
  const [term, setTerm] = useState("");
  const [terms, setTerms] = useState([]);
  const [loadingTerms, setLoadingTerms] = useState(true);
  const [termsError, setTermsError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadTerms() {
      setLoadingTerms(true);
      setTermsError("");

      try {
        const response = await fetch(`${API_BASE_URL}/api/courses/terms`);
        const data = await response.json().catch(() => ({}));

        if (!response.ok || data.success === false) {
          throw new Error(data.message || "Unable to load terms.");
        }

        if (!cancelled) {
          setTerms(Array.isArray(data.terms) ? data.terms : []);
        }
      } catch (error) {
        if (!cancelled) {
          setTermsError(error.message || "Unable to load terms.");
        }
      } finally {
        if (!cancelled) {
          setLoadingTerms(false);
        }
      }
    }

    loadTerms();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <TermContext.Provider value={{ term, setTerm, terms, loadingTerms, termsError }}>
      {children}
    </TermContext.Provider>
  );
}

export function useTerm() {
  const context = useContext(TermContext);

  if (!context) {
    throw new Error("useTerm must be used within a TermProvider.");
  }

  return context;
}
