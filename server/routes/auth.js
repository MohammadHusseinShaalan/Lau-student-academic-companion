import express from "express";
import bcrypt from "bcryptjs";
import { randomInt } from "node:crypto";
import { pool } from "../db.js";
import { sendVerificationEmail } from "../services/emailVerificationService.js";

const router = express.Router();
const PASSWORD_SALT_ROUNDS = 12;
const CODE_HASH_SALT_ROUNDS = 10;
const VERIFICATION_CODE_TTL_MINUTES = 10;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_VERIFICATION_ATTEMPTS = 5;

// Admin login is only enabled when both variables are set in .env.
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";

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
  const body = request.body || {};
  const email = normalizeEmail(body.email);
  const username = String(body.username || "").trim();
  const password = String(body.password || "");

  if (!email || !username || !password) {
    return response.status(400).json({
      success: false,
      message: "Email, username, and password are required."
    });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return response.status(400).json({
      success: false,
      message: "Enter a valid email address."
    });
  }
  if (username.length > 80) {
    return response.status(400).json({
      success: false,
      message: "Username must be 80 characters or fewer."
    });
  }
  if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return response.status(400).json({
      success: false,
      message: "Password must be at least 8 characters and no more than 72 bytes."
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

    const code = String(randomInt(100000, 1000000));
    const passwordHash = await bcrypt.hash(password, PASSWORD_SALT_ROUNDS);
    const codeHash = await bcrypt.hash(code, CODE_HASH_SALT_ROUNDS);
    const pendingVerification = await pool.query(
      `
        INSERT INTO pending_email_verifications (
          email, username, password_hash, code_hash, expires_at,
          resend_available_at, attempts_remaining
        )
        VALUES (
          $1, $2, $3, $4,
          NOW() + ($5 * INTERVAL '1 minute'),
          NOW() + ($6 * INTERVAL '1 second'),
          $7
        )
        ON CONFLICT (email) DO UPDATE SET
          username = EXCLUDED.username,
          password_hash = EXCLUDED.password_hash,
          code_hash = EXCLUDED.code_hash,
          expires_at = EXCLUDED.expires_at,
          resend_available_at = EXCLUDED.resend_available_at,
          attempts_remaining = EXCLUDED.attempts_remaining
        WHERE pending_email_verifications.resend_available_at <= NOW()
        RETURNING email;
      `,
      [
        email,
        username,
        passwordHash,
        codeHash,
        VERIFICATION_CODE_TTL_MINUTES,
        RESEND_COOLDOWN_SECONDS,
        MAX_VERIFICATION_ATTEMPTS
      ]
    );

    if (pendingVerification.rowCount === 0) {
      return response.status(429).json({
        success: false,
        message: "A verification request is already pending for this email. No account has been created yet. Use the code already sent, or wait 60 seconds before requesting a replacement."
      });
    }

    try {
      await sendVerificationEmail(email, code);
    } catch (error) {
      console.error("Verification email delivery failed:", error.message);
      await pool.query(
        "DELETE FROM pending_email_verifications WHERE email = $1 AND code_hash = $2",
        [email, codeHash]
      );
      return response.status(503).json({
        success: false,
        message: "Unable to send the verification email. Check the email server settings and try again."
      });
    }

    return response.status(201).json({
      success: true,
      verificationRequired: true,
      message: "A verification code has been sent to your email. Your account is not created until you verify it."
    });
  } catch (error) {
    console.error("Register error:", error.message);
    return response.status(500).json({
      success: false,
      message: "Unable to start registration right now."
    });
  }
});

router.post("/verify-email", async (request, response) => {
  const body = request.body || {};
  const email = normalizeEmail(body.email);
  const code = String(body.code || "").trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !/^\d{6}$/.test(code)) {
    return response.status(400).json({
      success: false,
      message: "Enter the email address and six-digit verification code."
    });
  }

  try {
    const pendingResult = await pool.query(
      `
        UPDATE pending_email_verifications
        SET attempts_remaining = attempts_remaining - 1
        WHERE email = $1
          AND expires_at > NOW()
          AND attempts_remaining > 0
        RETURNING username, password_hash, code_hash;
      `,
      [email]
    );

    if (pendingResult.rowCount === 0) {
      return response.status(400).json({
        success: false,
        message: "The code is invalid, expired, or no longer available. Request a new code."
      });
    }

    const pending = pendingResult.rows[0];
    const codeMatches = await bcrypt.compare(code, pending.code_hash);

    if (!codeMatches) {
      return response.status(400).json({
        success: false,
        message: "That verification code is incorrect."
      });
    }

    const createdUser = await pool.query(
      `
        INSERT INTO users (email, username, password_hash)
        VALUES ($1, $2, $3)
        RETURNING id, email, username;
      `,
      [email, pending.username, pending.password_hash]
    );
    await pool.query("DELETE FROM pending_email_verifications WHERE email = $1", [email]);

    return response.status(201).json({
      success: true,
      message: "Email verified and account created.",
      user: formatUser(createdUser.rows[0])
    });
  } catch (error) {
    if (error.code === "23505") {
      await pool.query("DELETE FROM pending_email_verifications WHERE email = $1", [email]);
      return response.status(409).json({
        success: false,
        message: "An account with this email already exists."
      });
    }

    console.error("Email verification error:", error.message);
    return response.status(500).json({
      success: false,
      message: "Unable to verify the email right now."
    });
  }
});
router.post("/login", async (request, response) => {
  const email = normalizeEmail(request.body.email);
  const password = String(request.body.password || "");

  if (ADMIN_EMAIL && ADMIN_PASSWORD && email === ADMIN_EMAIL && password === ADMIN_PASSWORD) {
    return response.json({
      success: true,
      message: "Admin login successful",
      user: {
        id: 0,
        email: ADMIN_EMAIL,
        username: "admin",
        role: "admin"
      }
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
      const pendingResult = await pool.query(
        "SELECT 1 FROM pending_email_verifications WHERE email = $1 AND expires_at > NOW()",
        [email]
      );
      if (pendingResult.rowCount > 0) {
        return response.status(403).json({
          success: false,
          message: "Email verification is still pending. Enter the code sent to your email; the account has not been created yet."
        });
      }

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
      user: formatUser(user)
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
