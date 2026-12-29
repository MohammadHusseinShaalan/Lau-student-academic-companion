import express from "express";
import { runDataExtraction } from "../services/dataExtractionService.js";
import { requireAdmin } from "../middleware/auth.js";

const router = express.Router();

router.post("/run", requireAdmin, async (request, response) => {
  const term = String(request.body?.term ?? "").trim();

  if (!/^\d{6}$/.test(term)) {
    response.status(400).json({
      success: false,
      message: "Term must be a 6-digit Banner term code, e.g. 202720."
    });
    return;
  }

  try {
    const result = await runDataExtraction(term);
    response.status(result.success ? 200 : 500).json(result);
  } catch (error) {
    console.error("Data extraction error:", error.message);
    response.status(500).json({
      success: false,
      message: "Data extraction failed to run.",
      detail: error.message
    });
  }
});

export default router;
