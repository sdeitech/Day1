"""CLI chat: python main.py"""
import asyncio
from claude_agent_sdk import AssistantMessage, ClaudeSDKClient, TextBlock
from app.agent import build_options


async def main():
    async with ClaudeSDKClient(options=build_options()) as client:
        print("Booking agent ready. Type 'quit' to exit.")
        while (text := input("\nyou> ").strip()) not in ("quit", "exit"):
            await client.query(text)
            async for msg in client.receive_response():
                if isinstance(msg, AssistantMessage):
                    for b in msg.content:
                        if isinstance(b, TextBlock):
                            print(f"agent> {b.text}")


if __name__ == "__main__":
    asyncio.run(main())
