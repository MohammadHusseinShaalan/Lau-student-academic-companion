# LLM-Based-Course-Scheduler

AI academic assistant for course discovery, section lookup, and conflict checking, plus a React scheduling UI backed by a Node/PostgreSQL API.

> **Note:** Automatic schedule generation by the agent has been removed. It will be replaced by a **university rule helper** feature. The agent keeps course search, course descriptions, real section lookup, and conflict checking.

## Current Architecture

* **Vector DB / RAG:** `lau_catalog_rag.json` is embedded into Chroma collection `course_embeddings`. For local development, Chroma uses persistent storage in `.chroma` when the Cloud credentials are unset. The configured Cloud endpoint returned a shutdown/read-access error in December 2026, so local storage is recommended.
* **Embeddings:** Qwen `text-embedding-v4` at 2048 dimensions.
* **Reranking:** Qwen `qwen3-rerank` reranks Chroma candidates and returns the best courses.
* **LLM agent:** The Groq chat model configured in `app/llm/groq_client.py` powers LangChain agent reasoning and explanations (`GROQ_API_KEY`). Confirm that the selected model is available to your account.
* **Section data:** timings, sections, credits, and campuses come from the Node/PostgreSQL API (`/api/courses/sections/*`). The vector DB is not the source of truth for section data.
* **Frontend:** the React app in `src/` (Vite) with schedule building, classes, free rooms, and the AI chat workspace.
* **Node server:** `server/` (Express + PostgreSQL) for auth, courses, schedules, classrooms, free rooms, and data extraction.

## Project Structure

```text
LLM-Based-Course-Scheduler/
|-- app/                  # Python FastAPI service
|   |-- api/              # FastAPI routes
|   |-- agent/            # LangChain agent and tools
|   |-- llm/              # Groq client
|   |-- models/           # Pydantic request/response models
|   |-- rag/              # Chroma, Qwen embeddings, rerank, retrieval, ingestion
|   |-- scheduler/        # day/time parsing and conflict-check utilities
|   |-- dataExtraction/   # Playwright scrapers that fill PostgreSQL
|   |-- config.py
|   `-- main.py
|-- server/               # Node/Express API (auth, courses, schedules, rooms)
|-- src/                  # React frontend (Vite)
|-- scripts/
|   |-- ingest_courses.py
|   `-- chat_terminal.py
|-- lau_catalog_rag.json  # active catalog source for RAG
|-- .env.example
|-- requirements.txt
`-- README.md
```

## Setup

Create and activate a virtual environment:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate
```

Install dependencies:

```powershell
pip install -r requirements.txt
```

Create `.env` from `.env.example` and fill in your keys (`GROQ_API_KEY`, `QWEN_API_KEY`, and `DATABASE_URL`). Configure the SMTP settings described below to enable new-account email verification. For local Chroma, leave `CHROMA_API_KEY`, `CHROMA_TENANT`, and `CHROMA_DATABASE` unset; otherwise the code selects Chroma Cloud.

Keep `.env` private. It is gitignored — never commit API keys. If a key was ever committed, rotate it.

## Email Verification

New registrations receive a six-digit code by email. The account is created only after the code is verified. Codes expire after 10 minutes, allow up to five attempts, and can be resent once per minute.

