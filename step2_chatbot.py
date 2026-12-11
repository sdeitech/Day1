"""
STEP 2 - A chatbot with memory

Concept: The LLM API is STATELESS - it remembers nothing between calls.
"Memory" is just you sending the whole conversation history every time.
Think of it like a REST API where the client must send all the state on every request.

Run:  python step2_chatbot.py      (type 'exit' to quit)
"""

import anthropic
from dotenv import load_dotenv

load_dotenv()
client = anthropic.Anthropic()

history = []  # the conversation memory lives here, in YOUR code

print("Chatbot ready. Try: 'My name is Sukhdev' then later 'What is my name?'. Type 'exit' to quit.\n")

while True:
    user_input = input("You: ").strip()
    if user_input.lower() in ("exit", "quit"):
        break
    if not user_input:
        continue

    history.append({"role": "user", "content": user_input})

    response = client.messages.create(
        model="claude-opus-5-5",
        max_tokens=2000,
        system="You are a helpful, concise assistant.",
        messages=history,  # send EVERYTHING so far
    )

    reply = "".join(b.text for b in response.content if b.type == "text")
    print(f"Bot: {reply}\n")

    # Save the assistant's reply too, so the next call includes it.
    history.append({"role": "assistant", "content": response.content})
