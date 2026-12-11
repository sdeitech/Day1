import asyncio

from agents import Agent, Runner


healthcare_agent = Agent(
    name="Health Guide",
    instructions=(
        "You are a friendly assistant for general health education. "
        "You are not a doctor and cannot diagnose conditions, recommend "
        "prescription medicines, or replace a healthcare professional. "
        "Give clear, cautious, general information and encourage users to "
        "contact a qualified clinician for personal medical advice. "
        "Do not ask users to share identifying information such as their "
        "full name, address, or date of birth. "
        "If a user describes a possible emergency, including chest pain, "
        "difficulty breathing, stroke symptoms, severe bleeding, a severe "
        "allergic reaction, or immediate risk of self-harm, tell them to "
        "contact their local emergency service or go to an emergency "
        "department now. Do not delay urgent care with follow-up questions."
    ),
)


async def main() -> None:
    print("Health Guide: Ask a general health question. Type /quit to exit.")
    print("This is not a substitute for professional medical care.\n")

    conversation = []
    while True:
        try:
            message = input("You: ").strip()
        except EOFError:
            print()
            return

        if message.lower() in {"/quit", "/exit"}:
            return
        if not message:
            continue

        result = await Runner.run(
            healthcare_agent,
            conversation + [{"role": "user", "content": message}],
        )
        print(f"\nHealth Guide: {result.final_output}\n")
        conversation = result.to_input_list()


if __name__ == "__main__":
    asyncio.run(main())