For a personal Outlook.com/Hotmail sender, Outlook requires OAuth2/Modern Authentication. Configure an app in the [Microsoft Entra admin center](https://entra.microsoft.com/):

1. Register an app that supports personal Microsoft accounts.
2. Enable **Allow public client flows** in its authentication settings.
3. Add the **Office 365 Exchange Online → Delegated → SMTP.Send** permission.
4. Put the app's client ID in `SMTP_OAUTH_CLIENT_ID` in `.env`, and set `SMTP_USER` and `SMTP_FROM` to the sending Outlook address.
5. Run `npm run auth:outlook-token`, sign in with that Outlook account using Microsoft's device code prompt, and copy the resulting refresh-token line into `.env` as `SMTP_OAUTH_REFRESH_TOKEN`.

The default settings use `smtp-mail.outlook.com`, port `587`, STARTTLS, and the `consumers` OAuth tenant. Keep the refresh token private and never commit it. The example environment file contains placeholders only.

After setting up the mail credentials, restart the API (`npm run dev:server` or `npm run dev:full`). The app reports an error if mail delivery cannot be configured; if Outlook accepts the message but it is not in the inbox, check Junk/Spam.

## Chroma Ingestion

The active RAG source is:

```text
lau_catalog_rag.json
```

The default local Chroma path is `.chroma`. If you previously used Chroma Cloud, unset its three credentials before ingesting locally; the local collection must be populated separately.

Validate loading without writing:

```powershell
.\.venv\Scripts\python.exe -B scripts\ingest_courses.py --dry-run
```

Reset `course_embeddings` and upload fresh Qwen vectors:

```powershell
.\.venv\Scripts\python.exe -B scripts\ingest_courses.py --reset --batch-size 10
```

The batch size is `10` because Qwen embeddings accept up to 10 texts per request. The current Chroma collection contains 2,442 embedded catalog records.

## Retrieval Pipeline

```text
User query
-> Qwen query embedding
-> Chroma vector search over course_embeddings
-> retrieve 30-40 candidates
-> Qwen qwen3-rerank
-> return best 10 courses
```

Returned results include `rerank_score`, `vector_relevance_score`, and `vector_rank`.

## Terminal Chat

Run a one-shot prompt:

```powershell
.\.venv\Scripts\python.exe -B scripts\chat_terminal.py "What courses are related to robotics and embedded systems?"
```

Start interactive chat:

```powershell
.\.venv\Scripts\python.exe -B scripts\chat_terminal.py
```

Interactive terminal sessions keep temporary in-memory chat history until the process exits. Use `/history` to inspect memory and `/reset` to clear it.

## Run FastAPI

```powershell
uvicorn app.main:app --reload
```

Open:

```text
http://127.0.0.1:8000/docs
```

## API Endpoints

### `GET /`

Health/root endpoint.

### `POST /search-courses`

Searches catalog descriptions through Qwen + Chroma + rerank.

```json
{
  "query": "robotics and embedded systems",
  "top_k": 10
}
```

### `POST /chat`

Conversational endpoint for course discovery, course descriptions, section lookup, and conflict checking.

```json
{
  "message": "What AI courses involve computer vision?",
  "session_id": "student-demo",
  "reset_memory": false
}
```

`session_id` stores temporary in-process memory for that chat session. Memory is lost when the API process stops. The API keeps at most 200 active sessions and evicts the least recently used.

> `POST /generate-schedule` was removed together with the agent's automatic schedule generation.

## LangChain Agent

The agent is in `app/agent/langchain_agent.py`; tools are in `app/agent/tools.py`.

Current tools:

* `course_search_tool` — semantic RAG search over the catalog
* `course_description_tool` — exact catalog descriptions by course code
* `section_lookup_tool` — real offered sections from the Node/PostgreSQL API
* `conflict_checker_tool` — day/time conflict check for selected sections

The configured Groq model handles agent reasoning and explanation. If the LLM is unavailable, the agent falls back to deterministic routing (search / description / section lookup). The planned **university rule helper** tool will be registered in `app/agent/tools.py`.

## Node Server and Frontend

```powershell
npm install
npm run dev:full   # starts the Node API and the Vite dev server together
```

Or separately: `npm run dev:server` and `npm run dev`. The development API script watches server files and restarts automatically. If you use `npm run server`, restart it manually after backend code changes.

The optional built-in admin login is controlled by `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env`; leave them empty to disable it.

## Testing and Verification

There is currently no checked-in `tests/` directory. Build the frontend and check Python syntax with:

```powershell
npm run build
.\.venv\Scripts\python.exe -B -m py_compile app\main.py app\agent\langchain_agent.py
```

Targeted syntax checks:

```powershell
.\.venv\Scripts\python.exe -B -m py_compile app\rag\retriever.py scripts\chat_terminal.py
```

For RAG changes, verify:

```powershell
.\.venv\Scripts\python.exe -B -c "from app.rag.ingest import get_course_collection; c=get_course_collection(); print(c.name); print(c.count())"
```

Expected collection:

```text
course_embeddings
2442
```
