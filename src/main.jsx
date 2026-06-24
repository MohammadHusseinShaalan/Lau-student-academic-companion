import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import { TermProvider } from "./context/TermContext";
import "./App.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <TermProvider>
      <App />
    </TermProvider>
  </React.StrictMode>
);
