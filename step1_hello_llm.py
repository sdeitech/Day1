"""
STEP 1 - Talk to an LLM (one request, one response)

Concept: An LLM is just an API. You send text in, you get text back.
This is no different from calling any REST API you've used as a full-stack dev.

Run:  python step1_hello_llm.py
"""

import anthropic
from dotenv import load_dotenv

load_dotenv()  # reads ANTHROPIC_API_KEY from the .env file

client = anthropic.Anthropic()  # picks up ANTHROPIC_API_KEY automatically

response = client.messages.create(
    model="claude-opus-5-5",
    max_tokens=2000,
    # The "system" prompt sets the model's role/behaviour for the whole conversation.
    system="You are a friendly tutor. Explain things simply, in 3-4 sentences.",
    # "messages" is the conversation so far. Here it's a single user message.
    messages=[
        {"role": "user", "content": "What is an AI agent, in simple words?"},
    ],
)

# response.content is a LIST of blocks (text, thinking, tool_use...). Print only the text.
for block in response.content:
    if block.type == "text":
        print(block.text)

# Useful to see: how many tokens (= cost) the call used.
print(f"\n[tokens] input={response.usage.input_tokens} output={response.usage.output_tokens}")
