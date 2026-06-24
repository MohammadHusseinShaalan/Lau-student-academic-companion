import { pool } from "../db.js";

export async function getFreeRoomsNow({ campus = "", semester = "", minFreeMinutes = 120 } = {}) {
  const now = new Date();
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const todayName = days[now.getDay()];
  const currentTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const untilTime = new Date(now.getTime() + minFreeMinutes * 60 * 1000);
  const untilTimeStr = `${String(untilTime.getHours()).padStart(2, "0")}:${String(untilTime.getMinutes()).padStart(2, "0")}`;
  const trimmedSemester = String(semester || "").trim();

  const values = [todayName, currentTime, untilTimeStr];
  let campusFilter = "";

  if (campus === "Beirut") {
    values.push("1");
    campusFilter = `AND cs2.campus = $${values.length}`;
  } else if (campus === "Jbeil") {
    values.push("2");
    campusFilter = `AND cs2.campus = $${values.length}`;
  }

  let semesterFilter = "";
  let busySemesterFilter = "";
  if (trimmedSemester) {
    values.push(trimmedSemester);
    semesterFilter = `AND TRIM(cs2.semester) = $${values.length}`;
    busySemesterFilter = `AND TRIM(cs_busy.semester) = $${values.length}`;
  }

  const result = await pool.query(
    `
    SELECT DISTINCT cs2.building, TRIM(CAST(cs2.room AS TEXT)) AS room_number, cs2.campus
    FROM course_sections cs2
    WHERE cs2.room IS NOT NULL
      AND TRIM(CAST(cs2.room AS TEXT)) <> ''
      AND cs2.building IS NOT NULL
      AND TRIM(cs2.building) <> ''
      AND TRIM(cs2.building) <> 'Online ONL'
      ${campus === "Jbeil" ? "AND TRIM(cs2.building) <> 'Sage Hall'" : ""}
      ${campusFilter}
      ${semesterFilter}
      AND NOT EXISTS (
        SELECT 1 FROM course_sections cs_busy
        WHERE TRIM(CAST(cs_busy.room AS TEXT)) = TRIM(CAST(cs2.room AS TEXT))
          AND cs_busy.building = cs2.building
          AND cs_busy.days ILIKE '%' || $1 || '%'
          AND cs_busy.start_time < $3::time
          AND cs_busy.end_time > $2::time
          ${busySemesterFilter}
      )
    ORDER BY cs2.building ASC, room_number ASC
    `,
    values
  );

  const grouped = {};
  for (const row of result.rows) {
    if (!grouped[row.building]) grouped[row.building] = [];
    grouped[row.building].push(row.room_number);
  }

  return grouped;
}
