import os

from dotenv import load_dotenv

from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm


from .schema import ClinicalExtractionResult
from .prompt import CLINICAL_EXTRACTION_PROMPT
from .formatter import render_after_agent


load_dotenv()

clinical_agent = Agent(

    name="clinical_agent",

    model=LiteLlm(
        model=os.getenv("OPENAI_MODEL"),
        api_key=os.getenv("OPENAI_API_KEY")
    ),

    description=(
        "Extracts structured clinical information "
        "from doctor and nurse dictations."
    ),

    instruction=CLINICAL_EXTRACTION_PROMPT,

    output_schema=ClinicalExtractionResult,

    output_key="clinical_extraction",

    after_agent_callback=render_after_agent,

)