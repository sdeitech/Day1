const ENV_INFO = {
  clinic: {
    title: "City Care Clinic",
    subtitle: "Ask to book, check or cancel a doctor's appointment",
    icon: "🩺",
    welcome: "Hi! I can book doctor appointments, check availability, or look up and cancel existing bookings.",
    suggestions: [
      "I need to see a dentist this week",
      "Which doctors are available tomorrow?",
      "Book me with a skin specialist",
      "Cancel my appointment",
    ],
    tab: "appointments",
  },
  florist: {
    title: "Bloom & Petal Florist",
    subtitle: "Order bouquets, arrangements and gifts for delivery",
    icon: "💐",
    welcome: "Hello! I can help you pick flowers, get a price quote, and place or track a delivery order.",
    suggestions: [
      "Send red roses to my mom on Friday",
      "What bouquets do you have under ₹1,000?",
      "I want something for a sympathy occasion",
      "Track my order",
    ],
    tab: "orders",
  },
  auto: {
    title: "Smart Booking Desk",
    subtitle: "One agent, two businesses: it works out which one you mean",
    icon: "✨",
    welcome: "I handle both City Care Clinic appointments and Bloom & Petal flower orders. Just tell me what you need.",
    suggestions: [
      "I want to book something for tomorrow",
      "My child has a fever, can we see someone today?",
      "Order a lily arrangement and a chocolate box",
      "Place an order",
    ],
    tab: "appointments",
  },
};

const $ = (s) => document.querySelector(s);
const els = {
  messages: $("#messages"),
  input: $("#input"),
  form: $("#composer"),
  send: $("#sendBtn"),
  suggestions: $("#suggestions"),
  toolList: $("#toolList"),
  toolCount: $("#toolCount"),
  panel: $("#panel"),
  panelBody: $("#panelBody"),
};

const state = {
  env: localStorage.getItem("env") || "clinic",
  sessionId: crypto.randomUUID(),
  meta: null,
  data: null,
  tab: "appointments",
  busy: false,
  seenIds: new Set(),
  toolCounts: {},
};

// ---------- helpers ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const time = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const inr = (n) => `₹${Number(n).toLocaleString("en-IN")}`;
const fmtDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

