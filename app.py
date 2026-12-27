import os

import streamlit as st
from dotenv import load_dotenv
from google import genai

MODEL = "gemini-3.5-flash-lite"

load_dotenv()
st.set_page_config(page_title="Gemini Chatbot", page_icon="🤖")

api_key = os.getenv("GEMINI_API_KEY")
if not api_key:
    st.error("GEMINI_API_KEY is missing. Add it to your .env file and restart.")
    st.stop()


def new_chat():
    st.session_state.chat = st.session_state.client.chats.create(model=MODEL)
    st.session_state.messages = []


# Streamlit reruns this file on every interaction, so keep the chat in session_state
if "chat" not in st.session_state:
    st.session_state.client = genai.Client(api_key=api_key)
    new_chat()
print(st.session_state.chat, "lkkk")
st.title("🤖 Gemini Chatbot")
st.sidebar.button("New chat", on_click=new_chat, use_container_width=True)

for message in st.session_state.messages:
    with st.chat_message(message["role"]):
        st.markdown(message["text"])

prompt = st.chat_input("Type your message...")
if prompt and prompt.strip():
    with st.chat_message("user"):
        st.markdown(prompt)
    st.session_state.messages.append({"role": "user", "text": prompt})

    with st.chat_message("assistant"):
        try:
            with st.spinner("Thinking..."):
                reply = st.session_state.chat.send_message(prompt)
            text = reply.text or "_No text in the reply._"
            st.markdown(text)
            st.session_state.messages.append({"role": "assistant", "text": text})
        except Exception as error:
            st.error(f"Something went wrong: {error}")
