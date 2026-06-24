import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// server/services -> project root -> app/dataExtraction
const SCRIPTS_DIR = path.resolve(__dirname, "../../app/dataExtraction");
const PYTHON_BIN = process.env.PYTHON_BIN || "python";

// Hard ceiling so a stuck scrape can't hold the request open forever (20 minutes).
const SCRIPT_TIMEOUT_MS = Number(process.env.EXTRACTION_TIMEOUT_MS) || 20 * 60 * 1000;

function runScript(scriptName, args = []) {
  return new Promise((resolve) => {
    const scriptPath = path.join(SCRIPTS_DIR, scriptName);
    const child = spawn(PYTHON_BIN, [scriptPath, ...args], { cwd: SCRIPTS_DIR });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, SCRIPT_TIMEOUT_MS);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({
        script: scriptName,
        code: null,
        stdout,
        stderr: `${stderr}\nFailed to start "${PYTHON_BIN}": ${error.message}`.trim()
      });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        script: scriptName,
        code: timedOut ? null : code,
        stdout,
        stderr: timedOut
          ? `${stderr}\nScript timed out after ${SCRIPT_TIMEOUT_MS} ms and was terminated.`.trim()
          : stderr
      });
    });
  });
}

/**
 * Runs the two scrapers in order for the given term:
 *   1. courses_fill.py     — refreshes the full catalog (titles/credits/descriptions)
 *   2. scrape_to_db_new.py — refreshes the term's sections (passes the term code)
 * Stops at the first non-zero exit and reports which step failed.
 */
export async function runDataExtraction(term) {
  const steps = [];

  const fillResult = await runScript("courses_fill.py");
  steps.push(fillResult);
  if (fillResult.code !== 0) {
    return { success: false, term, failedAt: "courses_fill.py", steps };
  }

  const scrapeResult = await runScript("scrape_to_db_new.py", [term]);
  steps.push(scrapeResult);
  if (scrapeResult.code !== 0) {
    return { success: false, term, failedAt: "scrape_to_db_new.py", steps };
  }

  return { success: true, term, steps };
}
