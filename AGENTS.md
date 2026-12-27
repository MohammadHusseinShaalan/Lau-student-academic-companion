# Repository Guidelines

## Project Purpose

This repository implements an academic course chatbot and scheduling UI. The stable capability is semantic course discovery over `lau_catalog_rag.json`. The file is embedded into Chroma collection `course_embeddings` using Qwen `text-embedding-v4` at 2048 dimensions, then reranked with Qwen `qwen3-rerank`. Local persistent storage is used when the Chroma Cloud credential trio is unset; local development should use `.chroma` because the configured Cloud endpoint returned a shutdown/read-access error in December 2026.

The Groq model configured in `app/llm/groq_client.py` (via `GROQ_API_KEY`) is used for LangChain agent reasoning and natural-language explanations. Confirm that the selected model is available to the account. Do not use the LLM for embeddings or rerank in the current architecture.

**Automatic schedule generation was removed.** The agent must not generate, build, or optimize schedules. A **university rule helper** feature will replace it; when implemented, its tool belongs in `app/agent/tools.py` next to the existing tools. The agent keeps: course search, course descriptions, real section lookup, and conflict checking.

Course descriptions come from the vector DB; sections, timings, credits, and campuses come from the Node/PostgreSQL API. Chroma is not the source of truth for section data.

## Project Structure

Application code lives in `app/`:

* `app/api/`: FastAPI endpoints (`/`, `/search-courses`, `/chat`).
* `app/agent/`: LangChain agent, chatbot memory, and tools.
* `app/llm/`: Groq client.
* `app/models/`: Pydantic request and response models.
* `app/rag/`: Chroma access, catalog ingestion, Qwen embeddings, Qwen rerank, and retrieval.
* `app/scheduler/`: day/time parsing and deterministic conflict-check utilities (`constraints.py`).
* `app/dataExtraction/`: Playwright scrapers that fill PostgreSQL (require `DATABASE_URL`).

The Node/Express API lives in `server/`; the React (Vite) frontend lives in `src/` — `src/` is the **active** frontend, not legacy. Scripts live in `scripts/`: `ingest_courses.py` for vector ingestion and `chat_terminal.py` for terminal chatbot testing.

## RAG Pipeline

The active vector source is `lau_catalog_rag.json`. Each record is normalized in `app/rag/ingest.py` into text containing course code, course name, course description, department code, and department name. Empty schedule fields are omitted from the embedded text.

Ingestion workflow:

```text
lau_catalog_rag.json
-> normalize records
-> Qwen text-embedding-v4 vectors
-> Chroma course_embeddings (local `.chroma` when Cloud credentials are unset)
```

Runtime retrieval workflow:

```text
user query
-> Qwen query embedding
-> Chroma vector search, 30-40 candidates
-> Qwen qwen3-rerank
-> best 10 courses
```

Rerank is mandatory. Returned courses may include `rerank_score`, `vector_relevance_score`, and `vector_rank`. Keep search focused on catalog semantics; do not add scheduling logic to RAG retrieval.

## Chatbot and Memory

`POST /chat` handles course discovery, descriptions, section lookup, and conflict checking. Do not add schedule-only fields such as `max_credits` or `completed_courses` to `ChatRequest`.

The agent in `app/agent/langchain_agent.py` tries the LangChain tool-choice path first and falls back to deterministic routing when the LLM fails. Current tools in `app/agent/tools.py`:

* `course_search_tool`
* `course_description_tool`
* `section_lookup_tool`
* `conflict_checker_tool`

Session memory is temporary and in-process. `AcademicAgent` keeps recent turns for conversational continuity. Terminal memory lasts until `scripts/chat_terminal.py` exits. API memory is keyed by `ChatRequest.session_id`, capped at 200 LRU sessions, and lost when FastAPI restarts. Use `/history` and `/reset` in terminal chat.

## Commands

```powershell
python -m venv .venv
.\.venv\Scripts\Activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

Validate and rebuild vectors:

```powershell
.\.venv\Scripts\python.exe -B scripts\ingest_courses.py --dry-run
.\.venv\Scripts\python.exe -B scripts\ingest_courses.py --reset --batch-size 10
```

Run terminal chat:

```powershell
.\.venv\Scripts\python.exe -B scripts\chat_terminal.py
```

Node server and frontend:

```powershell
npm install
npm run dev:full
```

## Testing and Verification

The `tests/` directory is currently absent. If tests are added, place them under `tests/` using `pytest` naming (`test_*.py`) and run them with:

```powershell
.\.venv\Scripts\python.exe -B -m pytest tests
```

Before handoff, run targeted syntax checks:

```powershell
.\.venv\Scripts\python.exe -B -m py_compile app\rag\retriever.py scripts\chat_terminal.py
```

For RAG changes, verify Chroma count and a real query:

```powershell
.\.venv\Scripts\python.exe -B -c "from app.rag.ingest import get_course_collection; c=get_course_collection(); print(c.name); print(c.count())"
.\.venv\Scripts\python.exe -B scripts\chat_terminal.py "What courses are related to robotics?"
```

Expected collection count is currently `2442`.

## Coding, PR, and Security Rules

Use Python type hints, four-space indentation, `snake_case` for functions/modules, and `PascalCase` for classes and Pydantic models. Keep RAG changes in `app/rag`, agent/tool changes in `app/agent`, and conflict-check utilities in `app/scheduler`.

Use short descriptive commit messages, e.g. `RAG and reranker updates`. PRs should summarize changed modules, verification commands, and environment changes.

Never commit `.env`, API keys, database credentials, `__pycache__`, `.venv`, or generated local artifacts. `.env` is gitignored; keep `.env.example` updated with variable names only. Database access in scripts must come from `DATABASE_URL`, never hard-coded credentials.
