import { pool } from "../db.js";
import { normalizeSection } from "./courseService.js";

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function normalizeTerm(term) {
  return String(term || "").trim();
}

function normalizeName(name) {
  return String(name || "").trim();
}

function normalizeCrns(crns) {
  if (!Array.isArray(crns)) {
    return null;
  }

  const normalizedCrns = [];
  const seenCrns = new Set();

  for (const crn of crns) {
    const numericCrn = Number(crn);

    if (!Number.isInteger(numericCrn) || numericCrn <= 0) {
      return null;
    }

    if (!seenCrns.has(numericCrn)) {
      seenCrns.add(numericCrn);
      normalizedCrns.push(numericCrn);
    }
  }

  return normalizedCrns;
}

const SCHEDULE_COLUMNS = `
  generated_schedule_id,
  email,
  term,
  saved_name,
  score,
  total_credits_of_schedule,
  created_at
`;

async function getUserByEmail(email, client = pool) {
  const result = await client.query("SELECT email FROM users WHERE email = $1", [email]);
  return result.rows[0] || null;
}

async function getScheduleRowById(scheduleId, client = pool) {
  const result = await client.query(
    `SELECT ${SCHEDULE_COLUMNS} FROM generated_schedules WHERE generated_schedule_id = $1;`,
    [scheduleId]
  );
  return result.rows[0] || null;
}

async function getSectionsByCrns(crns, client = pool) {
  if (crns.length === 0) {
    return [];
  }

  const result = await client.query(
    `
      SELECT
        cs.crn,
        cs.course_code,
        cs.semester,
        cs.section_number,
        cs.instructor_name,
        cs.days,
        cs.room,
        cs.start_time,
        cs.end_time,
        cs.building,
        cs.campus,
        c.title,
        c.credits,
        c.prerequisite,
        c.description
      FROM course_sections cs
      LEFT JOIN courses c ON c.course_code = cs.course_code
      WHERE cs.crn = ANY($1::int[])
      ORDER BY cs.course_code ASC, cs.section_number ASC, cs.crn ASC;
    `,
    [crns]
  );

  return result.rows;
}

async function getItemsForSchedule(scheduleId, client = pool) {
  const result = await client.query(
    `
      SELECT
        cs.crn,
        cs.course_code,
        cs.semester,
        cs.section_number,
        cs.instructor_name,
        cs.days,
        cs.room,
        cs.start_time,
        cs.end_time,
        cs.building,
        cs.campus,
        c.title,
        c.credits,
        c.prerequisite,
        c.description
      FROM generated_schedule_items gsi
      JOIN course_sections cs ON cs.crn = gsi.crn
      LEFT JOIN courses c ON c.course_code = cs.course_code
      WHERE gsi.generated_schedule_id = $1
      ORDER BY cs.course_code ASC, cs.section_number ASC, cs.crn ASC;
    `,
    [scheduleId]
  );

  return result.rows;
}

function formatScheduleMeta(row) {
  return {
    generated_schedule_id: row.generated_schedule_id,
    email: row.email,
    term: row.term,
    saved_name: row.saved_name,
    score: row.score,
    total_credits: Number(row.total_credits_of_schedule || 0),
    created_at: row.created_at
  };
}

function formatSchedule(row, itemRows) {
  return {
    ...formatScheduleMeta(row),
    items: itemRows.map(normalizeSection)
  };
}

/** All saved schedules for a user in a given term (metadata only, newest first). */
export async function listSchedulesForTerm(email, term) {
  const normalizedEmail = normalizeEmail(email);
  const normalizedTerm = normalizeTerm(term);

  if (!normalizedEmail) {
    return { ok: false, status: 400, message: "Email is required." };
  }

  if (!normalizedTerm) {
    return { ok: false, status: 400, message: "Term is required." };
  }

  const user = await getUserByEmail(normalizedEmail);

  if (!user) {
    return { ok: false, status: 404, message: "User not found." };
  }

  const result = await pool.query(
    `
      SELECT ${SCHEDULE_COLUMNS}
      FROM generated_schedules
      WHERE email = $1 AND term = $2
      ORDER BY created_at DESC NULLS LAST, generated_schedule_id DESC;
    `,
    [normalizedEmail, normalizedTerm]
  );

  return { ok: true, schedules: result.rows.map(formatScheduleMeta) };
}

