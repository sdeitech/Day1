/* Booking agent chat widget. Add to any website:
   <script src="https://YOUR-SERVER/widget.js" data-business="flowers" data-title="Order flowers" data-color="#c2185b"></script>
*/
(function () {
  var me = document.currentScript;
  var base = me.src.replace(/\/widget\.js.*$/, "");
  var biz = me.getAttribute("data-business") || "clinic";
  var title = me.getAttribute("data-title") || "Chat with us";
  var color = me.getAttribute("data-color") || "#2e7d32";
  var key = "booking-agent-session-" + biz;
  var sid = localStorage.getItem(key);
  if (!sid) { sid = "web:" + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem(key, sid); }

  var css = "#ba-btn{position:fixed;bottom:20px;right:20px;width:60px;height:60px;border-radius:50%;border:0;color:#fff;font-size:28px;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.25);z-index:99999}" +
    "#ba-box{position:fixed;bottom:90px;right:20px;width:340px;max-width:calc(100vw - 40px);height:480px;max-height:calc(100vh - 120px);background:#fff;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.25);display:none;flex-direction:column;overflow:hidden;z-index:99999;font:14px/1.4 system-ui,sans-serif}" +
    "#ba-head{color:#fff;padding:12px 14px;font-weight:600}#ba-log{flex:1;overflow-y:auto;padding:10px;background:#f6f6f6}" +
    ".ba-m{margin:6px 0;padding:8px 10px;border-radius:10px;max-width:85%;white-space:pre-wrap;word-wrap:break-word}.ba-u{background:#dcf8c6;margin-left:auto}.ba-a{background:#fff;border:1px solid #e3e3e3}" +
    "#ba-form{display:flex;border-top:1px solid #ddd}#ba-in{flex:1;border:0;padding:12px;font:inherit;outline:none}#ba-send{border:0;color:#fff;padding:0 16px;cursor:pointer}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  var btn = document.createElement("button"); btn.id = "ba-btn"; btn.style.background = color; btn.innerHTML = "&#128172;"; btn.setAttribute("aria-label", title);
  var box = document.createElement("div"); box.id = "ba-box";
  box.innerHTML = '<div id="ba-head"></div><div id="ba-log"></div><form id="ba-form"><input id="ba-in" placeholder="Type a message..." autocomplete="off"><button id="ba-send">Send</button></form>';
  document.body.appendChild(btn); document.body.appendChild(box);
  var head = box.querySelector("#ba-head"), log = box.querySelector("#ba-log"), form = box.querySelector("#ba-form"), input = box.querySelector("#ba-in");
  head.textContent = title; head.style.background = color; box.querySelector("#ba-send").style.background = color;

  function add(text, who) { var d = document.createElement("div"); d.className = "ba-m " + who; d.textContent = text; log.appendChild(d); log.scrollTop = log.scrollHeight; return d; }
  btn.onclick = function () {
    var open = box.style.display === "flex"; box.style.display = open ? "none" : "flex";
    if (!open && !log.children.length) add("Hi! How can I help you today?", "ba-a");
    if (!open) input.focus();
  };
  form.onsubmit = function (e) {
    e.preventDefault(); var text = input.value.trim(); if (!text) return;
    input.value = ""; add(text, "ba-u"); var wait = add("...", "ba-a");
    fetch(base + "/web/" + biz + "/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session_id: sid, message: text }) })
      .then(function (r) { return r.json(); })
      .then(function (d) { wait.textContent = d.reply || "Sorry, something went wrong."; })
      .catch(function () { wait.textContent = "Sorry, I couldn't connect. Please try again."; });
  };
})();
