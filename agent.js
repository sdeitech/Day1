// General-purpose AI agent using Google Gemini (free tier) via its OpenAI-compatible API.
// Node.js, no npm install needed; works on Node 14+.
//
// Key: put GEMINI_API_KEY=... in a file named .env next to this script, or set $env:GEMINI_API_KEY.
// Optional: GEMINI_MODEL, BASE_URL (any OpenAI-compatible API) with API_KEY / MODEL.
//
// Tools: get_time, calculator, web_search, fetch_url, read_file, list_files,
//        write_file* , run_command* , remember, recall      (* asks you to confirm first)
const http = require("http");
const https = require("https");
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { exec } = require("child_process");

// ---- load .env (simple KEY=VALUE lines) without overriding real env vars
try {
  fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/).forEach((l) => {
    const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  });
} catch (e) { /* no .env, fine */ }

const API_KEY = process.env.GEMINI_API_KEY || process.env.API_KEY || "AIzaSyCSCms-v0qmQsy6xKaRUS2vgjqoPpInpuQ";
const HOST = process.env.BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai";
const MODEL = process.env.GEMINI_MODEL || process.env.MODEL || "gemini-2.5-flash";
const MEMORY_FILE = path.join(__dirname, "memory.json");
const MAX_ROUNDS = 10;

const SYSTEM_PROMPT =
  "You are a capable general-purpose assistant agent running in the user's terminal on " +
  os.platform() + ". Current directory: " + process.cwd() + ". " +
  "Answer questions, research the web, work with files, run commands, and do math. " +
  "Use tools when they help: web_search + fetch_url for anything current or unknown, " +
  "read_file/list_files/write_file for files, run_command for shell tasks, remember/recall for facts " +
  "the user wants kept across sessions. Don't guess when a tool can check. Be concise, and say " +
  "plainly when a tool failed or the user declined an action.";

// ---------------------------------------------------------------- helpers
let rl; // readline interface, set in main()
const confirm = (q) => new Promise((res) => rl.question(`  ? ${q} [y/N] `, (a) => res(/^y(es)?$/i.test(a.trim()))));

function httpGet(url, redirects) {
  redirects = redirects === undefined ? 5 : redirects;
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.get(u, { headers: { "User-Agent": "Mozilla/5.0 (compatible; SimpleAgent/1.0)" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(httpGet(new URL(res.headers.location, u).toString(), redirects - 1));
      }
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { if (data.length < 800000) data += c; });
      res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    req.setTimeout(20000, () => req.destroy(new Error("timed out")));
    req.on("error", reject);
  });
}

const htmlToText = (h) =>
  h.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ").trim();

const loadMemory = () => { try { return JSON.parse(fs.readFileSync(MEMORY_FILE, "utf8")); } catch (e) { return {}; } };

// ---------------------------------------------------------------- tools
const toolFuncs = {
  get_time: async () => new Date().toString(),

  calculator: async ({ expression }) => {
    if (!/^[0-9+\-*/%().\s]+$/.test(expression || "")) return "error: only numbers and + - * / % ( ) allowed";
    try { return String(Function('"use strict"; return (' + expression + ")")()); }
    catch (e) { return "error: " + e.message; }
  },

  web_search: async ({ query }) => {
    try {
      const r = await httpGet("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query));
      const out = [];
      const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
      let m;
      while ((m = re.exec(r.body)) && out.length < 6) {
        let link = m[1];
        const d = link.match(/uddg=([^&]+)/);
        if (d) link = decodeURIComponent(d[1]);
        out.push(`${htmlToText(m[2])}\n${link}\n${htmlToText(m[3])}`);
      }
      return out.length ? out.join("\n\n") : "no results (search page may have changed or blocked the request)";
    } catch (e) { return "error: " + e.message; }
  },

  fetch_url: async ({ url }) => {
    try {
      const r = await httpGet(url);
      const text = /<html|<body|<div/i.test(r.body) ? htmlToText(r.body) : r.body;
      return `HTTP ${r.status}\n` + text.slice(0, 6000);
    } catch (e) { return "error: " + e.message; }
  },

  read_file: async ({ path: p }) => {
    try { return fs.readFileSync(p, "utf8").slice(0, 8000); } catch (e) { return "error: " + e.message; }
  },

  list_files: async ({ path: p }) => {
    try {
      return fs.readdirSync(p || ".", { withFileTypes: true })
        .slice(0, 200).map((d) => (d.isDirectory() ? d.name + "/" : d.name)).join("\n");
    } catch (e) { return "error: " + e.message; }
  },

  write_file: async ({ path: p, content }) => {
    if (!(await confirm(`Write ${String(content).length} chars to ${path.resolve(p)}?`))) return "user declined";
    try { fs.mkdirSync(path.dirname(path.resolve(p)), { recursive: true }); fs.writeFileSync(p, content); return "written"; }
    catch (e) { return "error: " + e.message; }
  },

  run_command: async ({ command }) => {
    if (!(await confirm(`Run shell command: ${command}`))) return "user declined";
    return new Promise((resolve) =>
      exec(command, { timeout: 60000, maxBuffer: 1 << 20, windowsHide: true }, (err, stdout, stderr) =>
        resolve(((stdout || "") + (stderr ? "\n[stderr]\n" + stderr : "") + (err && !stdout && !stderr ? "error: " + err.message : "")).slice(0, 6000) || "(no output)")));
  },

  remember: async ({ key, value }) => {
    const m = loadMemory(); m[key] = value;
    try { fs.writeFileSync(MEMORY_FILE, JSON.stringify(m, null, 2)); return "saved"; } catch (e) { return "error: " + e.message; }
  },

  recall: async ({ key }) => {
    const m = loadMemory();
    if (key) return key in m ? String(m[key]) : "nothing stored for that key";
    return Object.keys(m).length ? JSON.stringify(m) : "memory is empty";
  },
};

const S = { type: "string" };
const fn = (name, description, properties, required) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required: required || [] } },
});
const TOOLS = [
  fn("get_time", "Get the current local date and time", {}),
  fn("calculator", "Evaluate a math expression like '2*(3+4)'", { expression: S }, ["expression"]),
  fn("web_search", "Search the web; returns titles, links and snippets", { query: S }, ["query"]),
  fn("fetch_url", "Download a web page or text URL and return its text", { url: S }, ["url"]),
  fn("read_file", "Read a local text file (first 8000 chars)", { path: S }, ["path"]),
  fn("list_files", "List files in a directory (default current)", { path: S }),
  fn("write_file", "Create or overwrite a local file (asks user to confirm)", { path: S, content: S }, ["path", "content"]),
  fn("run_command", "Run a shell command and return output (asks user to confirm)", { command: S }, ["command"]),
  fn("remember", "Save a fact under a key for future sessions", { key: S, value: S }, ["key", "value"]),
  fn("recall", "Get a saved fact by key, or all saved facts if no key", { key: S }),
];

