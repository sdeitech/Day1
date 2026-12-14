namespace ClinicAgentDemo;

public static class WebPage
{
    public const string Html = """
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Clinic Assistant</title>
<style>
  :root { color-scheme: light; }
  body {
    margin: 0; font-family: Segoe UI, Arial, sans-serif; background: #f2f5f7;
    display: flex; justify-content: center;
  }
  .app {
    width: 100%; max-width: 640px; height: 100vh; display: flex; flex-direction: column;
    background: #fff; box-shadow: 0 0 12px rgba(0,0,0,0.08);
  }
  header { background: #1f6f5c; color: #fff; padding: 16px 20px; }
  header h1 { margin: 0; font-size: 18px; }
  header p { margin: 4px 0 0; font-size: 12px; opacity: 0.85; }
  #log { flex: 1; overflow-y: auto; padding: 16px 20px; display: flex; flex-direction: column; gap: 10px; }
  .msg { max-width: 80%; padding: 10px 14px; border-radius: 14px; line-height: 1.4; font-size: 14px; white-space: pre-wrap; }
  .msg.user { align-self: flex-end; background: #1f6f5c; color: #fff; border-bottom-right-radius: 4px; }
  .msg.agent { align-self: flex-start; background: #eef2f1; color: #1a1a1a; border-bottom-left-radius: 4px; }
  form { display: flex; gap: 8px; padding: 14px 20px; border-top: 1px solid #e5e5e5; }
  input[type=text] { flex: 1; padding: 10px 12px; border: 1px solid #ccc; border-radius: 8px; font-size: 14px; }
  button { background: #1f6f5c; color: #fff; border: none; padding: 0 18px; border-radius: 8px; font-size: 14px; cursor: pointer; }
  button:hover { background: #17564a; }
  .hint { font-size: 11px; color: #777; padding: 0 20px 10px; }
</style>
</head>
<body>
  <div class="app">
    <header>
      <h1>Clinic Assistant Agent (.NET)</h1>
      <p>Free demo - no database, no API key - data resets when the server restarts</p>
    </header>
    <div id="log"></div>
    <div class="hint">Try: "book appointment for John on 2026-12-15 at 10:30 for checkup", "order 2 gloves for John", "list appointments", "help"</div>
    <form id="form">
      <input id="input" type="text" placeholder="Type a message..." autocomplete="off" autofocus />
      <button type="submit">Send</button>
    </form>
  </div>
<script>
const log = document.getElementById('log');
const form = document.getElementById('form');
const input = document.getElementById('input');

function addMsg(text, who) {
  const div = document.createElement('div');
  div.className = 'msg ' + who;
  div.textContent = text;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

addMsg("Hi! I'm the clinic assistant. Type 'help' to see example commands.", 'agent');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  addMsg(text, 'user');
  input.value = '';
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text })
    });
    const data = await res.json();
    addMsg(data.reply, 'agent');
  } catch (err) {
    addMsg('Error talking to the server: ' + err, 'agent');
  }
});
</script>
</body>
</html>
""";
}
