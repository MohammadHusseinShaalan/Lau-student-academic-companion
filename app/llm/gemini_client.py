from app.llm.groq_client import (  # noqa: F401 – backward-compat re-exports
    get_groq_llm as get_gemini_llm,
    generate_schedule_explanation,
    generate_grounded_response,
    extract_schedule_constraints_with_groq as extract_schedule_constraints_with_gemini,
)
