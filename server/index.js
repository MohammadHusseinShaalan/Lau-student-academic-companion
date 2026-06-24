import "dotenv/config";
import express from "express";
import cors from "cors";
import authRoutes from "./routes/auth.js";
import coursesRoutes from "./routes/courses.js";
import schedulesRoutes from "./routes/schedules.js";
import classroomsRoutes from "./routes/classrooms.js";
import freeRoomsRoutes from "./routes/freeRooms.js";
import dataExtractionRoutes from "./routes/dataExtraction.js";
import { initializeDatabase } from "./db.js";

const app = express();
const port = Number(process.env.PORT) || 5000;

function getAllowedOrigins() {
  return new Set(
    (process.env.CLIENT_URL || "http://127.0.0.1:5173")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean)
  );
}

function isLocalDevOrigin(origin) {
  if (process.env.NODE_ENV === "production") {
    return false;
  }

  return /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
}

const allowedOrigins = getAllowedOrigins();

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin) || isLocalDevOrigin(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error("Not allowed by CORS"));
    }
  })
);
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_request, response) => {
  response.json({ success: true, message: "Scheduler API is running" });
});

app.use("/api/auth", authRoutes);
app.use("/api/courses", coursesRoutes);
app.use("/api/schedules", schedulesRoutes);
app.use("/api/classrooms", classroomsRoutes);
app.use("/api/free-rooms", freeRoomsRoutes);
app.use("/api/data-extraction", dataExtractionRoutes);

app.use((_request, response) => {
  response.status(404).json({ success: false, message: "Route not found." });
});

app.use((error, _request, response, _next) => {
  console.error("Server error:", error.message);
  response.status(500).json({ success: false, message: "Server error." });
});

async function startServer() { //when this is called
  // Try to set up the database, but don't let a DB failure stop the server
  // from starting. This way endpoints that don't need the DB (like the dummy
  // login in routes/auth.js) keep working even when Postgres is unavailable.
  try {
    await initializeDatabase();
  } catch (error) {
    console.warn(
      `Database initialization failed; starting server anyway (DB-backed routes will error): ${error.message}`
    );
  }

  app.listen(port, () => {
    console.log(`Scheduler API listening on http://localhost:${port}`);
  });
}

startServer().catch((error) => {
  console.error("Failed to start Scheduler API:", error.message);
  process.exit(1);
});

export default app;
