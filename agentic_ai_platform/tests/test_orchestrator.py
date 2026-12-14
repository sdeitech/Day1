from .conftest import ir


def test_weather_flow_with_clarification(chat, fake_llm):
    fake_llm.queue(ir("weather_information"))
    r1 = chat("What's the weather like?")
    assert r1["execution_status"] == "clarification_required"
    assert "city" in r1["response"].lower()

    fake_llm.queue(ir("weather_information", cont=True, location="Chandigarh"))
    r2 = chat("Chandigarh", r1["conversation_id"])
    assert r2["execution_status"] == "completed"
    assert r2["tool_used"] == "weather_current"
    assert r2["data"]["temperature_c"] == 21.5
    assert r2["sources"][0]["provider"] == "open-meteo"
    # Fixed template, not LLM text: the answer is built only from the retrieved data
    assert r2["response"].startswith("Right now in Chandigarh, Punjab, India: 21.5°C (feels like 20.9°C), mainly clear.")
    assert "observed 11 Dec, 12:00 PM local time" in r2["response"]
    assert not fake_llm.text_calls


def test_weather_unknown_location_reasks(chat, fake_llm):
    fake_llm.queue(ir("weather_information", location="Atlantisx"))
    r = chat("weather in Atlantisx")
    assert r["execution_status"] == "clarification_required"
    assert "couldn't find" in r["response"]


def test_currency_uses_template_when_llm_summary_fails(chat, fake_llm, monkeypatch):
    fake_llm.queue(ir("currency_exchange", base="USD", target="INR", amount="100"))

    def boom(*a, **k):
        from app.llm.base_provider import LLMError
        raise LLMError("down")

    monkeypatch.setattr(fake_llm, "generate_text", boom)
    r = chat("convert 100 dollars to rupees")
    assert r["execution_status"] == "completed"
    assert "8,450.00 INR" in r["response"]


def test_llm_outage_returns_failed_not_crash(chat, fake_llm):
    fake_llm.fail = True
    r = chat("hello")
    assert r["success"] is False and r["execution_status"] == "failed"


def test_general_question_answered_by_llm(chat, fake_llm):
    fake_llm.queue(ir("general_question"))
    r = chat("What is the capital of France?")
    assert r["execution_status"] == "completed" and r["response"] == "FAKE ANSWER"


def test_conversation_state_retrievable(client, chat, fake_llm):
    fake_llm.queue(ir("weather_information"))
    r = chat("weather?")
    got = client.get(f"/api/v1/conversations/{r['conversation_id']}?user_id=user_1").get_json()
    assert got["active_task"]["intent"] == "weather_information"
    assert [m["role"] for m in got["conversation"]["messages"]] == ["user", "assistant"]



# ---------------- general questions

def test_general_question_answered_by_llm(chat, fake_llm):
    fake_llm.queue(ir("general_question"))
    r = chat("Explain recursion")
    assert r["execution_status"] == "completed"
    assert r["tool_used"] is None and r["response"] == "FAKE ANSWER" and r["sources"] == []


def test_general_question_llm_failure_is_graceful(chat, fake_llm):
    fake_llm.queue(ir("general_question"))
    fake_llm.fail_text = True
    r = chat("Explain recursion")
    assert r["execution_status"] == "failed" and "couldn't generate an answer" in r["response"]


def test_side_question_during_booking_keeps_booking_open(chat, fake_llm):
    fake_llm.queue(ir("restaurant_booking", city="Chandigarh"))
    r = chat("book a table in Chandigarh")
    fake_llm.queue(ir("general_question"))
    r = chat("what is a good dessert to order?", r["conversation_id"])
    assert r["response"].startswith("FAKE ANSWER") and "continue with a restaurant table" in r["response"]


# ---------------- news (Phase 2)

def test_news_headlines_with_article_sources(chat, fake_llm):
    fake_llm.queue(ir("news_information"))
    r = chat("What's in the news today?")
    assert r["execution_status"] == "completed" and r["tool_used"] == "news_latest"
    assert [s["url"] for s in r["sources"] if "url" in s] == ["https://example.com/a", "https://example.com/b"]


def test_news_without_key_says_not_set_up(app, client, fake_llm):
    app.extensions["agent"].registry.get("news_latest").client.api_key = ""
    fake_llm.queue(ir("news_information", topic="cricket"))
    r = client.post("/api/v1/agent/chat", json={"user_id": "u", "message": "cricket news"}).get_json()
    assert r["execution_status"] == "failed" and "isn't set up" in r["response"]


# ---------------- future modules (Phase 6) are recognised, not faked

def test_hotel_request_is_recognised_but_not_available(chat, fake_llm):
    fake_llm.queue(ir("hotel_booking", city="Goa"))
    r = chat("book me a hotel in Goa")
    assert r["intent"] == "hotel_booking" and r["task_id"] is None
    assert "isn't available yet" in r["response"] and "restaurant" in r["response"]


def test_task_state_tracks_category_and_next_action(client, chat, fake_llm):
    fake_llm.queue(ir("restaurant_booking", city="Chandigarh"))
    r = chat("book a table in Chandigarh")
    task = client.get(f"/api/v1/agent/status/{r['task_id']}?user_id=user_1").get_json()["task"]
    assert task["category"] == "booking" and task["next_action"] == "user_provides_details"


# ---------------- determinism

def test_live_data_answers_are_identical_on_repeat(chat, fake_llm):
    answers = set()
    for _ in range(3):
        fake_llm.queue(ir("currency_exchange", base="USD", target="INR", amount="250"))
        answers.add(chat("convert 250 dollars to rupees")["response"])
        fake_llm.queue(ir("weather_information", location="Chandigarh"))
        answers.add(chat("weather in Chandigarh")["response"])
        fake_llm.queue(ir("news_information"))
        answers.add(chat("latest news")["response"])
    assert len(answers) == 3  # one fixed answer per question
    assert "250 USD = 21,125.00 INR" in "".join(answers)
    assert not fake_llm.text_calls  # no LLM wording involved


def test_openai_requests_pin_temperature_and_seed():
    import httpx2
    from app.llm.openai_provider import OpenAIProvider
    sent = []

    def handler(req):
        import json
        sent.append(json.loads(req.content))
        return httpx2.Response(200, json={"id": "x", "object": "chat.completion", "created": 0, "model": "m",
                                          "choices": [{"index": 0, "finish_reason": "stop",
                                                       "message": {"role": "assistant", "content": "hi"}}]})

    p = OpenAIProvider("gpt-5.4-mini", api_key="test", reasoning_effort="none", temperature=0.0, seed=42)
    p.client = p.client.with_options(http_client=httpx2.Client(transport=httpx2.MockTransport(handler)))
    p.generate_text("sys", [{"role": "user", "content": "q"}])
    assert sent[0]["temperature"] == 0 and sent[0]["seed"] == 42 and sent[0]["reasoning_effort"] == "none"


def test_same_general_question_gets_same_answer(chat, fake_llm):
    fake_llm.queue(ir("general_question"))
    fake_llm.text = "first sample"
    a = chat("Explain recursion")
    fake_llm.queue(ir("general_question"))
    fake_llm.text = "a different sample"  # the model would word it differently this time
    b = chat("Explain recursion")
    assert a["response"] == b["response"] == "first sample"
    assert len(fake_llm.text_calls) == 1
