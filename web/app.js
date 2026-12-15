const $ = (id) => document.getElementById(id);

const AGENTS = {
  "Triage Agent": { key: "triage", name: "Front desk", role: "Clinic appointments and flower orders" },
  "Clinic Agent": { key: "clinic", name: "CareWell Clinic", role: "Appointment assistant" },
  "Florist Agent": { key: "florist", name: "Bloom & Petal Florist", role: "Order assistant" },
};
const MODES = {
  auto: {
    agent: "Triage Agent", title: "What would you like to book?",
    text: "See a doctor at CareWell Clinic or send flowers from Bloom & Petal. Say what you need and the right assistant will pick it up.",
    suggestions: ["I have a toothache. Can I see someone this week?", "Send flowers for my mom's birthday tomorrow", "Track my flower order"],
  },
  clinic: {
    agent: "Clinic Agent", title: "Book a clinic appointment",
    text: "Describe the problem or name a doctor, and the assistant will check which times are free.",
    suggestions: ["What is the earliest appointment with a dentist?", "My child has a fever. Who should we see?", "Cancel my appointment"],
  },
  florist: {
    agent: "Florist Agent", title: "Order flowers for delivery",
    text: "Tell the assistant the occasion or the bouquet you want, and where it should go.",
    suggestions: ["Suggest something for an anniversary", "I'd like a red rose bouquet delivered tomorrow", "Track my flower order"],
  },
};

let runtime = "auto";
let chatId = null;
let busy = false;
let generation = 0; // changes on every new chat, so late replies to an old chat are dropped

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body && {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the server. Make sure server.py is running, then retry.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Something went wrong. Please retry.");
  return data;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Small Markdown subset (bold, lists, paragraphs), built from text nodes so replies can't inject HTML.
function inline(node, text) {
  text.split(/(\*\*.+?\*\*)/g).forEach((part) => {
    if (/^\*\*.+\*\*$/.test(part)) node.append(el("strong", "", part.slice(2, -2)));
    else if (part) node.append(part);
  });
}
function renderMarkdown(target, text) {
  let list = null, para = null;
  for (const line of text.split("\n")) {
    const item = line.match(/^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/);
    if (item) {
      const tag = item[1] ? "UL" : "OL";
      if (!list || list.tagName !== tag) {
        list = el(tag);
        if (item[2]) list.start = Number(item[2]);
        target.append(list);
      }
      const li = el("li");
      inline(li, item[3]);
      list.append(li);
      para = null;
    } else if (!line.trim()) {
      para = null;
    } else {
      list = null;
      if (para) para.append(el("br"));
      else target.append(para = el("p"));
      inline(para, line.replace(/^#+\s*/, ""));
    }
  }
}

function setAgent(agentName) {
  const agent = AGENTS[agentName] || AGENTS["Triage Agent"];
  document.body.dataset.agent = agent.key;
  $("agent-name").textContent = agent.name;
  $("agent-role").textContent = agent.role;
  return agent;
}

function add(node) {
  $("messages").append(node);
  $("scroll").scrollTop = $("scroll").scrollHeight;
  return node;
}

function syncSend() { $("send").disabled = busy || !$("input").value.trim(); }
function resizeInput() {
  $("input").style.height = "auto";
  $("input").style.height = $("input").scrollHeight + "px";
}
function closeMenu() {
  document.body.classList.remove("menu-open");
  $("menu").setAttribute("aria-expanded", "false");
}

function newChat() {
  generation++;
  chatId = null;
  busy = false;
  const mode = MODES[runtime];
  setAgent(mode.agent);
  $("messages").replaceChildren();
  $("welcome").hidden = false;
  $("welcome-title").textContent = mode.title;
  $("welcome-text").textContent = mode.text;
  $("suggestions").replaceChildren(...mode.suggestions.map((text) => {
    const button = el("button", "", text);
    button.type = "button";
    button.onclick = () => send(text);
    return button;
  }));
  $("doctors-section").hidden = runtime === "florist";
  $("products-section").hidden = runtime === "clinic";
  document.querySelector(`input[name=runtime][value=${runtime}]`).checked = true;
  syncSend();
}

async function send(text, isRetry = false) {
  if (busy || !text.trim()) return;
  const mine = generation;
  busy = true;
  syncSend();
  $("welcome").hidden = true;
  if (!isRetry) add(el("div", "msg user", text));
  const typing = add(el("div", "msg typing", "Working on it…"));
  try {
    if (!chatId) {
      const created = await api("/api/chats", { runtime });
      if (mine !== generation) return;
      chatId = created.chat_id;
    }
    const data = await api("/api/messages", { chat_id: chatId, message: text });
    if (mine !== generation) return;
    typing.remove();
    const bot = el("div", "msg bot");
    bot.append(el("div", "who", setAgent(data.agent).name));
    renderMarkdown(bot, data.reply);
    add(bot);
    loadCatalog(); // stock changes after an order
  } catch (err) {
    if (mine !== generation) return;
    typing.remove();
    const box = el("div", "msg error", err.message);
    const retry = el("button", "", "Retry");
    retry.type = "button";
    retry.onclick = () => { if (!busy) { box.remove(); send(text, true); } };
    box.append(retry);
    add(box);
  } finally {
    if (mine === generation) { busy = false; syncSend(); }
  }
}

function row(title, detail, price, out) {
  const li = el("li", out ? "out" : "");
  const left = el("div", "", title);
  left.append(el("small", "", detail));
  li.append(left, el("span", "price", "₹" + price.toLocaleString("en-IN")));
  return li;
}
async function loadCatalog() {
  try {
    const { doctors, products } = await api("/api/catalog");
    $("doctors").replaceChildren(...doctors.map((d) =>
      row(d.name, `${d.specialty}, ${d.start_hour}:00–${d.end_hour}:00\n${d.work_days.replaceAll(",", ", ")}`, d.fee)));
    $("products").replaceChildren(...products.map((p) =>
      row(p.name, p.stock ? `${p.stock} in stock` : "Out of stock", p.price, !p.stock)));
  } catch { /* the side list is optional; chat still reports server errors */ }
}

$("composer").onsubmit = (e) => {
  e.preventDefault();
  const text = $("input").value.trim();
  if (busy || !text) return;
  $("input").value = "";
  resizeInput();
  send(text);
};
$("input").oninput = () => { resizeInput(); syncSend(); };
$("input").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); }
};
$("new-chat").onclick = () => { newChat(); closeMenu(); $("input").focus(); };
document.querySelectorAll("input[name=runtime]").forEach((radio) => {
  radio.onchange = () => { runtime = radio.value; newChat(); };
});
$("menu").onclick = () => {
  const open = document.body.classList.toggle("menu-open");
  $("menu").setAttribute("aria-expanded", String(open));
};
$("scrim").onclick = closeMenu;
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

newChat();
loadCatalog();
api("/api/config").then((c) => {
  if (c.runtime !== runtime && !chatId && !busy) { runtime = c.runtime; newChat(); }
}).catch(() => {});
