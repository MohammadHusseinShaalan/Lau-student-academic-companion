from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class SearchCoursesRequest(BaseModel):
    query: str
    top_k: int = Field(default=10, ge=1, le=100)
    filters: dict[str, Any] | None = None


class ChatRequest(BaseModel):
    message: str
    session_id: str = Field(default="default", description="Temporary in-memory chat session identifier.")
    reset_memory: bool = Field(default=False, description="Clear this session's memory before handling the message.")
