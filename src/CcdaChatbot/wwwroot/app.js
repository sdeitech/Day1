"use strict";

const $ = (id) => document.getElementById(id);
const els = {
    provider: $("provider"), dropzone: $("dropzone"), file: $("file"), uploadStatus: $("upload-status"),
    patientCard: $("patient-card"), patientName: $("patient-name"), patientFacts: $("patient-facts"),
    sections: $("sections"), newChat: $("new-chat"), messages: $("messages"), suggestions: $("suggestions"),
    form: $("ask"), question: $("question"), send: $("send"),
};

const SUGGESTED = [
    "What does this patient need attention for?",
    "What medications are they taking?",
    "Do they have any allergies?",
    "Summarize their active problems",
    "Any abnormal lab results?",
];

let sessionId = null;
let busy = false;

// ---- Provider badge -----------------------------------------------------------------

fetch("/api/config")
    .then((r) => r.json())
    .then((c) => { els.provider.textContent = `${c.provider} · ${c.model}`; })
    .catch(() => { els.provider.textContent = "AI provider unknown"; });

// ---- Upload -------------------------------------------------------------------------

els.file.addEventListener("change", () => {
    if (els.file.files.length) upload(els.file.files[0]);
});
["dragenter", "dragover"].forEach((type) => els.dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    els.dropzone.classList.add("over");
}));
["dragleave", "drop"].forEach((type) => els.dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    els.dropzone.classList.remove("over");
}));
els.dropzone.addEventListener("drop", (e) => {
    if (e.dataTransfer.files.length) upload(e.dataTransfer.files[0]);
});

async function upload(file) {
    setStatus(`Reading ${file.name}…`);
    const body = new FormData();
    body.append("file", file);
    try {
        const res = await fetch("/api/sessions", { method: "POST", body });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
        await endSession();
        startSession(data, file.name);
    } catch (err) {
        setStatus(err.message, true);
    } finally {
        els.file.value = "";
    }
}

function startSession(data, fileName) {
    sessionId = data.sessionId;
    setStatus(`Loaded ${fileName}`);

    const p = data.patient;
    els.patientName.textContent = p.name;
    els.patientFacts.replaceChildren();
    [["Born", p.birthDate], ["Sex", p.gender], ["Language", p.language], ["Document", data.document.title],
     ["Dated", data.document.documentDate], ["From", data.document.organization]]
        .filter(([, v]) => v)
        .forEach(([k, v]) => els.patientFacts.append(el("dt", k), el("dd", v)));

    els.sections.replaceChildren(...data.sections.map((s) => {
        const li = el("li", s.title);
        li.title = `${s.key}: ${s.lines ? `${s.lines} line(s)` : "empty"}`;
        if (!s.lines) li.classList.add("empty-section");
        return li;
    }));
    els.patientCard.hidden = false;

    els.messages.replaceChildren();
    addBot({ text: `I've loaded the C-CDA for **${p.name}**. Ask me anything about it.`, toolCalls: [] });
    els.suggestions.replaceChildren(...SUGGESTED.map((q) => {
        const b = el("button", q);
        b.type = "button";
        b.addEventListener("click", () => ask(q));
        return b;
    }));
    els.suggestions.hidden = false;
    setInputEnabled(true);
    els.question.focus();
}

els.newChat.addEventListener("click", async () => {
    await endSession();
    els.patientCard.hidden = true;
    els.suggestions.hidden = true;
    setInputEnabled(false);
    setStatus("");
    els.messages.replaceChildren(el("div", "Upload a C-CDA to start a new chat.", "empty"));
    els.file.click();
});

async function endSession() {
    if (!sessionId) return;
    const id = sessionId;
    sessionId = null;
    try { await fetch(`/api/sessions/${id}`, { method: "DELETE" }); } catch { /* it expires on its own */ }
}

// ---- Chat ---------------------------------------------------------------------------

els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    ask(els.question.value);
});
els.question.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        ask(els.question.value);
    }
});
els.question.addEventListener("input", autoGrow);

