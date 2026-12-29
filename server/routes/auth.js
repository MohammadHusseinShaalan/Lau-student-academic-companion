import express from "express";
import bcrypt from "bcryptjs";
import { pool } from "../db.js";
import { requireAuth, signAuthToken } from "../middleware/auth.js";

const router = express.Router();
const PASSWORD_SALT_ROUNDS = 12;

// Admin login is only enabled when both variables are set in .env.
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";

router.get("/me", requireAuth, async (request, response) => {
  if (request.user.role === "admin") {
    return response.json({
      success: true,
      user: {
        id: 0,
        email: request.user.email,
        username: "admin",
        role: "admin"
      }
    });
  }

  try {
    const result = await pool.query(
      "SELECT id, email, username FROM users WHERE email = $1",
      [request.user.email]
    );

    if (result.rowCount === 0) {
      return response.status(401).json({ success: false, message: "Account no longer exists." });
    }

    return response.json({
      success: true,
      user: { ...formatUser(result.rows[0]), role: "student" }
    });
  } catch (error) {
    console.error("Session check error:", error.message);
    return response.status(500).json({ success: false, message: "Unable to verify session." });
  }
});

function formatUser(row) {
  return {
    id: row.id,
    email: row.email,
    username: row.username
  };
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

router.post("/register", async (request, response) => {
  const email = normalizeEmail(request.body.email);
  const username = String(request.body.username || "").trim();
  const password = String(request.body.password || "");

  if (!email || !username || !password) {
    return response.status(400).json({
      success: false,
      message: "Email, username, and password are required."
    });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return response.status(400).json({
      success: false,
      message: "A valid email address is required."
    });
  }

  if (password.length < 8) {
    return response.status(400).json({
      success: false,
      message: "Password must be at least 8 characters."
    });
  }

  try {
    const existingUser = await pool.query("SELECT id FROM users WHERE email = $1", [email]);

    if (existingUser.rowCount > 0) {
      return response.status(409).json({
        success: false,
        message: "An account with this email already exists."
      });
    }

    const passwordHash = await bcrypt.hash(password, PASSWORD_SALT_ROUNDS);
    const createdUser = await pool.query(
      `
        INSERT INTO users (email, username, password_hash)
        VALUES ($1, $2, $3)
        RETURNING id, email, username;
      `,
      [email, username, passwordHash]
    );

    return response.status(201).json({
      success: true,
      message: "Account created successfully",
      user: { ...formatUser(createdUser.rows[0]), role: "student" },
      token: signAuthToken({ ...formatUser(createdUser.rows[0]), role: "student" })
    });
  } catch (error) {
    if (error.code === "23505") {
      return response.status(409).json({
        success: false,
        message: "An account with this email already exists."
      });
    }

    console.error("Register error:", error.message);
    return response.status(500).json({
      success: false,
      message: "Unable to create account right now."
    });
  }
});
router.post("/login", async (request, response) => {
  const email = normalizeEmail(request.body.email);
  const password = String(request.body.password || "");

  if (ADMIN_EMAIL && ADMIN_PASSWORD && email === ADMIN_EMAIL && password === ADMIN_PASSWORD) {
    const adminUser = {
      id: 0,
      email: ADMIN_EMAIL,
      username: "admin",
      role: "admin"
    };
    return response.json({
      success: true,
      message: "Admin login successful",
      user: adminUser,
      token: signAuthToken(adminUser)
    });
  }

  if (!email || !password) {
    return response.status(400).json({
      success: false,
      message: "Email and password are required."
    });
  }


  try {
  
    const userResult = await pool.query(
      "SELECT id, email, username, password_hash FROM users WHERE email = $1",
      [email]
    );

    if (userResult.rowCount === 0) {
      return response.status(401).json({
        success: false,
        message: "Email or password is incorrect."
      });
    }

    const user = userResult.rows[0];
    const passwordMatches = await bcrypt.compare(password, user.password_hash);

    if (!passwordMatches) {
      return response.status(401).json({
        success: false,
        message: "Email or password is incorrect."
      });
    }

    return response.json({
      success: true,
      message: "Login successful",
      user: { ...formatUser(user), role: "student" },
      token: signAuthToken({ ...formatUser(user), role: "student" })
    });
  } catch (error) {
    console.error("Login error:", error.message);
    return response.status(500).json({
      success: false,
      message: "Unable to log in right now."
    });
  }
});

export default router;