// Minimal, safe markdown: escape first, then bold/italic/code/lists/paragraphs.
function md(text) {
  const inline = (s) =>
    esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  const out = [];
  let list = null;
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const ul = line.match(/^\s*[-*•]\s+(.*)/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (ul || ol) {
      const tag = ul ? "ul" : "ol";
      if (list !== tag) { if (list) out.push(`</${list}>`); out.push(`<${tag}>`); list = tag; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
      continue;
    }
    if (list) { out.push(`</${list}>`); list = null; }
    if (!line.trim()) continue;
    const h = line.match(/^#{1,6}\s+(.*)/);
    out.push(h ? `<p><strong>${inline(h[1])}</strong></p>` : `<p>${inline(line)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join("");
}

// ---------- rendering ----------
function scrollDown() {
  els.messages.scrollTop = els.messages.scrollHeight;
}

function addMessage(role, html, extra = "") {
  document.querySelector(".welcome")?.remove();
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  const avatar = role === "user" ? "🙂" : ENV_INFO[state.env].icon;
  el.innerHTML = `
    <div class="avatar">${role === "error" ? "⚠️" : avatar}</div>
    <div class="bubble-wrap">
      ${extra}
      <div class="bubble">${html}</div>
      <div class="meta">${role === "user" ? "You" : "Agent"} · ${time()}</div>
    </div>`;
  els.messages.appendChild(el);
  scrollDown();
  return el;
}

function traceHtml(trace) {
  if (!trace?.length) return "";
  const chips = trace.map((t) => `<span class="chip ${t.ok ? "" : "err"}">${esc(t.tool)}</span>`).join("");
  const steps = trace
    .map(
      (t, i) => `
      <div class="step ${t.ok ? "" : "err"}">
        <div class="step-title">${i + 1}. ${esc(t.tool)} ${t.ok ? "✓" : "✕"}</div>
        <div class="lbl">Input</div><pre>${esc(JSON.stringify(t.input, null, 2))}</pre>
        <div class="lbl">${t.ok ? "Result" : "Error"}</div><pre>${esc(typeof t.output === "string" ? t.output : JSON.stringify(t.output, null, 2))}</pre>
      </div>`,
    )
    .join("");
  return `<details class="trace"><summary>Agent used ${trace.length} tool call${trace.length > 1 ? "s" : ""} ${chips}</summary><div class="trace-steps">${steps}</div></details>`;
}

function showWelcome() {
  const info = ENV_INFO[state.env];
  els.messages.innerHTML = `
    <div class="welcome">
      <div class="big">${info.icon}</div>
      <h2>${esc(info.title)}</h2>
      <p>${esc(info.welcome)}</p>
      <p style="font-size:13px">If anything is missing from your request, the agent asks you for it before it books.</p>
    </div>`;
}

function renderSuggestions(show = true) {
  els.suggestions.innerHTML = show
    ? ENV_INFO[state.env].suggestions.map((s) => `<button class="suggestion" type="button">${esc(s)}</button>`).join("")
    : "";
}

function renderTools() {
  const tools = state.meta?.environments[state.env]?.tools ?? [];
  els.toolCount.textContent = tools.length;
  els.toolList.innerHTML = tools
    .map((t) => `<li data-tool="${t}">${t}<span class="count">${state.toolCounts[t] ? `×${state.toolCounts[t]}` : ""}</span></li>`)
    .join("");
}

function flashTools(trace) {
  for (const t of trace) state.toolCounts[t.tool] = (state.toolCounts[t.tool] || 0) + 1;
  renderTools();
  for (const t of new Set(trace.map((x) => x.tool))) {
    const li = els.toolList.querySelector(`[data-tool="${t}"]`);
    if (li) { li.classList.add("flash"); setTimeout(() => li.classList.remove("flash"), 2000); }
  }
}

function setEnv(env) {
  state.env = env;
  localStorage.setItem("env", env);
  document.body.dataset.env = env;
  document.querySelectorAll(".env-card").forEach((c) => {
    c.classList.toggle("active", c.dataset.env === env);
    c.setAttribute("aria-checked", c.dataset.env === env);
  });
  $("#envTitle").textContent = ENV_INFO[env].title;
  $("#envSubtitle").textContent = ENV_INFO[env].subtitle;
  state.sessionId = crypto.randomUUID();
  state.toolCounts = {};
  showWelcome();
  renderSuggestions();
  renderTools();
  setTab(ENV_INFO[env].tab);
}

// ---------- data panel ----------
function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
  renderPanel();
}

function statusBadge(s) {
  return `<span class="status ${s}">${s}</span>`;
}

function renderPanel() {
  const d = state.data;
  if (!d) return;
  let html = "";
  const isNew = (id) => (state.seenIds.has(id) ? "" : "new");
  if (state.tab === "appointments") {
    html = d.appointments.length
      ? d.appointments
          .map(
            (a) => `<div class="card ${isNew(a.id + a.status)}">
              <div class="card-top"><span class="card-id">${esc(a.id)}</span>${statusBadge(a.status)}</div>
              <div class="title">${esc(a.patient_name)} → ${esc(a.doctor)}</div>
              <div class="sub">${fmtDate(a.date)} · ${esc(a.time)} · ${esc(a.specialty)} · ${inr(a.fee)}</div>
              <div class="sub">${esc(a.reason)}</div>
            </div>`,
          )
          .join("")
      : `<div class="empty">No appointments yet.<br/>Book one through the agent and it shows up here.</div>`;
  } else if (state.tab === "orders") {
    html = d.orders.length
      ? d.orders
          .map(
            (o) => `<div class="card ${isNew(o.id + o.status)}">
              <div class="card-top"><span class="card-id">${esc(o.id)}</span>${statusBadge(o.status)}</div>
              <div class="title">${esc(o.customer_name)} → ${esc(o.recipient_name)}</div>
              <div class="sub">${o.lines.map((l) => `${l.quantity}× ${esc(l.name)}`).join(", ")}</div>
              <div class="sub">Deliver ${fmtDate(o.delivery_date)} · ${esc(o.delivery_address)} · <strong>${inr(o.total)}</strong></div>
              ${o.card_message ? `<div class="sub">💌 “${esc(o.card_message)}”</div>` : ""}
            </div>`,
          )
          .join("")
      : `<div class="empty">No orders yet.<br/>Place one through the agent and it shows up here.</div>`;
  } else {
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    html =
      `<div class="group-title">Doctors</div>` +
      d.doctors.map((x) => `<div class="row"><span>${esc(x.name)}<br/><small style="color:var(--muted)">${esc(x.specialty)} · ${x.days.map((n) => days[n]).join(" ")}</small></span><span>${inr(x.fee)}</span></div>`).join("") +
      `<div class="group-title" style="margin-top:14px">Florist products</div>` +
      d.products.map((p) => `<div class="row"><span>${esc(p.name)}<br/><small style="color:var(--muted)">${esc(p.category)} · ${p.stock} in stock</small></span><span>${inr(p.price)}</span></div>`).join("");
  }
  els.panelBody.innerHTML = html;
  [...d.appointments, ...d.orders].forEach((x) => state.seenIds.add(x.id + x.status));
}

async function refreshData() {
  try {
    state.data = await (await fetch("/api/data")).json();
    renderPanel();
  } catch { /* ignore */ }
}

// ---------- chat ----------
async function send(text) {
  text = text.trim();
  if (!text || state.busy) return;
  state.busy = true;
  els.send.disabled = true;
  els.input.value = "";
  autoGrow();
  renderSuggestions(false);
  addMessage("user", md(text));

  const typing = document.createElement("div");
  typing.className = "msg bot typing";
  typing.innerHTML = `<div class="avatar">${ENV_INFO[state.env].icon}</div><div class="bubble"><span class="dots"><i></i><i></i><i></i></span> Thinking and checking the system…</div>`;
  els.messages.appendChild(typing);
  scrollDown();

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: state.sessionId, env: state.env, message: text }),
    });
    const body = await res.json();
    typing.remove();
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    addMessage("bot", md(body.reply), traceHtml(body.trace));
    if (body.trace?.length) {
      flashTools(body.trace);
      const wrote = body.trace.find((t) => t.ok && /^(book_|place_|cancel_)/.test(t.tool));
      if (wrote) setTab(wrote.tool.includes("appointment") ? "appointments" : "orders");
      await refreshData();
    }
  } catch (err) {
    typing.remove();
    addMessage("error", esc(err.message));
  } finally {
    state.busy = false;
    els.send.disabled = false;
    els.input.focus();
  }
}

function autoGrow() {
  els.input.style.height = "auto";
  els.input.style.height = `${Math.min(els.input.scrollHeight, 160)}px`;
}

// ---------- events ----------
els.form.addEventListener("submit", (e) => { e.preventDefault(); send(els.input.value); });
els.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(els.input.value); }
});
els.input.addEventListener("input", autoGrow);
els.suggestions.addEventListener("click", (e) => { if (e.target.matches(".suggestion")) send(e.target.textContent); });
document.querySelectorAll(".env-card").forEach((c) => c.addEventListener("click", () => c.dataset.env !== state.env && setEnv(c.dataset.env)));
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => setTab(t.dataset.tab)));
$("#togglePanel").addEventListener("click", () => els.panel.classList.toggle("open"));
$("#newChat").addEventListener("click", async () => {
  await fetch("/api/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: state.sessionId }) });
  setEnv(state.env);
});
$("#resetData").addEventListener("click", async () => {
  if (!confirm("Reset all demo appointments, orders and stock?")) return;
  await fetch("/api/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: state.sessionId, data: true }) });
  state.seenIds.clear();
  setEnv(state.env);
  refreshData();
});

// ---------- boot ----------
(async () => {
  try {
    state.meta = await (await fetch("/api/meta")).json();
    $("#modelName").textContent = `${state.meta.model} · tool use`;
  } catch { /* server down */ }
  await refreshData();
  setEnv(ENV_INFO[state.env] ? state.env : "clinic");
  els.input.focus();
})();