async function ask(text) {
    const question = text.trim();
    if (!question || !sessionId || busy) return;
    busy = true;
    setInputEnabled(false);
    els.suggestions.hidden = true;
    els.question.value = "";
    autoGrow();

    addUser(question);
    const typing = addTyping();
    try {
        const res = await fetch(`/api/sessions/${sessionId}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: question }),
        });
        const data = await res.json().catch(() => ({}));
        typing.remove();
        if (!res.ok) addError(data.error || `Request failed (${res.status})`, data.hint);
        else addBot(data);
    } catch (err) {
        typing.remove();
        addError(`Couldn't reach the server: ${err.message}`);
    } finally {
        busy = false;
        setInputEnabled(!!sessionId);
        els.question.focus();
    }
}

function addUser(text) {
    scrollIn(el("div", text, "msg user"));
}

function addBot(reply) {
    const msg = el("div", null, "msg bot");
    const bubble = el("div", null, "bubble");
    bubble.innerHTML = renderMarkdown(reply.text || "");
    msg.append(bubble);

    if (reply.notice) msg.append(el("div", reply.notice, "notice"));

    const calls = reply.toolCalls || [];
    if (calls.length) {
        const steps = el("details", null, "steps");
        steps.append(el("summary", `Looked up ${calls.length} thing${calls.length === 1 ? "" : "s"} in the C-CDA`));
        const list = el("ol");
        calls.forEach((c) => {
            const li = el("li");
            li.append(el("code", `${c.name}(${formatArgs(c.arguments)})`));
            list.append(li);
        });
        steps.append(list);
        msg.append(steps);
    }
    scrollIn(msg);
}

function addError(message, hint) {
    const msg = el("div", null, "msg bot error");
    msg.append(el("div", message, "bubble"));
    if (hint) msg.append(el("div", hint, "hint"));
    scrollIn(msg);
}

function addTyping() {
    const msg = el("div", null, "msg bot");
    const bubble = el("div", null, "bubble typing");
    bubble.append(el("span"), el("span"), el("span"));
    bubble.setAttribute("aria-label", "The assistant is looking through the C-CDA");
    msg.append(bubble);
    scrollIn(msg);
    return msg;
}

// ---- Helpers ------------------------------------------------------------------------

function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
}

function scrollIn(node) {
    els.messages.append(node);
    els.messages.scrollTop = els.messages.scrollHeight;
}

function setStatus(text, isError = false) {
    els.uploadStatus.textContent = text;
    els.uploadStatus.classList.toggle("error", isError);
}

function setInputEnabled(on) {
    els.question.disabled = !on;
    els.send.disabled = !on;
    els.question.placeholder = on ? "Ask about the C-CDA…  (Enter to send, Shift+Enter for a new line)" : "Upload a C-CDA first";
}

function autoGrow() {
    els.question.style.height = "auto";
    els.question.style.height = `${Math.min(els.question.scrollHeight, 140)}px`;
}

function formatArgs(json) {
    if (!json) return "";
    try {
        return Object.values(JSON.parse(json)).map((v) => JSON.stringify(v)).join(", ");
    } catch {
        return json;
    }
}

function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Just enough Markdown for chat answers: paragraphs, bullet and numbered lists, bold. Escapes first. */
function renderMarkdown(text) {
    const inline = (s) => escapeHtml(s)
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/`([^`]+)`/g, "<code>$1</code>");
    const out = [];
    let list = null;
    for (const raw of text.split("\n")) {
        const line = raw.trim();
        const item = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
        if (item) {
            if (!list) { list = []; out.push(list); }
            list.push(`<li>${inline(item[1])}</li>`);
            continue;
        }
        list = null;
        if (line) out.push(`<p>${inline(line.replace(/^#+\s*/, ""))}</p>`);
    }
    return out.map((block) => Array.isArray(block) ? `<ul>${block.join("")}</ul>` : block).join("");
}
