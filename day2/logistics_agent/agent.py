import os
import json
import logging

from dotenv import load_dotenv

from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from google.adk.models.llm_response import LlmResponse
from google.genai import types

from pydantic import ValidationError

from .schema import LogisticsExtractionResult
from .prompt import LOGISTICS_EXTRACTION_PROMPT
from .validator import validate_logistics_data

load_dotenv()

logger = logging.getLogger(__name__)


# ==========================================
# STEP 1: PROCESS AI OUTPUT
# ==========================================
def validate_ai_output(
    callback_context,
    llm_response: LlmResponse
) -> LlmResponse | None:

    # Ignore incomplete streaming responses
    if llm_response.partial:
        return None

    # Get AI response text
    parts = llm_response.content.parts if llm_response.content else []

    ai_text = "".join(
        part.text or "" for part in parts
    ).strip()

    if not ai_text:
        return None
    
    try:

        # ==================================
        # STEP 2: JSON PARSING
        # ==================================
        
        ai_output = json.loads(ai_text)
        logger.info("AI extraction completed")

        # ==================================
        # STEP 3: PYDANTIC VALIDATION
        # ==================================
        
        structured_data = (
            LogisticsExtractionResult.model_validate(ai_output)
        )
        
        logger.info("Pydantic validation passed")

        # Convert Pydantic object into dictionary
        validated_dict = structured_data.model_dump()


        # ==================================
        # STEP 4: BUSINESS VALIDATION
        # ==================================

        final_result = validate_logistics_data(
            validated_dict
        )

        logger.info(
            "Business validation: %s",
            final_result.get("validation_status")
        )

        # ==================================
        # STEP 5: RETURN FINAL RESULT
        # ==================================

        final_text = json.dumps(
            final_result,
            indent=2,
            ensure_ascii=False
        )

        return LlmResponse(
            content=types.Content(
                role="model",
                parts=[
                    types.Part(text=final_text)
                ]
            )
        )

    except json.JSONDecodeError as e:

        logger.exception("AI returned invalid JSON")

        error_result = {
            "validation_status": "invalid",
            "message": "AI response was not valid JSON.",
            "error": str(e)
        }

    except ValidationError as e:

        logger.exception("Pydantic validation failed")

        error_result = {
            "validation_status": "invalid",
            "message": "AI output did not match logistics schema.",
            "errors": e.errors()
        }


    except Exception as e:

        logger.exception("Unexpected validation error")

        error_result = {
            "validation_status": "invalid",
            "message": "Unexpected validation error.",
            "error": str(e)
        }

    # Return validation error to user
    return LlmResponse(
        content=types.Content(
            role="model",
            parts=[
                types.Part(
                    text=json.dumps(
                        error_result,
                        indent=2,
                        default=str
                    )
                )
            ]
        )
    )


# ==========================================
# STEP 6: CREATE LOGISTICS AGENT
# ==========================================

logistics_agent = Agent(
    name="logistics_agent",
    model=LiteLlm(
        model=os.getenv("OPENAI_MODEL"),
        api_key=os.getenv("OPENAI_API_KEY")
    ),
    description=(
        "Extracts and validates shipment information "
        "from customer emails, voice transcripts and free text."
    ),
    instruction=LOGISTICS_EXTRACTION_PROMPT,
    output_schema=LogisticsExtractionResult,
    after_model_callback=validate_ai_output,
)