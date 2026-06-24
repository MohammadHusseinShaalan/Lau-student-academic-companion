import { pool } from "../db.js";
import { normalizeSection } from "./courseService.js";

function campusToDbValue(campus) {
  if (campus === "Beirut") return "1";
  if (campus === "Jbeil") return "2";
  return null;
}

export async function getBuildings(campus = "", semester = "") {
  const dbCampus = campusToDbValue(campus);
  const trimmedSemester = String(semester || "").trim();
  const values = [];
  let campusFilter = "";

  if (dbCampus) {
    values.push(dbCampus);
    campusFilter = `AND campus = $${values.length}`;
  }

  let semesterFilter = "";
  if (trimmedSemester) {
    values.push(trimmedSemester);
    semesterFilter = `AND TRIM(semester) = $${values.length}`;
  }

  const sageFilter = dbCampus === "2" ? `AND TRIM(building) <> 'Sage Hall'` : "";

  const result = await pool.query(
    `SELECT DISTINCT building
     FROM course_sections
     WHERE building IS NOT NULL AND TRIM(building) <> ''
       AND TRIM(building) <> 'Online ONL'
       ${campusFilter}
       ${semesterFilter}
       ${sageFilter}
     ORDER BY building ASC`,
    values
  );
  return result.rows.map((r) => r.building);
}

export async function getBuildingSections(building, semester = "") {
  const trimmedSemester = String(semester || "").trim();
  const values = [building];
  let semesterFilter = "";

  if (trimmedSemester) {
    values.push(trimmedSemester);
    semesterFilter = `AND TRIM(cs.semester) = $${values.length}`;
  }

  const result = await pool.query(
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
    WHERE cs.building = $1
      AND cs.room IS NOT NULL
      AND TRIM(CAST(cs.room AS TEXT)) <> ''
      ${semesterFilter}
    ORDER BY cs.room ASC, cs.start_time ASC
    `,
    values
  );

  return result.rows.map((row) => ({
    ...normalizeSection(row),
    room_number: String(row.room || "").trim(),
  }));
}
