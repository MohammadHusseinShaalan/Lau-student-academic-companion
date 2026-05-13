import express from "express";
import { getFreeRoomsNow } from "../services/freeRoomService.js";

const router = express.Router();

router.get("/now", async (req, res) => {
  try {
    const campus = String(req.query.campus || "").trim();
    const rooms = await getFreeRoomsNow({ campus });
    res.json({ success: true, rooms });
  } catch (err) {
    console.error("Free rooms error:", err.message);
    res.status(500).json({ success: false, message: "Unable to load free rooms." });
  }
});

export default router;