// ---------------------------------------------------------------- api
function chat(messages) {
  return new Promise((resolve, reject) => {
    const url = new URL(HOST + "/chat/completions");
    const body = JSON.stringify({ model: MODEL, messages, tools: TOOLS });
    const headers = { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) };
    if (API_KEY) headers.Authorization = "Bearer " + API_KEY;
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(url, { method: "POST", headers }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        if (res.statusCode !== 200) return reject(new Error(`API error ${res.statusCode}: ${data.slice(0, 300)}`));
        try { resolve(JSON.parse(data).choices[0].message); } catch (e) { reject(e); }
      });
    });
    req.setTimeout(120000, () => req.destroy(new Error("request timed out")));
    req.on("error", (e) => reject(new Error(`Cannot reach ${HOST}: ${e.message}`)));
    req.write(body);
    req.end();
  });
}

// Loop: ask model -> run requested tools -> repeat until it answers.
async function runAgent(messages) {
  for (let i = 0; i < MAX_ROUNDS; i++) {
    const msg = await chat(messages);
    messages.push(msg);
    if (!msg.tool_calls || !msg.tool_calls.length) return msg.content || "";
    for (const c of msg.tool_calls) {
      const name = c.function.name;
      let args = c.function.arguments || {};
      if (typeof args === "string") { try { args = JSON.parse(args); } catch (e) { args = {}; } }
      console.log(`  [tool] ${name}(${JSON.stringify(args).slice(0, 120)})`);
      const f = toolFuncs[name];
      let result;
      try { result = f ? await f(args) : "unknown tool " + name; } catch (e) { result = "error: " + e.message; }
      messages.push({ role: "tool", tool_call_id: c.id, name, content: String(result) });
    }
  }
  return "(stopped: too many tool rounds)";
}

function main() {
  if (!API_KEY) {
    console.log('No API key. Create a file named .env in this folder containing:\n  GEMINI_API_KEY=your-key\n' +
      'or run:  $env:GEMINI_API_KEY = "your-key"\nFree key: https://aistudio.google.com/apikey');
    process.exit(1);
  }
  console.log(`General-purpose agent | model=${MODEL}`);
  console.log("Type a message. 'exit' to quit, 'reset' to clear this conversation.\n");
  let messages = [{ role: "system", content: SYSTEM_PROMPT }];
  rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = () => rl.question("you> ", async (line) => {
    const user = line.trim();
    if (["exit", "quit"].includes(user.toLowerCase())) return rl.close();
    if (user.toLowerCase() === "reset") { messages = messages.slice(0, 1); console.log("conversation cleared"); return ask(); }
    if (user) {
      messages.push({ role: "user", content: user });
      try { console.log("agent> " + (await runAgent(messages)) + "\n"); }
      catch (e) { console.log("error: " + e.message + "\n"); }
    }
    ask();
  });
  ask();
}

main();
