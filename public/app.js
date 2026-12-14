const envSelect = document.getElementById("env-select");
const modeSelect = document.getElementById("mode-select");
const engineBadge = document.getElementById("engine-badge");
const suggestionsEl = document.getElementById("suggestions");
const chatLog = document.getElementById("chat-log");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const chatError = document.getElementById("chat-error");
const traceList = document.getElementById("trace-list");
const aptsTbody = document.getElementById("apts-tbody");
const ordersTbody = document.getElementById("orders-tbody");
const refTitle = document.getElementById("ref-title");
const refCards = document.getElementById("ref-cards");
const btnReset = document.getElementById("btn-reset");

const sessionId = `web-${Math.random().toString(36).slice(2, 10)}`;
let configData = null;

const PROMPTS = {
  clinical: [
    "List cardiology doctors and slots",
    "Book Dr. Meera Nair tomorrow at 10:00 AM for Priya Nair, +91 9820011223",
    "Look up APT-100201",
    "Reschedule APT-100201 to tomorrow at 15:00"
  ],
  flower_shop: [
    "Show bouquets under ₹1500",
    "Order 2 Classic Red Roses to 45 Park Street for tomorrow, Rohan Das +91 9811144556",
    "Look up ORD-500101",
    "Cancel ORD-500101"
  ]
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatChatHtml(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function appendMessage(role, text) {
  const div = document.createElement("div");
  div.className = `msg ${role === "user" ? "msg-user" : "msg-agent"}`;
  if (role === "user") {
    div.textContent = text;
  } else {
    div.innerHTML = formatChatHtml(text);
  }
  chatLog.appendChild(div);
  chatLog.scrollTop = chatLog.scrollHeight;
}

function renderSuggestions() {
  const env = envSelect.value;
  suggestionsEl.innerHTML = (PROMPTS[env] || [])
    .map((p) => `<button type="button" class="chip-btn">${escapeHtml(p)}</button>`)
    .join("");
}

function renderReference() {
  if (!configData) return;
  const env = envSelect.value;
  const biz = configData.businesses[env];
  if (env === "clinical") {
    refTitle.textContent = "Clinic Doctors & Open Slots";
    refCards.innerHTML = biz.providers
      .map(
        (p) => `
        <div class="ref-card">
          <strong>${escapeHtml(p.name)}</strong><br>
          <span>${escapeHtml(p.specialty)} (<code>${escapeHtml(p.id)}</code>)</span><br>
          <span class="placeholder-muted">Slots: ${escapeHtml(p.slots.join(", "))}</span>
        </div>`
      )
      .join("");
  } else {
    refTitle.textContent = "Petal & Stem Floral Catalog";
    refCards.innerHTML = biz.catalog
      .map(
        (c) => `
        <div class="ref-card">
          <strong>${escapeHtml(c.name)}</strong><br>
          <span>₹${c.price_inr} · Stock: ${c.stock} (<code>${escapeHtml(c.id)}</code>)</span>
        </div>`
      )
      .join("");
  }
}

function renderTrace(trace) {
  if (!Array.isArray(trace) || trace.length === 0) {
    traceList.innerHTML = `<li class="placeholder-muted">No trace steps recorded.</li>`;
    return;
  }
  traceList.innerHTML = trace
    .map((step) => {
      const tagClass = `tag-${escapeHtml(step.layer || "tool")}`;
      const details = step.args
        ? `args=${JSON.stringify(step.args)} -> ok=${step.result?.ok ?? ""}`
        : step.tools
          ? `tools=[${step.tools.join(", ")}]`
          : step.reason
            ? step.reason
            : step.result
              ? JSON.stringify(step.result)
              : step.model || "";
      return `
        <li class="trace-item">
          <span class="trace-tag ${tagClass}">${escapeHtml(step.layer)}</span>
          <strong>${escapeHtml(step.name)}</strong>
          <span class="placeholder-muted">${escapeHtml(details)}</span>
        </li>`;
    })
    .join("");
}

function statusClass(status) {
  const s = (status || "").toLowerCase();
  if (s === "cancelled") return "status-cancelled";
  if (s === "rescheduled" || s === "updated") return "status-rescheduled";
  return "status-confirmed";
}

async function refreshDashboard() {
  const res = await fetch("/api/dashboard");
  const data = await res.json();

  const apts = data.appointments || [];
  aptsTbody.innerHTML = apts.length
    ? apts
        .map(
          (a) => `
        <tr>
          <td><code>${escapeHtml(a.appointment_id)}</code></td>
          <td><strong>${escapeHtml(a.patient_name)}</strong><br><span class="placeholder-muted">${escapeHtml(a.contact_phone)}</span></td>
          <td>${escapeHtml(a.provider_name)}<br><span class="placeholder-muted">${escapeHtml(a.specialty)}</span></td>
          <td>${escapeHtml(a.date)} @ ${escapeHtml(a.time_slot)}</td>
          <td><span class="status-badge ${statusClass(a.status)}">${escapeHtml(a.status)}</span></td>
        </tr>`
        )
        .join("")
    : `<tr><td colspan="5" class="empty-cell">No appointments yet.</td></tr>`;

  const orders = data.orders || [];
  ordersTbody.innerHTML = orders.length
    ? orders
        .map(
          (o) => `
        <tr>
          <td><code>${escapeHtml(o.order_id)}</code></td>
          <td><strong>${escapeHtml(o.customer_name)}</strong><br><span class="placeholder-muted">${escapeHtml(o.contact_phone)}</span></td>
          <td>${escapeHtml(o.item_name)} × ${o.quantity}<br><span class="placeholder-muted">₹${o.total_inr}</span></td>
          <td>${escapeHtml(o.delivery_date)}<br><span class="placeholder-muted">${escapeHtml(o.delivery_address)}</span></td>
          <td><span class="status-badge ${statusClass(o.status)}">${escapeHtml(o.status)}</span></td>
        </tr>`
        )
        .join("")
    : `<tr><td colspan="5" class="empty-cell">No floral orders yet.</td></tr>`;
}

async function sendMessage(text) {
  if (!text.trim()) {
    chatError.textContent = "Please enter a message before sending.";
    chatError.hidden = false;
    return;
  }
  chatError.hidden = true;
  appendMessage("user", text);
  chatInput.value = "";
  engineBadge.textContent = "Thinking...";

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        environment: envSelect.value,
        mode: modeSelect.value,
        message: text
      })
    });
    const out = await res.json();
    appendMessage("agent", out.reply || "No reply.");
    renderTrace(out.trace);
    engineBadge.textContent = out.model ? `${out.engine_used} (${out.model})` : out.engine_used;
    await refreshDashboard();
  } catch (err) {
    appendMessage("agent", "Network error communicating with agent server.");
    engineBadge.textContent = "Error";
  }
}

suggestionsEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".chip-btn");
  if (btn) sendMessage(btn.textContent);
});

chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  sendMessage(chatInput.value);
});

envSelect.addEventListener("change", () => {
  renderSuggestions();
  renderReference();
  appendMessage("agent", `Switched active business environment to: ${envSelect.options[envSelect.selectedIndex].text}.`);
});

btnReset.addEventListener("click", async () => {
  await fetch("/api/reset", { method: "POST" });
  await refreshDashboard();
  appendMessage("agent", "Demo database reset to initial seeded state.");
});

async function init() {
  const cfgRes = await fetch("/api/config");
  configData = await cfgRes.json();
  envSelect.value = configData.default_environment || "clinical";
  renderSuggestions();
  renderReference();
  appendMessage("agent", "Hello! Ask me to check clinic doctors/appointments or switch to Petal & Stem Florist to browse & order bouquets.");
  await refreshDashboard();
}

init();