/** A single schedule (with its course items), verifying it belongs to the user. */
export async function getScheduleById(email, scheduleId) {
  const normalizedEmail = normalizeEmail(email);
  const numericId = Number(scheduleId);

  if (!normalizedEmail) {
    return { ok: false, status: 400, message: "Email is required." };
  }

  if (!Number.isInteger(numericId)) {
    return { ok: false, status: 400, message: "A valid schedule id is required." };
  }

  const row = await getScheduleRowById(numericId);

  if (!row || normalizeEmail(row.email) !== normalizedEmail) {
    return { ok: false, status: 404, message: "Schedule not found." };
  }

  const items = await getItemsForSchedule(numericId);
  return { ok: true, schedule: formatSchedule(row, items) };
}

/**
 * Save a schedule for (email, term, savedName). If a schedule with that name
 * already exists in the term it is overwritten; otherwise a new one is created.
 */
export async function saveScheduleForUser({ email, term, savedName, crns }) {
  const normalizedEmail = normalizeEmail(email);
  const normalizedTerm = normalizeTerm(term);
  const cleanName = normalizeName(savedName);
  const normalizedCrns = normalizeCrns(crns);

  if (!normalizedEmail) {
    return { ok: false, status: 400, message: "Email is required." };
  }

  if (!normalizedTerm) {
    return { ok: false, status: 400, message: "Term is required." };
  }

  if (!cleanName) {
    return { ok: false, status: 400, message: "Schedule name is required." };
  }

  if (!normalizedCrns) {
    return { ok: false, status: 400, message: "CRNs must be an array of valid numbers." };
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const user = await getUserByEmail(normalizedEmail, client);

    if (!user) {
      await client.query("ROLLBACK");
      return { ok: false, status: 404, message: "User not found." };
    }

    const sectionRows = await getSectionsByCrns(normalizedCrns, client);
    const foundCrns = new Set(sectionRows.map((row) => Number(row.crn)));
    const missingCrns = normalizedCrns.filter((crn) => !foundCrns.has(crn));

    if (missingCrns.length > 0) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 400,
        message: `Could not save schedule because these CRNs were not found: ${missingCrns.join(", ")}.`
      };
    }

    const totalCredits = sectionRows.reduce((sum, row) => {
      const credits = Number(row.credits);
      return sum + (Number.isFinite(credits) ? credits : 0);
    }, 0);

    const upserted = await client.query(
      `
        INSERT INTO generated_schedules (email, term, saved_name, score, total_credits_of_schedule, created_at)
        VALUES ($1, $2, $3, NULL, $4, CURRENT_TIMESTAMP)
        ON CONFLICT (email, term, saved_name) DO UPDATE
          SET total_credits_of_schedule = EXCLUDED.total_credits_of_schedule,
              created_at = CURRENT_TIMESTAMP
        RETURNING ${SCHEDULE_COLUMNS};
      `,
      [normalizedEmail, normalizedTerm, cleanName, totalCredits]
    );
    const schedule = upserted.rows[0];

    await client.query("DELETE FROM generated_schedule_items WHERE generated_schedule_id = $1", [
      schedule.generated_schedule_id
    ]);

    if (normalizedCrns.length > 0) {
      await client.query(
        `
          INSERT INTO generated_schedule_items (generated_schedule_id, crn)
          SELECT $1, UNNEST($2::int[]);
        `,
        [schedule.generated_schedule_id, normalizedCrns]
      );
    }

    await client.query("COMMIT");

    return { ok: true, schedule: formatSchedule(schedule, sectionRows) };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Rename a schedule (unique per term). */
