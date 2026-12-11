from chat import Chat, WELCOME

def main(session_id: str = "user-1"):
    chat = Chat()
    print(WELCOME)
    while True:
        text = input("\nYou: ").strip()
        if text.lower() in ("quit", "exit"):
            break
        if not text:
            continue
        reply = chat.reply(session_id, text)
        for t in chat.last_tools.get(session_id, []):
            print(f"  [tool] {t['agent']}.{t['name']}({t['args']})")
        print("Agent:", reply)

if __name__ == "__main__":
    main()
