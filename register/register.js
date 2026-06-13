/**
 * LAU Banner auto-registration script (standalone, local, headed Playwright).
 *
 * This file is intentionally decoupled from the React app. The "Auto-Register"
 * button in src/pages/Courses.jsx only GATHERS inputs and downloads a
 * register.config.json next to this script; nothing is launched from the browser
 * (this is a browser-only Vite app, so the page cannot spawn a local process).
 *
 * Flow (matches the agreed plan):
 *   1. Open a visible Chromium at the Banner main-menu URL.
 *   2. The STUDENT logs in manually (password / 2FA / CAPTCHA / Alternate PIN).
 *      We never type, store, or hardcode any credential.
 *   3. Wait out the short remaining window until target_datetime.
 *   4. Navigate: Student & Financial Aid -> Registration -> Add/Drop Classes,
 *      handling the optional Select-Term page by EXACT term_code value.
 *   5. If the CRN worksheet rendered -> fill CRNs, submit, log the outcome.
 *      If it did NOT render -> "registration not open yet": wait and restart the
 *      whole flow from the base menu, up to retry_count attempts.
 *
 * Run it (from the project root, after `npm i playwright` + `npx playwright install chromium`):
 *   node register/register.js
 *   node register/register.js path/to/some.config.json   (optional explicit path)
 */

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

/* ---- Selectors (all provided / confirmed in the plan) ------------------- */

// Login is "done" when the main menu shows the Student & Financial Aid entry.
const STUDENT_FINAID_SELECTORS = [
  'a[href="/prod/twbkwbis.P_GenMenu?name=bmenu.P_StuMainMnu"]', // primary
  'img[name="StuWeb-MainMenuLink"]'                              // fallback
];
const REGISTRATION_SELECTOR = 'a[href="/prod/twbkwbis.P_GenMenu?name=bmenu.P_RegMnu"]';
const ADD_DROP_SELECTOR = 'a[href="/prod/bwskfreg.P_AltPin"]';

const TERM_SELECT = 'select[name="term_in"]';
// EXACT value match — must NOT also catch the worksheet's "Submit Changes" button.
const TERM_SUBMIT = 'input[type="submit"][value="Submit"]';

// Worksheet presence is the open/not-open signal.
const WORKSHEET_FIRST_CRN = 'input#crn_id1, input[name="CRN_IN"]';
const WORKSHEET_SUBMIT = 'input[name="REG_BTN"]'; // value "Submit Changes"

// Interstitial that needs the human (Alternate Registration PIN, etc.).
const PIN_SELECTORS = ['input[name="pin"]', 'input#pin_id', 'input[type="password"]'];

/* ---- Tunables ----------------------------------------------------------- */

const LOGIN_WAIT_MS = 20 * 60 * 1000; // how long we'll wait for manual login / PIN
const STEP_TIMEOUT_MS = 12 * 1000;    // how long to wait for a page to render a known element
const KEEP_OPEN_MS = 10 * 60 * 1000;  // leave the browser up afterwards for review

/* ---- Small helpers ------------------------------------------------------ */

class FatalError extends Error {} // never retried (e.g. term not in dropdown)

function log(message) {
  const stamp = new Date().toLocaleTimeString();
  console.log(`[${stamp}] ${message}`);
}

async function isAnyVisible(page, selectors) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) {
      return true;
    }
  }
  return false;
}

/**
 * Poll for whichever of several selectors shows up first. Returns the matching
 * key, or null if none appear within timeoutMs. (Polling, not Promise.race, so
 * the "losing" waits don't throw unhandled timeouts.)
 */
async function waitForAny(page, selectorMap, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  do {
    for (const [key, selector] of Object.entries(selectorMap)) {
      const locator = page.locator(selector).first();
      if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) {
        return key;
      }
    }
    await page.waitForTimeout(500);
  } while (Date.now() < deadline);
  return null;
}

/* ---- Config loading + validation --------------------------------------- */

