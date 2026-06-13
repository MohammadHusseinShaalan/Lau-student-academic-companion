# Auto-registration script (local Playwright)

Fills LAU's Banner *Add/Drop Classes* CRN worksheet for you at a scheduled time.
It runs a **visible** browser on your own laptop. **You** log in manually; the
script never sees, types, or stores your password / 2FA / PIN.

## One-time setup

From the project root:

```bash
npm install playwright
npx playwright install chromium
```

## Each time you want to register

1. In the app, open **Courses** and click **Auto-Register**.
2. Choose a CRN source — **From my schedule** (auto-filled from your selected
   courses) or **Enter CRNs manually** (type up to 10). Then pick the **Term**
   (Academic Year / Fall / Spring / Summer) + **Year**, the exact **date/time**,
   and a **retry count / interval**. Click **Download config**.
3. Move the downloaded `register.config.json` into this `register/` folder
   (next to `register.js`). See `config.example.json` for the shape.
4. **Launch at most ~5 minutes before** the target time:

   ```bash
   node register/register.js
   ```

   (or `node register/register.js path/to/your.config.json`)
5. A browser opens on the Banner login page. **Log in yourself** and clear any
   2FA / CAPTCHA / Alternate PIN. The script waits until it sees the main menu,
   waits out the remaining seconds, then navigates and fills the worksheet.

## What it does / doesn't do

- **Does:** navigate Student & Financial Aid → Registration → Add/Drop, select
  the term by exact code, fill the CRN boxes, submit, and **retry only when the
  worksheet hasn't opened yet** (registration not open), up to your retry count.
- **Doesn't:** keep a session alive overnight, run while you're asleep, or store
  credentials. Launch it shortly before the target time while you're present —
  that keeps the session fresh and inside Banner's idle timeout.
- Real add-errors (Closed Section, Time Conflict, Prerequisite, Hold, etc.) are
  **logged, not retried** — they won't fix themselves.

## First run

The result page is saved as `result-<timestamp>.html` in this folder. Open it and
confirm the exact "Registered" / "Add Errors" wording so we can tighten the
success/failure detection if needed.

> Automating a university portal may be against its terms of use. This acts on
> your own account, with you logging in. Use gentle retry intervals.
