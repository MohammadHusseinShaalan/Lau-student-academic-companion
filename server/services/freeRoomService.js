import { pool } from "../db.js";
import { normalizeDays } from "./courseService.js";

export async function getFreeRoomsNow({ campus = "", semester = "", minFreeMinutes = 120 } = {}) {
  const now = new Date();
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const todayName = days[now.getDay()];
  const currentTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const untilTime = new Date(now.getTime() + minFreeMinutes * 60 * 1000);
  const untilTimeStr = `${String(untilTime.getHours()).padStart(2, "0")}:${String(untilTime.getMinutes()).padStart(2, "0")}`;
  const trimmedSemester = String(semester || "").trim();

  const values = [untilTimeStr, currentTime];
  let campusFilter = "";

  if (campus === "Beirut") {
    values.push("1");
    campusFilter = `AND cs2.campus = $${values.length}`;
  } else if (campus === "Jbeil") {
    values.push("2");
    campusFilter = `AND cs2.campus = $${values.length}`;
  }

  let roomSemesterFilter = "";
  let busySemesterFilter = "";
  if (trimmedSemester) {
    values.push(trimmedSemester);
    roomSemesterFilter = `AND TRIM(cs2.semester) = $${values.length}`;
    busySemesterFilter = `AND TRIM(cs_busy.semester) = $${values.length}`;
  }

  const result = await pool.query(
    `
    SELECT DISTINCT
      cs2.building,
      TRIM(CAST(cs2.room AS TEXT)) AS room_number,
      cs2.campus,
      cs_busy.days AS busy_days
    FROM course_sections cs2
    LEFT JOIN course_sections cs_busy
      ON cs_busy.building = cs2.building
      AND TRIM(CAST(cs_busy.room AS TEXT)) = TRIM(CAST(cs2.room AS TEXT))
      AND cs_busy.campus = cs2.campus
      AND cs_busy.start_time < $1::time
      AND cs_busy.end_time > $2::time
      ${busySemesterFilter}
    WHERE cs2.room IS NOT NULL
      AND TRIM(CAST(cs2.room AS TEXT)) <> ''
      AND cs2.building IS NOT NULL
      AND TRIM(cs2.building) <> ''
      AND TRIM(cs2.building) <> 'Online ONL'
      ${campus === "Jbeil" ? "AND TRIM(cs2.building) <> 'Sage Hall'" : ""}
      ${campusFilter}
      ${roomSemesterFilter}
    ORDER BY cs2.building ASC, room_number ASC
    `,
    values
  );

  const rooms = new Map();
  for (const row of result.rows) {
    const key = `${row.campus}:${row.building}:${row.room_number}`;
    const room = rooms.get(key) || {
      building: row.building,
      roomNumber: row.room_number,
      isBusy: false
    };

    if (normalizeDays(row.busy_days).includes(todayName)) {
      room.isBusy = true;
    }

    rooms.set(key, room);
  }

  const grouped = {};
  for (const room of rooms.values()) {
    if (room.isBusy) continue;
    if (!grouped[room.building]) grouped[room.building] = [];
    grouped[room.building].push(room.roomNumber);
  }

  return grouped;
}
