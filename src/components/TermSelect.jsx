import React from "react";
import { CalendarRange, ChevronDown } from "lucide-react";
import { useTerm } from "../context/TermContext";
import "./TermSelect.css";

/**
 * Shared term/semester dropdown. Reads and writes the single app-wide term
 * from TermContext, so every place it appears stays in sync.
 *
 * `variant` lets each surface tune spacing/width without restyling:
 *   - "default" (sidebars / panels)
 *   - "block"   (full-width, e.g. selector cards)
 */
export default function TermSelect({ variant = "default", label = "Term" }) {
  const { term, setTerm, terms, loadingTerms, termsError } = useTerm();

  const placeholder = loadingTerms
    ? "Loading terms…"
    : termsError
      ? "Terms unavailable"
      : "Select a term";

  return (
<div className={`term-select term-select--${variant}`}>
  {label && <span className="term-select-label">{label}</span>}
  
  <div 
    className={`term-select-control${term ? " is-active" : ""}`}
    style={{ 
      position: 'relative', 
      display: 'flex', 
      alignItems: 'center',  
    }}
  >
    {/* 1. Calendar Icon */}
    <CalendarRange size={16} className="term-select-icon" aria-hidden="true" style={{ pointerEvents: 'none' }} />
    
    {/* 2. Text sits directly next to the icon now */}
    <span style={{ paddingLeft: '8px', marginRight: 'auto' }}>
      {term || placeholder}
    </span>
    
    {/* 3. Invisible Select stretching over the whole container */}
    <select
      className="term-select-input"
      value={term}
      onChange={(event) => setTerm(event.target.value)}
      disabled={loadingTerms || Boolean(termsError)}
      aria-label="Select term"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        opacity: 0,
        cursor: 'pointer',
        zIndex: 2
      }}
    >
      <option value="">{placeholder}</option>
      {terms.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>

    {/* 4. Chevron stays pushed to the far right */}
    <ChevronDown size={15} className="term-select-chevron" aria-hidden="true" style={{ pointerEvents: 'none' }} />
  </div>
</div>
  );
}
