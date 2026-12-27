# Day 1: Gemini Terminal Chatbot

AI Training, Day 1. A small chatbot that runs in the terminal and talks to Google's Gemini API through the `google-genai` SDK. It uses a chat session, so the model remembers what was said earlier in the conversation.

## Requirements

- Python 3.9 or later
- A Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey)

## Setup

1. Create and activate a virtual environment:

   ```bash
   python3 -m venv venv
   source venv/bin/activate
   ```

2. Install the dependencies:

   ```bash
   pip install google-genai python-dotenv streamlit
   ```

3. Create a `.env` file in the project root with your API key:

   ```env
   GEMINI_API_KEY=your_api_key_here
   ```

   `.env` is listed in `.gitignore`. Never commit it.

## Usage

### Web UI

```bash
streamlit run app.py
```

This opens the chatbot at http://localhost:8501. Click **New chat** in the sidebar to clear the conversation.

### Terminal

```bash
python day1_llm.py
```

Example session:

```text
🤖 Chatbot ready! Type 'exit' to quit.

You: Hi, my name is Alex.
AI: Hello Alex! How can I help you today?

You: What's my name?
AI: Your name is Alex.

You: exit
Bye! 👋
```

- Type `exit` or `quit` to end the session.
- Empty input is ignored.

## How it works

- `load_dotenv()` reads `GEMINI_API_KEY` from `.env`.
- `genai.Client` connects to the Gemini API.
- `client.chats.create(model="gemini-3.5-flash-lite")` starts a chat session that keeps the conversation history.
- Each message is sent with `chat.send_message()`, and the reply text is printed.

To use a different model, change the `model` argument in [day1_llm.py](day1_llm.py), or `MODEL` in [app.py](app.py) for the web UI.

## Project structure

```text
.
├── app.py        # Web UI (Streamlit)
├── day1_llm.py   # Terminal chatbot
├── .env          # API key (not committed)
├── .gitignore
└── README.md
```
