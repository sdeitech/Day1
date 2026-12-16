const messagesElement = document.querySelector("#chat-messages");
const form = document.querySelector("#message-form");
const input = document.querySelector("#message-input");
const sendButton = document.querySelector("#send-button");
const summaryElement = document.querySelector("#appointment-summary");
const actionsElement = document.querySelector("#booking-actions");
const confirmButton = document.querySelector("#confirm-button");
const editButton = document.querySelector("#edit-button");

let conversationId = null;
let busy = false;

function addMessage(text, kind = "assistant") {
  const message = document.createElement("div");
  message.className = `message ${kind === "user" ? "user" : ""}`.trim();
  message.textContent = text;
  messagesElement.append(message);
  messagesElement.scrollTop = messagesElement.scrollHeight;
}

function renderSummary(summary) {
  if (!summary) return;
  summaryElement.replaceChildren();
  for (const [label, value] of Object.entries(summary)) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = value;
    row.append(term, detail);
    summaryElement.append(row);
  }
}

function applyResponse(data) {
  if (data.message) addMessage(data.message);
  renderSummary(data.summary);
  const needsConfirmation = data.stage === "confirmation";
  actionsElement.hidden = !needsConfirmation;
  if (data.stage === "booked") {
    confirmButton.disabled = true;
    confirmButton.textContent = "Appointment confirmed";
    editButton.hidden = true;
  }
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

async function sendMessage(text) {
  if (!conversationId || busy) return;
  busy = true;
  sendButton.disabled = true;
  try {
    const data = await requestJson(`/api/conversations/${conversationId}/messages`, {
      method: "POST",
      body: JSON.stringify({ message: text }),
    });
    applyResponse(data);
  } catch (error) {
    addMessage(error.message);
  } finally {
    busy = false;
    sendButton.disabled = false;
    input.focus();
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || busy) return;
  addMessage(text, "user");
  input.value = "";
  await sendMessage(text);
});

confirmButton.addEventListener("click", async () => {
  if (busy) return;
  busy = true;
  confirmButton.disabled = true;
  try {
    const data = await requestJson(`/api/conversations/${conversationId}/confirm`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    applyResponse(data);
  } catch (error) {
    addMessage(error.message);
  } finally {
    busy = false;
    confirmButton.disabled = false;
  }
});

editButton.addEventListener("click", async () => {
  try {
    applyResponse(await requestJson(`/api/conversations/${conversationId}/edit`, {
      method: "POST",
      body: JSON.stringify({}),
    }));
    input.focus();
  } catch (error) {
    addMessage(error.message);
  }
});

async function initialize() {
  try {
    const data = await requestJson("/api/conversations", { method: "POST", body: "{}" });
    conversationId = data.conversation_id;
    applyResponse(data);
    input.focus();
  } catch (error) {
    addMessage(`We couldn't start a conversation: ${error.message}`);
    sendButton.disabled = true;
  }
}

initialize();
