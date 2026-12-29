import express from "express";
import {
  listSchedulesForTerm,
  getScheduleById,
  saveScheduleForUser,
  renameSchedule,
  deleteSchedule,
  duplicateSchedule
} from "../services/scheduleService.js";
import { requireAuth } from "../middleware/auth.js";

const router = express.Router();

// List a user's saved schedules for a term: GET /api/schedules?email=&term=
router.get("/", requireAuth, async (request, response) => {
  try {
    const result = await listSchedulesForTerm(request.user.email, request.query.term);

    if (!result.ok) {
      return response.status(result.status).json({ success: false, message: result.message });
    }

    return response.json({ success: true, schedules: result.schedules });
  } catch (error) {
    console.error("Schedule list error:", error.message);
    return response.status(500).json({ success: false, message: "Unable to load schedules." });
  }
});

// Save (create or overwrite by name): POST /api/schedules
router.post("/", requireAuth, async (request, response) => {
  try {
    const result = await saveScheduleForUser({
      email: request.user.email,
      term: request.body.term,
      savedName: request.body.saved_name,
      crns: request.body.crns
    });

    if (!result.ok) {
      return response.status(result.status).json({ success: false, message: result.message });
    }

    return response.json({
      success: true,
      message: "Schedule saved successfully.",
      schedule: result.schedule
    });
  } catch (error) {
    console.error("Schedule save error:", error.message);
    return response.status(500).json({ success: false, message: "Unable to save the schedule." });
  }
});

// Duplicate: POST /api/schedules/:id/duplicate
router.post("/:id/duplicate", requireAuth, async (request, response) => {
  try {
    const result = await duplicateSchedule({
      email: request.user.email,
      scheduleId: request.params.id,
      savedName: request.body.saved_name
    });

    if (!result.ok) {
      return response.status(result.status).json({ success: false, message: result.message });
    }

    return response.json({ success: true, message: "Schedule duplicated.", schedule: result.schedule });
  } catch (error) {
    console.error("Schedule duplicate error:", error.message);
    return response.status(500).json({ success: false, message: "Unable to duplicate the schedule." });
  }
});

// Get one schedule with its items: GET /api/schedules/:id?email=
router.get("/:id", requireAuth, async (request, response) => {
  try {
    const result = await getScheduleById(request.user.email, request.params.id);

    if (!result.ok) {
      return response.status(result.status).json({ success: false, message: result.message });
    }

    return response.json({ success: true, schedule: result.schedule });
  } catch (error) {
    console.error("Schedule fetch error:", error.message);
    return response.status(500).json({ success: false, message: "Unable to load the schedule." });
  }
});

// Rename: PATCH /api/schedules/:id
router.patch("/:id", requireAuth, async (request, response) => {
  try {
    const result = await renameSchedule({
      email: request.user.email,
      scheduleId: request.params.id,
      savedName: request.body.saved_name
    });

    if (!result.ok) {
      return response.status(result.status).json({ success: false, message: result.message });
    }

    return response.json({ success: true, message: "Schedule renamed.", schedule: result.schedule });
  } catch (error) {
    console.error("Schedule rename error:", error.message);
    return response.status(500).json({ success: false, message: "Unable to rename the schedule." });
  }
});

// Delete: DELETE /api/schedules/:id?email=
router.delete("/:id", requireAuth, async (request, response) => {
  try {
    const result = await deleteSchedule({
      email: request.user.email,
      scheduleId: request.params.id
    });

    if (!result.ok) {
      return response.status(result.status).json({ success: false, message: result.message });
    }

    return response.json({ success: true, message: "Schedule deleted." });
  } catch (error) {
    console.error("Schedule delete error:", error.message);
    return response.status(500).json({ success: false, message: "Unable to delete the schedule." });
  }
});

export default router;
