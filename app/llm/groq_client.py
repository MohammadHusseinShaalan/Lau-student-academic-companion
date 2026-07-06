from __future__ import annotations

from langchain_groq import ChatGroq

from app.config import settings


GROQ_MODEL = "meta-llama/llama-4-scout-17b-16e-instruct"


def get_groq_llm() -> ChatGroq:
    if not settings.groq_api_key:
        raise ValueError("GROQ_API_KEY is required.")
    return ChatGroq(
        model=GROQ_MODEL,
        groq_api_key=settings.groq_api_key,
        temperature=0.2,
    )
