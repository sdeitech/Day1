// Minimal vanilla-JS client for the AI Order Booking Agent API. All text is rendered with textContent (no HTML injection).
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const els = {
    messages: $("messages"), form: $("chatForm"), input: $("messageInput"), send: $("sendBtn"), typing: $("typing"),
    error: $("errorBanner"), badge: $("providerBadge"), newChat: $("newChatBtn"), orderPanel: $("orderPanel"),
    orderActions: $("orderActions"), confirm: $("confirmBtn"), modify: $("modifyBtn"), confirmed: $("confirmedPanel"),
    sessionInfo: $("sessionInfo"), suggestions: $("suggestions")
  };

  const STORAGE_KEY = "orderAgent.sessionId";
  let sessionId = sessionStorage.getItem(STORAGE_KEY);
  let currentDraft = null;
  let awaitingConfirmation = false;
  let busy = false;
  const idempotencyKeys = {}; // one key per draft version, reused on retry

  const money = (amount, currency) =>
    currency === "INR"
      ? "₹" + Number(amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : Number(amount).toFixed(2) + " " + currency;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function showError(message) {
    els.error.textContent = message;
    els.error.hidden = !message;
  }

  function setBusy(value) {
    busy = value;
    els.typing.hidden = !value;
    els.send.disabled = value;
    els.confirm.disabled = value;
    els.modify.disabled = value;
  }

  function scrollToBottom() { els.messages.scrollTop = els.messages.scrollHeight; }

  function addMessage(role, text, meta, extraClass) {
    const bubble = el("div", `msg ${role}${extraClass ? " " + extraClass : ""}`, text);
    if (meta) bubble.appendChild(el("div", "meta", meta));
    els.messages.appendChild(bubble);
    scrollToBottom();
  }

  function addProductCards(products) {
    if (!products || products.length === 0) return;
    const grid = el("div", "cards");
    products.slice(0, 6).forEach((p) => {
      const card = el("div", "card");
      card.appendChild(el("div", "name", p.name));
      card.appendChild(el("div", "sku", `ID ${p.productId} · ${p.sku} · ${p.category}`));
      card.appendChild(el("div", "price", money(p.unitPrice, p.currency)));
      const inStock = p.isOrderable && p.availableQuantity > 0;
      card.appendChild(el("div", `stock ${inStock ? "ok" : "no"}`, inStock ? `${p.availableQuantity} in stock` : (p.isOrderable ? "Out of stock" : "Not available")));
      if (inStock) {
        const add = el("button", "btn btn-secondary btn-small", "Add 1 to order");
        add.type = "button";
        add.addEventListener("click", () => sendMessage(`I want 1 ${p.name}`));
        card.appendChild(add);
      }
      grid.appendChild(card);
    });
    els.messages.appendChild(grid);
    scrollToBottom();
  }

  function renderDraft(draft, awaiting) {
    currentDraft = draft;
    awaitingConfirmation = !!awaiting;
    els.orderPanel.replaceChildren();
    if (!draft) {
      els.orderPanel.appendChild(el("p", "muted", "No items yet. Tell the agent what you need."));
      els.orderActions.hidden = true;
      return;
    }

    els.orderPanel.appendChild(el("span", `status-pill${awaiting ? " awaiting" : ""}`, awaiting ? "Awaiting your confirmation" : `Draft · v${draft.version}`));
    const table = el("table");
    draft.lines.forEach((l) => {
      const tr = el("tr");
      tr.appendChild(el("td", "", `${l.quantity} × ${l.productName}`));
      tr.appendChild(el("td", "num", money(l.lineTotal, draft.currency)));
      table.appendChild(tr);
    });
    const row = (label, value, cls) => {
      const tr = el("tr", cls);
      tr.appendChild(el("td", "", label));
      tr.appendChild(el("td", "num", value));
      table.appendChild(tr);
    };
    row("Subtotal", money(draft.subtotal, draft.currency), "totals");
    if (draft.discountTotal > 0) row("Discounts", "−" + money(draft.discountTotal, draft.currency));
    row("GST", money(draft.taxAmount, draft.currency));
    row("Delivery", draft.deliveryCharge > 0 ? money(draft.deliveryCharge, draft.currency) : "Free");
    row("Grand total", money(draft.grandTotal, draft.currency), "grand");
    els.orderPanel.appendChild(table);

    const details = [];
    if (draft.customerName) details.push(`${draft.customerName}`);
    if (draft.customerEmail || draft.customerPhone) details.push([draft.customerEmail, draft.customerPhone].filter(Boolean).join(" · "));
    if (draft.deliveryAddress) {
      const a = draft.deliveryAddress;
      details.push([a.line1, a.line2, a.city, a.state, a.postalCode].filter(Boolean).join(", "));
    }
    if (details.length) els.orderPanel.appendChild(el("div", "details", details.join("\n"))).style.whiteSpace = "pre-line";
    if (draft.missingFields && draft.missingFields.length) {
      els.orderPanel.appendChild(el("div", "missing", "Still needed: " + draft.missingFields.join(", ")));
    }

    els.orderActions.hidden = false;
    els.confirm.hidden = !awaiting;
  }

  function renderConfirmed(order) {
    if (!order) return;
    els.confirmed.replaceChildren();
    els.confirmed.appendChild(el("strong", "", "✔ Order booked"));
    els.confirmed.appendChild(el("div", "", `Order number: ${order.orderNumber}`));
    els.confirmed.appendChild(el("div", "", `Status: ${order.status}`));
    els.confirmed.appendChild(el("div", "", `Total: ${money(order.grandTotal, order.currency)}`));
    if (order.wasAlreadyConfirmed) els.confirmed.appendChild(el("div", "muted", "(already booked earlier — no duplicate created)"));
    els.confirmed.hidden = false;
  }

  function renderProvider(p) {
    if (!p) return;
    els.badge.textContent = p.isMock ? "MOCK AI (no LLM)" : `${p.provider} · ${p.model}`;
    els.badge.className = "badge " + (p.isMock ? "mock" : "live");
    els.badge.title = p.description;
  }

  async function api(path, options = {}) {
    const response = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const message = body && (body.detail || body.title) ? `${body.detail || body.title}` : `Request failed (${response.status})`;
      const error = new Error(message);
      error.status = response.status;
      error.code = body && body.errorCode;
      throw error;
    }
    return body;
  }

  async function startSession() {
    const s = await api("/api/agent/session", { method: "POST" });
    sessionId = s.sessionId;
    sessionStorage.setItem(STORAGE_KEY, sessionId);
    renderProvider(s.aiProvider);
    els.sessionInfo.textContent = `Session: ${sessionId}`;
    addMessage("agent", "Hi! I'm your order booking assistant. Tell me what you'd like to buy — for example “2 Dell laptops and 1 wireless mouse”.");
  }

  async function restoreSession() {
    try {
      const state = await api(`/api/agent/session/${encodeURIComponent(sessionId)}`);
      els.sessionInfo.textContent = `Session: ${sessionId}`;
      state.history.forEach((t) => addMessage(t.role === "user" ? "user" : t.role === "system" ? "system" : "agent", t.content));
      renderDraft(state.draftOrder, !!state.pendingConfirmation);
      const health = await api("/health").catch(() => null);
      const ai = health && health.checks && health.checks["ai-provider"];
      if (ai) renderProvider({ isMock: ai.data.isMock, provider: ai.data.provider, model: ai.data.model, description: ai.description });
      if (state.history.length === 0) addMessage("agent", "Hi! What would you like to order today?");
    } catch (e) {
      if (e.status === 404) { sessionStorage.removeItem(STORAGE_KEY); await startSession(); } else throw e;
    }
  }

  async function sendMessage(text) {
    const message = (text || "").trim();
    if (!message || busy) return;
    showError("");
    addMessage("user", message);
    els.input.value = "";
    setBusy(true);
    try {
      const r = await api("/api/agent/chat", { method: "POST", body: JSON.stringify({ sessionId, message }) });
      if (r.sessionId !== sessionId) { sessionId = r.sessionId; sessionStorage.setItem(STORAGE_KEY, sessionId); }
      renderProvider(r.aiProvider);
      const tools = r.toolCalls.length ? ` · tools: ${r.toolCalls.map((t) => `${t.toolName} (${t.status})`).join(", ")}` : "";
      addMessage("agent", r.reply, `${r.executionStatus}${tools}`, r.executionStatus === "Blocked" ? "blocked" : "");
      addProductCards(r.products);
      if (r.warnings && r.warnings.length) addMessage("system", r.warnings.join("\n"));
      if (r.escalationRequired) addMessage("system", "This conversation may need a human agent.");
      renderDraft(r.draftOrder, r.awaitingConfirmation);
      if (r.confirmedOrder) renderConfirmed(r.confirmedOrder);
    } catch (e) {
      if (e.status === 404) {
        showError("Your session expired. A new conversation has been started.");
        sessionStorage.removeItem(STORAGE_KEY);
        await startSession();
      } else {
        showError(e.status === 429 ? "Too many messages — please wait a moment." : `Could not reach the agent: ${e.message}`);
      }
    } finally {
      setBusy(false);
      els.input.focus();
    }
  }

  async function confirmOrder() {
    if (!currentDraft || !awaitingConfirmation || busy) return;
    showError("");
    setBusy(true);
    const versionKey = `${currentDraft.orderId}:${currentDraft.version}`;
    idempotencyKeys[versionKey] = idempotencyKeys[versionKey] || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
    try {
      const r = await api(`/api/agent/session/${encodeURIComponent(sessionId)}/confirm`, {
        method: "POST",
        body: JSON.stringify({ draftOrderId: currentDraft.orderId, draftVersion: currentDraft.version, idempotencyKey: idempotencyKeys[versionKey] })
      });
      addMessage("system", r.message);
      renderConfirmed(r.order);
      renderDraft(null, false);
    } catch (e) {
      showError(`Order not placed: ${e.message}`);
      const state = await api(`/api/agent/session/${encodeURIComponent(sessionId)}`).catch(() => null);
      if (state) renderDraft(state.draftOrder, !!state.pendingConfirmation);
    } finally {
      setBusy(false);
    }
  }

  els.form.addEventListener("submit", (e) => { e.preventDefault(); sendMessage(els.input.value); });
  els.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(els.input.value); }
  });
  els.suggestions.addEventListener("click", (e) => { if (e.target.dataset.msg) sendMessage(e.target.dataset.msg); });
  els.confirm.addEventListener("click", confirmOrder);
  els.modify.addEventListener("click", () => {
    els.input.value = "";
    els.input.placeholder = "e.g. \"make it 1 Dell laptop\", \"remove the mouse\", or \"address: 5 Park Street, Kolkata, West Bengal 700016\"";
    els.input.focus();
  });
  els.newChat.addEventListener("click", async () => {
    sessionStorage.removeItem(STORAGE_KEY);
    els.messages.replaceChildren();
    els.confirmed.hidden = true;
    renderDraft(null, false);
    showError("");
    await startSession().catch((e) => showError(`Could not start a session: ${e.message}`));
  });

  (sessionId ? restoreSession() : startSession()).catch((e) => showError(`Could not start a session: ${e.message}`));
})();
