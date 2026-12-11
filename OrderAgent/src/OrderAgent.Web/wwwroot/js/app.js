// Order Agent UI - plain JavaScript, no build step.
(() => {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const state = {
    conversationId: null,
    busy: false,
    knownOrderIds: new Set(),
    orderStatus: new Map(),
    orders: [],
    products: [],
  };

  const TOOL_LABELS = {
    search_products: "Searched products",
    get_order: "Looked up order",
    list_orders: "Listed orders",
    create_order: "Place order",
    cancel_order: "Cancel order",
  };

  const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

  // ------------------------------------------------------------------ API

  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...options,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.detail || data?.title || firstValidationError(data) || `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function firstValidationError(data) {
    const errors = data?.errors;
    if (!errors) return null;
    const first = Object.values(errors)[0];
    return Array.isArray(first) ? first[0] : null;
  }

  // ------------------------------------------------------------------ Rendering helpers

  const messages = $("#messages");

  function scrollToBottom() {
    requestAnimationFrame(() => { messages.scrollTop = messages.scrollHeight; });
  }

  /** Safe, tiny markdown: **bold**, `code`, "- " bullet lists, paragraphs. */
  function renderMarkdown(text) {
    const frag = document.createDocumentFragment();
    const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
    for (const block of blocks) {
      const lines = block.split("\n");
      const isList = lines.every((l) => /^\s*([-*•]|\d+\.)\s+/.test(l) || !l.trim());
      if (isList) {
        const ul = el("ul");
        lines.filter((l) => l.trim()).forEach((l) => {
          const li = el("li");
          appendInline(li, l.replace(/^\s*([-*•]|\d+\.)\s+/, ""));
          ul.appendChild(li);
        });
        frag.appendChild(ul);
      } else {
        const p = el("p");
        lines.forEach((l, i) => {
          if (i) p.appendChild(document.createElement("br"));
          appendInline(p, l);
        });
        frag.appendChild(p);
      }
    }
    return frag;
  }

  function appendInline(parent, text) {
    // Split on **bold** and `code`; everything goes in as text nodes (no innerHTML).
    const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith("**") && part.endsWith("**")) parent.appendChild(el("strong", null, part.slice(2, -2)));
      else if (part.startsWith("`") && part.endsWith("`")) parent.appendChild(el("code", null, part.slice(1, -1)));
      else parent.appendChild(document.createTextNode(part));
    }
  }

  function addMessage(role) {
    $("#welcome")?.remove();
    const msg = el("div", `msg ${role}`);
    msg.appendChild(el("div", "avatar", role === "user" ? "You" : "AI"));
    const body = el("div", "msg-body");
    msg.appendChild(body);
    messages.appendChild(msg);
    scrollToBottom();
    return body;
  }

  function addUserMessage(text) {
    addMessage("user").appendChild(el("div", "bubble", text));
  }

  function addTyping() {
    const body = addMessage("agent");
    const t = el("div", "bubble typing");
    const dots = el("span", "dots");
    dots.append(el("i"), el("i"), el("i"));
    t.append(dots, el("span", null, "Agent is working…"));
    body.appendChild(t);
    return body.parentElement;
  }

  function prettyJson(text) {
    try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
  }

  function argsPreview(input) {
    try {
      const obj = JSON.parse(input);
      return Object.entries(obj).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ");
    } catch { return input; }
  }

  function renderSteps(toolCalls) {
    const details = el("details", "steps");
    const n = toolCalls.length;
    details.appendChild(el("summary", null, `Used ${n} tool${n > 1 ? "s" : ""}: ${[...new Set(toolCalls.map((t) => TOOL_LABELS[t.tool] || t.tool))].join(" · ")}`));
    for (const call of toolCalls) {
      const step = el("div", "step");
      const head = el("div", "step-head");
      head.append(
        el("span", "step-name", TOOL_LABELS[call.tool] || call.tool),
        el("span", "step-args", argsPreview(call.input)),
        el("span", `tag ${call.isError ? "err" : "ok"}`, call.isError ? "error" : "ok"),
      );
      step.append(head, el("pre", null, prettyJson(call.result)));
      details.appendChild(step);
    }
    return details;
  }

  function renderAgentResponse(res, body) {
    if (res.toolCalls?.length) body.appendChild(renderSteps(res.toolCalls));

    if (res.reply) {
      const bubble = el("div", "bubble");
      bubble.appendChild(renderMarkdown(res.reply));
      body.appendChild(bubble);
    }

    if (res.status === "refused") {
      body.appendChild(el("div", "bubble note", "The agent declined this request."));
    } else if (res.status === "step_limit_reached" && !res.reply) {
      body.appendChild(el("div", "bubble note", "The agent stopped after too many steps. Try a simpler request."));
    }

    if (res.status === "awaiting_approval" && res.pendingActions?.length) {
      renderApprovals(res.pendingActions, body);
    }
    scrollToBottom();
  }

  function renderApprovals(actions, body) {
    const decisions = new Map();
    const cards = [];

    for (const action of actions) {
      const card = $("#tpl-approval").content.firstElementChild.cloneNode(true);
      card.querySelector(".approval-title").textContent = TOOL_LABELS[action.tool] || action.tool;
      card.querySelector(".approval-summary").textContent = action.summary;

      const decide = (approved) => {
        decisions.set(action.actionId, approved);
        card.classList.add(approved ? "approved" : "rejected");
        card.querySelector(".approval-state").textContent = approved ? "Approved" : "Rejected";
        if (decisions.size === actions.length) submitApprovals(decisions, cards);
      };
      card.querySelector(".approve").addEventListener("click", () => decide(true));
      card.querySelector(".reject").addEventListener("click", () => decide(false));

      cards.push(card);
      body.appendChild(card);
    }
    setComposerEnabled(false, "Approve or reject the action above to continue…");
    cards[0]?.querySelector(".approve")?.focus();
  }

  // ------------------------------------------------------------------ Chat flow

  async function sendMessage(text) {
    if (state.busy || !text.trim()) return;
    addUserMessage(text);
    await runAgentCall(() => api("/api/agent/chat", {
      method: "POST",
      body: { message: text, conversationId: state.conversationId },
    }));
  }

  async function submitApprovals(decisions, cards) {
    cards.forEach((c) => c.querySelectorAll("button").forEach((b) => (b.disabled = true)));
    await runAgentCall(() => api(`/api/agent/conversations/${encodeURIComponent(state.conversationId)}/approvals`, {
      method: "POST",
      body: { decisions: [...decisions].map(([actionId, approved]) => ({ actionId, approved })) },
    }));
  }

  async function runAgentCall(call) {
    state.busy = true;
    setComposerEnabled(false);
    const typing = addTyping();
    try {
      const res = await call();
      state.conversationId = res.conversationId;
      typing.remove();
      renderAgentResponse(res, addMessage("agent"));
      if (res.status !== "awaiting_approval") setComposerEnabled(true);
    } catch (err) {
      typing.remove();
      addMessage("agent").appendChild(el("div", "bubble error", err.message));
      if (err.status === 404) state.conversationId = null; // conversation expired: next message starts fresh
      setComposerEnabled(true);
    } finally {
      state.busy = false;
      refreshPanel();
    }
  }

  function newChat() {
    if (state.conversationId) {
      api(`/api/agent/conversations/${encodeURIComponent(state.conversationId)}`, { method: "DELETE" }).catch(() => {});
    }
    state.conversationId = null;
    messages.replaceChildren(welcomeTemplate.cloneNode(true));
    bindSuggestions();
    setComposerEnabled(true);
  }

  // ------------------------------------------------------------------ Composer

  const input = $("#input");
  const sendBtn = $("#send");
  const defaultPlaceholder = input.placeholder;

  function setComposerEnabled(enabled, placeholder) {
    input.disabled = !enabled;
    sendBtn.disabled = !enabled;
    input.placeholder = placeholder || defaultPlaceholder;
    if (enabled) input.focus();
  }

  function autoGrow() {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 160) + "px";
  }

  $("#composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    autoGrow();
    sendMessage(text);
  });

  input.addEventListener("input", autoGrow);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $("#composer").requestSubmit();
    }
  });

  const welcomeTemplate = $("#welcome").cloneNode(true);
  function bindSuggestions() {
    document.querySelectorAll(".suggestion").forEach((b) =>
      b.addEventListener("click", () => sendMessage(b.dataset.prompt)));
  }
  bindSuggestions();
  $("#new-chat").addEventListener("click", newChat);

  // ------------------------------------------------------------------ Side panel

  document.querySelectorAll(".tab").forEach((tab) =>
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => {
        t.classList.toggle("active", t === tab);
        t.setAttribute("aria-selected", t === tab);
      });
      $("#tab-orders").classList.toggle("hidden", tab.dataset.tab !== "orders");
      $("#tab-products").classList.toggle("hidden", tab.dataset.tab !== "products");
    }));

  $("#refresh").addEventListener("click", (e) => {
    const btn = e.currentTarget;
    btn.classList.remove("spin"); void btn.offsetWidth; btn.classList.add("spin");
    refreshPanel();
  });
  $("#orders-filter").addEventListener("input", renderOrders);
  $("#products-filter").addEventListener("input", renderProducts);

  async function refreshPanel() {
    try {
      const [orders, products] = await Promise.all([api("/api/orders"), api("/api/products")]);
      state.orders = orders;
      state.products = products;
      renderOrders();
      renderProducts();
    } catch (err) {
      console.error("Failed to load panel data", err);
    }
  }

  function renderOrders() {
    const q = $("#orders-filter").value.trim().toLowerCase();
    const list = $("#orders-list");
    const items = state.orders.filter((o) => !q || o.orderId.toLowerCase().includes(q) || o.customerId.toLowerCase().includes(q));
    $("#orders-count").textContent = state.orders.length;
    list.replaceChildren();
    if (!items.length) list.appendChild(el("div", "empty", "No orders"));

    const firstLoad = state.knownOrderIds.size === 0;
    for (const o of items) {
      const card = el("div", "card");
      const changed = !firstLoad && (!state.knownOrderIds.has(o.orderId) || state.orderStatus.get(o.orderId) !== o.status);
      if (changed) card.classList.add("flash");

      const top = el("div", "card-row");
      top.append(el("span", "card-id", o.orderId), el("span", `status-pill status-${o.status}`, o.status));
      const sub = el("div", "card-sub", `${o.customerId} · ${o.shippingAddress} · ${timeAgo(o.createdAtUtc)}`);
      const lines = el("div", "card-items", o.items.map((i) => `${i.quantity} × ${i.name}`).join(", "));
      const bottom = el("div", "card-row");
      bottom.append(el("span", "card-sub", `${o.items.reduce((s, i) => s + i.quantity, 0)} item(s)`), el("span", "card-total", inr.format(o.total)));
      card.append(top, sub, lines, bottom);
      list.appendChild(card);
    }
    state.orders.forEach((o) => { state.knownOrderIds.add(o.orderId); state.orderStatus.set(o.orderId, o.status); });
  }

  function renderProducts() {
    const q = $("#products-filter").value.trim().toLowerCase();
    const list = $("#products-list");
    const items = state.products.filter((p) => !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
    $("#products-count").textContent = state.products.length;
    list.replaceChildren();
    if (!items.length) list.appendChild(el("div", "empty", "No products"));

    for (const p of items) {
      const card = el("div", "card");
      const top = el("div", "card-row");
      const stockCls = p.stock === 0 ? "stock out" : p.stock < 5 ? "stock low" : "stock";
      top.append(el("span", "card-id", p.name), el("span", stockCls, p.stock === 0 ? "Out of stock" : `${p.stock} in stock`));
      const bottom = el("div", "card-row");
      bottom.append(el("span", "card-sub", p.sku), el("span", "card-total", inr.format(p.price)));
      card.append(top, bottom);
      list.appendChild(card);
    }
  }

  function timeAgo(iso) {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  }

  // ------------------------------------------------------------------ Startup

  async function loadInfo() {
    const status = $("#ai-status");
    try {
      const info = await api("/api/agent/info");
      $("#model-pill").textContent = info.model;
      status.classList.add("ok");
      status.querySelector(".label").textContent = info.mode === "local" ? "Ready · offline" : "Ready · Claude AI";
    } catch {
      status.classList.add("bad");
      status.querySelector(".label").textContent = "Server unreachable";
    }
  }

  loadInfo();
  refreshPanel();
  input.focus();
})();
