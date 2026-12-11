import gradio as gr
from claude_agent_sdk import query
from agent import CONFIG, opts


def to_text(content):
    """Turn any Gradio message content into plain text."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for c in content:
            if isinstance(c, dict):
                parts.append(c.get("text", ""))
            else:
                parts.append(str(c))
        return " ".join(parts)
    return str(content or "")


def build_transcript(history):
    """Turn the earlier chat into text so the agent remembers it."""
    lines = []
    for turn in history or []:
        if isinstance(turn, dict):  # newer format: {"role": ..., "content": ...}
            who = "Customer" if turn.get("role") == "user" else "Assistant"
            lines.append(f"{who}: {to_text(turn.get('content'))}")
        else:  # older format: [user_message, assistant_message]
            user, bot = turn
            if user:
                lines.append(f"Customer: {to_text(user)}")
            if bot:
                lines.append(f"Assistant: {to_text(bot)}")
    return "\n".join(lines)


async def chat(message, history):
    prompt = (
        f"Conversation so far:\n{build_transcript(history)}\n\n"
        f"Customer: {to_text(message)}\n"
        "Reply as the assistant."
    )
    answer = ""
    try:
        async for m in query(prompt=prompt, options=opts):
            for block in getattr(m, "content", []) or []:
                if hasattr(block, "text"):
                    answer += block.text + "\n"
                    yield answer.strip()
    except Exception as e:
        yield f"Sorry, something went wrong: {e}"
        return
    if not answer:
        yield "Sorry, I didn't get a reply. Please try again."


demo = gr.ChatInterface(
    fn=chat,
    title=f"{CONFIG['name']} Booking Assistant",
    examples=["What services do you offer?", "Can I book an appointment tomorrow?"],
)

if __name__ == "__main__":
    demo.launch()