function loadConfig() {
  const explicitPath = process.argv[2];
  const configPath = explicitPath
    ? path.resolve(explicitPath)
    : path.join(SCRIPT_DIR, "register.config.json");

  if (!fs.existsSync(configPath)) {
    throw new FatalError(
      `Config not found: ${configPath}\n` +
        `Generate it from the app's "Auto-Register" button (it downloads register.config.json), ` +
        `then place it next to this script.`
    );
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (error) {
    throw new FatalError(`Config at ${configPath} is not valid JSON: ${error.message}`);
  }

  const startUrl =
    raw.startUrl || "https://banweb.lau.edu.lb/prod/twbkwbis.P_GenMenu?name=bmenu.P_MainMnu";

  const termCode = String(raw.termCode || "").trim();
  if (!/^\d{6}$/.test(termCode)) {
    throw new FatalError(`termCode must be a 6-digit Banner code (e.g. "202630"). Got: ${JSON.stringify(raw.termCode)}`);
  }

  const crns = Array.from(
    new Set((Array.isArray(raw.crns) ? raw.crns : []).map((value) => String(value).trim()))
  ).filter(Boolean);
  if (crns.length === 0) {
    throw new FatalError("config.crns is empty — nothing to register.");
  }
  if (crns.length > 10) {
    throw new FatalError(`The Add/Drop worksheet has only 10 boxes; got ${crns.length} CRNs.`);
  }
  for (const crn of crns) {
    if (!/^\d{1,5}$/.test(crn)) {
      throw new FatalError(`CRN "${crn}" is not 1-5 digits.`);
    }
  }

  const target = new Date(raw.targetDatetime);
  if (Number.isNaN(target.getTime())) {
    throw new FatalError(`targetDatetime is missing or unparseable: ${JSON.stringify(raw.targetDatetime)}`);
  }

  const retryCount = Number(raw.retryCount);
  if (!Number.isInteger(retryCount) || retryCount < 1) {
    throw new FatalError(`retryCount must be an integer >= 1. Got: ${JSON.stringify(raw.retryCount)}`);
  }

  const retryIntervalSeconds = Number(raw.retryIntervalSeconds);
  if (!Number.isFinite(retryIntervalSeconds) || retryIntervalSeconds < 1) {
    throw new FatalError(`retryIntervalSeconds must be a number >= 1. Got: ${JSON.stringify(raw.retryIntervalSeconds)}`);
  }
  if (retryIntervalSeconds < 5) {
    log(`WARNING: retryIntervalSeconds=${retryIntervalSeconds} is aggressive; please be gentle on the server.`);
  }

  return { configPath, startUrl, termCode, crns, target, retryCount, retryIntervalSeconds };
}

/* ---- Navigation steps --------------------------------------------------- */

async function ensureLoggedIn(page) {
  if (await isAnyVisible(page, STUDENT_FINAID_SELECTORS)) {
    return;
  }
  log("Not logged in (or the session dropped). Please log in MANUALLY in the browser window:");
  log("  - enter your username/password, complete any 2FA / CAPTCHA / Alternate PIN.");
  log("  - I am NOT touching your credentials; I just wait for the main menu to appear.");

  const deadline = Date.now() + LOGIN_WAIT_MS;
  while (Date.now() < deadline) {
    if (await isAnyVisible(page, STUDENT_FINAID_SELECTORS)) {
      log("Login detected (Student & Financial Aid link is present). Continuing.");
      return;
    }
    await page.waitForTimeout(2000);
  }
  throw new FatalError("Timed out waiting for manual login.");
}

async function clickStep(page, label, selectors) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if ((await locator.count()) > 0) {
      await locator.click();
      await page.waitForLoadState("domcontentloaded");
      return;
    }
  }
  // Not found: could be a transient render or a mid-run logout. Caller decides.
  throw new Error(`Step "${label}" link not found (tried: ${selectors.join(", ")}).`);
}

async function handleTermPage(page, termCode) {
  const select = page.locator(TERM_SELECT);
  const optionByValue = select.locator(`option[value="${termCode}"]`);
  if ((await optionByValue.count()) === 0) {
    // The student's chosen term/year simply isn't offered — don't guess, stop.
    throw new FatalError(
      `Select-Term page does not list term ${termCode}. ` +
        `That term/year isn't available for registration. Stopping.`
    );
  }
  await select.selectOption(termCode); // match by exact VALUE, not label
  log(`Selected term ${termCode} on the Select-Term page.`);
  await page.locator(TERM_SUBMIT).first().click();
  await page.waitForLoadState("domcontentloaded");
}

async function pauseForInterstitial(page) {
  log("An interstitial (e.g. Alternate Registration PIN) appeared. Please complete it in the browser.");
  log("  I'll continue automatically once it's cleared. I will NOT type or store the PIN.");
  const deadline = Date.now() + LOGIN_WAIT_MS;
  while (Date.now() < deadline) {
    if (!(await isAnyVisible(page, PIN_SELECTORS))) {
      return;
    }
    await page.waitForTimeout(2000);
  }
  throw new FatalError("Timed out waiting for the student to clear the interstitial.");
}

/**
 * After Add/Drop is clicked, repeatedly resolve whatever Banner shows next:
 * the term page, a PIN interstitial, or the worksheet. Returns "worksheet" when
 * the CRN boxes are present, or "not_open" when nothing usable rendered.
 */
async function resolveAfterAddDrop(page, termCode) {
  for (let guard = 0; guard < 6; guard += 1) {
    const which = await waitForAny(
      page,
      { worksheet: WORKSHEET_FIRST_CRN, term: TERM_SELECT, pin: PIN_SELECTORS.join(", ") },
      STEP_TIMEOUT_MS
    );

    if (which === "worksheet") return "worksheet";
    if (which === "term") {
      await handleTermPage(page, termCode);
      continue;
    }
    if (which === "pin") {
      await pauseForInterstitial(page);
      continue;
    }
    return "not_open"; // nothing recognizable showed up in time
  }
  return "not_open";
}

/* ---- Worksheet fill + outcome ------------------------------------------- */

