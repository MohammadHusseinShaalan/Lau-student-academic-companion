import express from "express";
import { getBuildings, getBuildingSections } from "../services/classroomService.js";

const router = express.Router();

router.get("/buildings", async (req, res) => {
  try {
    const campus = String(req.query.campus || "").trim();
    const semester = String(req.query.semester || "").trim();
    const buildings = await getBuildings(campus, semester);
    res.json({ success: true, buildings });
  } catch (err) {
    console.error("Buildings error:", err.message);
    res.status(500).json({ success: false, message: "Unable to load buildings." });
  }
});

router.get("/sections", async (req, res) => {
  try {
    const building = String(req.query.building || "").trim();
    if (!building) {
      return res.status(400).json({ success: false, message: "building is required." });
    }
    const semester = String(req.query.semester || "").trim();
    const sections = await getBuildingSections(building, semester);
    res.json({ success: true, sections });
  } catch (err) {
    console.error("Classroom sections error:", err.message);
    res.status(500).json({ success: false, message: "Unable to load sections." });
  }
});

export default router;