export async function renameSchedule({ email, scheduleId, savedName }) {
  const normalizedEmail = normalizeEmail(email);
  const numericId = Number(scheduleId);
  const cleanName = normalizeName(savedName);

  if (!normalizedEmail) {
    return { ok: false, status: 400, message: "Email is required." };
  }

  if (!Number.isInteger(numericId)) {
    return { ok: false, status: 400, message: "A valid schedule id is required." };
  }

  if (!cleanName) {
    return { ok: false, status: 400, message: "Schedule name is required." };
  }

  const row = await getScheduleRowById(numericId);

  if (!row || normalizeEmail(row.email) !== normalizedEmail) {
    return { ok: false, status: 404, message: "Schedule not found." };
  }

  try {
    const result = await pool.query(
      `
        UPDATE generated_schedules
        SET saved_name = $1
        WHERE generated_schedule_id = $2
        RETURNING ${SCHEDULE_COLUMNS};
      `,
      [cleanName, numericId]
    );

    return { ok: true, schedule: formatScheduleMeta(result.rows[0]) };
  } catch (error) {
    if (error.code === "23505") {
      return { ok: false, status: 409, message: `A schedule named "${cleanName}" already exists for this term.` };
    }
    throw error;
  }
}

/** Delete a schedule and its items. */
export async function deleteSchedule({ email, scheduleId }) {
  const normalizedEmail = normalizeEmail(email);
  const numericId = Number(scheduleId);

  if (!normalizedEmail) {
    return { ok: false, status: 400, message: "Email is required." };
  }

  if (!Number.isInteger(numericId)) {
    return { ok: false, status: 400, message: "A valid schedule id is required." };
  }

  const row = await getScheduleRowById(numericId);

  if (!row || normalizeEmail(row.email) !== normalizedEmail) {
    return { ok: false, status: 404, message: "Schedule not found." };
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM generated_schedule_items WHERE generated_schedule_id = $1", [numericId]);
    await client.query("DELETE FROM generated_schedules WHERE generated_schedule_id = $1", [numericId]);
    await client.query("COMMIT");
    return { ok: true };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Duplicate a schedule into a new named one within the same term. */
export async function duplicateSchedule({ email, scheduleId, savedName }) {
  const normalizedEmail = normalizeEmail(email);
  const numericId = Number(scheduleId);
  const cleanName = normalizeName(savedName);

  if (!normalizedEmail) {
    return { ok: false, status: 400, message: "Email is required." };
  }

  if (!Number.isInteger(numericId)) {
    return { ok: false, status: 400, message: "A valid schedule id is required." };
  }

  if (!cleanName) {
    return { ok: false, status: 400, message: "Schedule name is required." };
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const source = await getScheduleRowById(numericId, client);

    if (!source || normalizeEmail(source.email) !== normalizedEmail) {
      await client.query("ROLLBACK");
      return { ok: false, status: 404, message: "Schedule not found." };
    }

    let created;
    try {
      created = await client.query(
        `
          INSERT INTO generated_schedules (email, term, saved_name, score, total_credits_of_schedule, created_at)
          VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
          RETURNING ${SCHEDULE_COLUMNS};
        `,
        [source.email, source.term, cleanName, source.score, source.total_credits_of_schedule]
      );
    } catch (error) {
      await client.query("ROLLBACK");
      if (error.code === "23505") {
        return { ok: false, status: 409, message: `A schedule named "${cleanName}" already exists for this term.` };
      }
      throw error;
    }

    const newId = created.rows[0].generated_schedule_id;

    await client.query(
      `
        INSERT INTO generated_schedule_items (generated_schedule_id, crn)
        SELECT $1, crn FROM generated_schedule_items WHERE generated_schedule_id = $2;
      `,
      [newId, numericId]
    );

    await client.query("COMMIT");

    const items = await getItemsForSchedule(newId);
    return { ok: true, schedule: formatSchedule(created.rows[0], items) };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