async function fillWorksheet(page, crns) {
  for (let index = 0; index < crns.length; index += 1) {
    const box = page.locator(`#crn_id${index + 1}`);
    if ((await box.count()) === 0) {
      // Fall back to positional CRN_IN inputs if ids differ on this instance.
      const positional = page.locator('input[name="CRN_IN"]').nth(index);
      await positional.fill(crns[index]);
    } else {
      await box.fill(crns[index]);
    }
    log(`  box ${index + 1} <- CRN ${crns[index]}`);
  }
}

async function submitAndReport(page, crns) {
  await page.locator(WORKSHEET_SUBMIT).first().click();
  await page.waitForLoadState("domcontentloaded");

  // Dump the full result page so the exact success/error strings can be confirmed.
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const resultFile = path.join(SCRIPT_DIR, `result-${stamp}.html`);
  fs.writeFileSync(resultFile, await page.content(), "utf8");

  const text = await page.locator("body").innerText().catch(() => "");
  const hasAddErrors = /Registration Add Errors/i.test(text);
  const looksRegistered = /Web Registered|Registered/i.test(text);

  log("--------------------------------------------------------------");
  log("Submitted the worksheet. Outcome summary (verify against the saved HTML):");
  log(`  CRNs submitted: ${crns.join(", ")}`);
  log(`  "Registered" text present:           ${looksRegistered ? "YES" : "no"}`);
  log(`  "Registration Add Errors" present:   ${hasAddErrors ? "YES" : "no"}`);
  if (hasAddErrors) {
    log("  -> Some CRNs were rejected (Closed Section / Time Conflict / Prereq / Hold / etc.).");
    log("     These are real add-errors and are NOT retried.");
  }
  log(`  Full result page saved to: ${resultFile}`);
  log("  NOTE (first run): open that file and confirm the exact success/error strings so we can");
  log("       tighten this detection if needed.");
  log("--------------------------------------------------------------");
}

/* ---- Timing ------------------------------------------------------------- */

async function waitUntilTarget(page, target) {
  let remainingMs = target.getTime() - Date.now();
  if (remainingMs <= 0) {
    log("Target time already reached — starting immediately.");
    return;
  }
  log(`Waiting until target time ${target.toLocaleString()} (${Math.ceil(remainingMs / 1000)}s).`);
  while (remainingMs > 0) {
    await page.waitForTimeout(Math.min(remainingMs, 15000));
    remainingMs = target.getTime() - Date.now();
    if (remainingMs > 0) log(`  ${Math.ceil(remainingMs / 1000)}s remaining...`);
  }
  log("Target time reached. Beginning registration attempts.");
}

/* ---- Main --------------------------------------------------------------- */

async function run() {
  const config = loadConfig();
  log(`Config OK. term=${config.termCode}, CRNs=[${config.crns.join(", ")}], ` +
    `target=${config.target.toLocaleString()}, attempts=${config.retryCount}, ` +
    `interval=${config.retryIntervalSeconds}s.`);

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    // 1) Open Banner and let the student log in before the target time.
    await page.goto(config.startUrl, { waitUntil: "domcontentloaded" });
    await ensureLoggedIn(page);

    // 2) Wait out the short remaining window.
    await waitUntilTarget(page, config.target);

    // 3) Attempt loop. A fresh navigation from the base menu each attempt.
    for (let attempt = 1; attempt <= config.retryCount; attempt += 1) {
      log(`Attempt ${attempt} of ${config.retryCount}.`);
      try {
        await page.goto(config.startUrl, { waitUntil: "domcontentloaded" });
        await ensureLoggedIn(page); // also covers a mid-run session drop
        await clickStep(page, "Student & Financial Aid", STUDENT_FINAID_SELECTORS);
        await clickStep(page, "Registration", [REGISTRATION_SELECTOR]);
        await clickStep(page, "Add/Drop Classes", [ADD_DROP_SELECTOR]);

        const state = await resolveAfterAddDrop(page, config.termCode);

        if (state === "worksheet") {
          log("Worksheet is open. Filling CRNs.");
          await fillWorksheet(page, config.crns);
          await submitAndReport(page, config.crns);
          log("Done. Not retrying after a real submission.");
          break;
        }

        // worksheet didn't render -> registration not open yet
        if (attempt < config.retryCount) {
          log(`Registration not open yet. Waiting ${config.retryIntervalSeconds}s, then restarting from the menu.`);
          await page.waitForTimeout(config.retryIntervalSeconds * 1000);
        } else {
          log("Registration never opened within the configured attempts. Giving up.");
        }
      } catch (error) {
        if (error instanceof FatalError) throw error; // e.g. term not available
        // Transient (a step link missing, a stray nav). Log and let the next
        // attempt re-check login from the menu rather than looping blindly.
        log(`Attempt ${attempt} hit a transient issue: ${error.message}`);
        if (attempt < config.retryCount) {
          await page.waitForTimeout(config.retryIntervalSeconds * 1000);
        }
      }
    }
  } catch (error) {
    log(`STOPPED: ${error.message}`);
  } finally {
    log(`Leaving the browser open for ${Math.round(KEEP_OPEN_MS / 60000)} min so you can review. Ctrl+C to exit sooner.`);
    await page.waitForTimeout(KEEP_OPEN_MS).catch(() => {});
    await browser.close().catch(() => {});
  }
}

run();
