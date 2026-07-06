from __future__ import annotations

from collections import OrderedDict

from fastapi import APIRouter

from app.agent.langchain_agent import AcademicAgent
from app.models.request_models import ChatRequest, SearchCoursesRequest
from app.models.response_models import ChatResponse, CourseResult, SearchCoursesResponse
from app.rag.retriever import retrieve_relevant_courses


MAX_ACTIVE_SESSIONS = 200

router = APIRouter()
agents: OrderedDict[str, AcademicAgent] = OrderedDict()


@router.get("/")
def root() -> dict[str, str]:
    return {"message": "LLM-Based Course Scheduler API"}


@router.post("/search-courses", response_model=SearchCoursesResponse)
def search_courses(request: SearchCoursesRequest) -> SearchCoursesResponse:
    courses = retrieve_relevant_courses(request.query, request.top_k, request.filters)
    return SearchCoursesResponse(
        query=request.query,
        results=[CourseResult(**course) for course in courses],
    )


@router.post("/chat", response_model=ChatResponse)
def chat(request: ChatRequest) -> ChatResponse:
    agent = _get_session_agent(request.session_id)
    if request.reset_memory:
        agent.reset_memory()
    result = agent.run(request.message)
    return ChatResponse(response=result["response"], data=result.get("data"))


def _get_session_agent(session_id: str) -> AcademicAgent:
    normalized = session_id.strip() or "default"
    if normalized in agents:
        agents.move_to_end(normalized)
        return agents[normalized]
    # Evict the least recently used session so in-process memory stays bounded.
    while len(agents) >= MAX_ACTIVE_SESSIONS:
        agents.popitem(last=False)
    agents[normalized] = AcademicAgent()
    return agents[normalized]
