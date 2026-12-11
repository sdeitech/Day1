"""Liquid-glass theme for the Streamlit UI: CSS + a little pointer-tracking JS."""

GLASS_CSS = """
<style>
:root {
  --mx: 50vw; --my: 40vh;
  --glass-bg: linear-gradient(135deg, rgba(255,255,255,.16), rgba(255,255,255,.04));
  --glass-border: 1px solid rgba(255,255,255,.20);
  --glass-shadow: 0 10px 40px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.40),
                  inset 0 -1px 0 rgba(255,255,255,.06);
  --ink: #f3f5ff; --ink-dim: rgba(243,245,255,.68);
  --accent: #8b7bff; --teal: #2ee6d0; --pink: #ff6fb1; --amber: #ffc46b;
}

/* ---------- canvas ---------- */
.stApp {
  background: radial-gradient(1400px 900px at 15% 5%, #1d2050 0%, #0b0d1c 55%, #07080f 100%);
  color: var(--ink);
}
[data-testid="stHeader"] { background: transparent; }
[data-testid="stBottom"], [data-testid="stBottom"] > div,
[data-testid="stBottomBlockContainer"] { background: transparent !important; }
.block-container { position: relative; z-index: 2; padding-top: 2.2rem; max-width: 860px; }
.stApp p, .stApp li, .stApp label, .stApp span, .stApp div { color: var(--ink); }

/* floating liquid blobs */
.blob { position: fixed; border-radius: 50%; filter: blur(70px); opacity: .55; z-index: 0;
        pointer-events: none; mix-blend-mode: screen; animation: drift 20s ease-in-out infinite alternate; }
.b1 { width: 520px; height: 520px; top: -160px; left: -120px;
      background: radial-gradient(circle at 30% 30%, #8b7bff, #2b1a8a 70%); }
.b2 { width: 480px; height: 480px; bottom: -180px; right: -120px; animation-duration: 24s;
      background: radial-gradient(circle at 40% 40%, #2ee6d0, #06556b 70%); }
.b3 { width: 360px; height: 360px; top: 38%; left: 52%; animation-duration: 28s; opacity: .40;
      background: radial-gradient(circle at 50% 50%, #ff6fb1, #6b0f45 70%); }
.b4 { width: 260px; height: 260px; top: 60%; left: 8%; animation-duration: 32s; opacity: .35;
      background: radial-gradient(circle at 50% 50%, #ffc46b, #6b3d06 70%); }
@keyframes drift {
  0%   { transform: translate(0, 0) scale(1); }
  50%  { transform: translate(90px, -70px) scale(1.18); }
  100% { transform: translate(-70px, 50px) scale(.92); }
}
/* soft light that follows the cursor */
.cursor-light { position: fixed; left: 0; top: 0; width: 560px; height: 560px; border-radius: 50%;
  pointer-events: none; z-index: 1;
  background: radial-gradient(circle, rgba(255,255,255,.10), rgba(139,123,255,.06) 35%, transparent 62%);
  transform: translate(calc(var(--mx) - 280px), calc(var(--my) - 280px)); transition: transform .07s linear; }

/* ---------- hero ---------- */
.hero { text-align: center; margin-bottom: 1.4rem; }
.hero h1 { font-size: 2.9rem; font-weight: 800; letter-spacing: -.02em; margin: 0;
  background: linear-gradient(90deg, #fff, #c9c2ff, #7ff3e4, #ffb3d6, #fff);
  background-size: 300% 100%; -webkit-background-clip: text; background-clip: text;
  color: transparent !important; animation: sheen 9s linear infinite; }
.hero p { color: var(--ink-dim) !important; margin-top: .3rem; }
@keyframes sheen { to { background-position: 300% 0; } }

.biz-row { display: flex; gap: 14px; justify-content: center; margin-top: 1.1rem; }
.biz { flex: 1; max-width: 260px; padding: 14px 16px; border-radius: 20px; text-align: left;
  background: var(--glass-bg); border: var(--glass-border); box-shadow: var(--glass-shadow);
  backdrop-filter: blur(18px) saturate(170%); -webkit-backdrop-filter: blur(18px) saturate(170%);
  transition: transform .35s cubic-bezier(.2,.8,.2,1), box-shadow .35s, opacity .35s; opacity: .62; }
.biz b { display: block; font-size: 1.02rem; }
.biz small { color: var(--ink-dim) !important; }
.biz.active { opacity: 1; transform: translateY(-4px) scale(1.03); }
.biz.clinic.active { box-shadow: 0 0 0 1px rgba(46,230,208,.6), 0 12px 50px rgba(46,230,208,.35), var(--glass-shadow); }
.biz.florist.active { box-shadow: 0 0 0 1px rgba(255,111,177,.6), 0 12px 50px rgba(255,111,177,.35), var(--glass-shadow); }
.biz .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px;
  background: rgba(255,255,255,.35); vertical-align: middle; }
.biz.active .dot { background: var(--teal); box-shadow: 0 0 12px var(--teal); animation: pulse 1.6s infinite; }
.biz.florist.active .dot { background: var(--pink); box-shadow: 0 0 12px var(--pink); }
@keyframes pulse { 50% { transform: scale(1.6); opacity: .6; } }

/* ---------- glass chat bubbles ---------- */
[data-testid="stChatMessage"] {
  position: relative; overflow: hidden; border-radius: 24px; padding: 14px 18px; margin: 10px 0;
  background: var(--glass-bg); border: var(--glass-border); box-shadow: var(--glass-shadow);
  backdrop-filter: blur(22px) saturate(175%); -webkit-backdrop-filter: blur(22px) saturate(175%);
  transform: perspective(1000px) rotateX(var(--ry, 0deg)) rotateY(var(--rx, 0deg));
  transition: transform .3s cubic-bezier(.2,.8,.2,1), box-shadow .3s;
  animation: rise .55s cubic-bezier(.2,.8,.2,1) both;
}
[data-testid="stChatMessage"]::before {   /* specular highlight that follows the pointer */
  content: ""; position: absolute; inset: 0; pointer-events: none; border-radius: inherit;
  background: radial-gradient(420px circle at var(--lx, 30%) var(--ly, -20%),
              rgba(255,255,255,.22), transparent 45%);
}
[data-testid="stChatMessage"]:hover { box-shadow: 0 16px 60px rgba(0,0,0,.45), var(--glass-shadow); }
[data-testid="stChatMessage"]:has([aria-label="Chat message from user"]) {
  width: 86%; margin-left: auto;
  background: linear-gradient(135deg, rgba(139,123,255,.30), rgba(139,123,255,.08));
  border-color: rgba(190,180,255,.35);
}
[data-testid="stChatMessage"]:has([aria-label="Chat message from assistant"]) { width: 92%; }
@keyframes rise { from { opacity: 0; transform: translateY(14px) scale(.97); filter: blur(4px); } }

/* tool-call expander inside bubbles */
[data-testid="stExpander"] details { background: rgba(5,8,20,.35); border-radius: 16px;
  border: 1px solid rgba(255,255,255,.10); }
[data-testid="stExpander"] summary:hover { color: var(--teal); }

/* ---------- chat input pill ---------- */
[data-testid="stChatInput"] > div {
  border-radius: 999px !important; background: var(--glass-bg) !important; border: var(--glass-border) !important;
  box-shadow: var(--glass-shadow), 0 0 0 0 rgba(139,123,255,0); transition: box-shadow .3s;
  backdrop-filter: blur(22px) saturate(170%); -webkit-backdrop-filter: blur(22px) saturate(170%);
}
[data-testid="stChatInput"]:focus-within > div {
  box-shadow: var(--glass-shadow), 0 0 0 3px rgba(139,123,255,.35), 0 0 40px rgba(46,230,208,.25);
}
[data-testid="stChatInput"] textarea { color: var(--ink) !important; background: transparent !important; }
[data-testid="stChatInput"] textarea::placeholder { color: var(--ink-dim) !important; }

/* ---------- sidebar ---------- */
[data-testid="stSidebar"] { background: rgba(12,14,34,.38) !important; border-right: 1px solid rgba(255,255,255,.08);
  backdrop-filter: blur(26px) saturate(160%); -webkit-backdrop-filter: blur(26px) saturate(160%); }
[data-testid="stSidebar"] h3 { font-size: .8rem; letter-spacing: .14em; text-transform: uppercase;
  color: var(--ink-dim) !important; margin-top: .6rem; }

/* glass buttons / chips */
.stButton > button {
  position: relative; overflow: hidden; width: 100%; text-align: left; justify-content: flex-start;
  border-radius: 16px; color: var(--ink) !important; background: var(--glass-bg); border: var(--glass-border);
  box-shadow: var(--glass-shadow); backdrop-filter: blur(16px); transition: transform .2s, box-shadow .25s, border-color .25s;
}
.stButton > button:hover { transform: translateY(-2px); border-color: rgba(46,230,208,.55);
  box-shadow: 0 8px 30px rgba(46,230,208,.22), var(--glass-shadow); }
.stButton > button:active { transform: scale(.97); }
.ripple { position: absolute; border-radius: 50%; pointer-events: none; transform: scale(0);
  background: rgba(255,255,255,.45); animation: ripple .6s ease-out forwards; }
@keyframes ripple { to { transform: scale(4); opacity: 0; } }

/* ---------- my bookings ---------- */
.bookings { display: flex; flex-direction: column; gap: 8px; max-height: 300px; overflow-y: auto; padding-right: 2px; }
.bk { border-radius: 16px; padding: 9px 12px; background: var(--glass-bg); border: var(--glass-border);
      backdrop-filter: blur(14px) saturate(160%); -webkit-backdrop-filter: blur(14px) saturate(160%);
      display: flex; flex-direction: column; gap: 2px; font-size: .82rem; transition: transform .25s ease; }
.bk:hover { transform: translateX(3px); }
.bk.clinic { border-left: 3px solid rgba(46,230,208,.8); }
.bk.florist { border-left: 3px solid rgba(255,111,177,.85); }
.bk b { font-size: .86rem; }
.bk span { color: var(--ink) !important; }
.bk small { color: var(--ink-dim) !important; font-size: .75rem; }

/* ---------- inspector ---------- */
.inspector { border-radius: 20px; padding: 14px 14px 10px; background: var(--glass-bg); border: var(--glass-border);
  box-shadow: var(--glass-shadow); backdrop-filter: blur(18px); }
.inspector .pill { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: .78rem; font-weight: 600;
  background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.18); }
.inspector .pill.clinic { background: rgba(46,230,208,.18); border-color: rgba(46,230,208,.5); }
.inspector .pill.florist { background: rgba(255,111,177,.18); border-color: rgba(255,111,177,.5); }
.inspector .row { display: flex; justify-content: space-between; gap: 10px; font-size: .84rem;
  padding: 5px 0; border-bottom: 1px dashed rgba(255,255,255,.08); }
.inspector .row span:first-child { color: var(--ink-dim) !important; }
.inspector .row .val { text-align: right; font-weight: 600; }
.inspector .row .missing { color: rgba(255,196,107,.85) !important; font-weight: 500; }
.inspector .row.asking span { color: var(--amber) !important; }
.inspector .bar { height: 6px; border-radius: 99px; background: rgba(255,255,255,.08); margin: 10px 0 6px; overflow: hidden; }
.inspector .bar i { display: block; height: 100%; border-radius: inherit; transition: width .6s cubic-bezier(.2,.8,.2,1);
  background: linear-gradient(90deg, var(--accent), var(--teal), var(--pink)); background-size: 200% 100%;
  animation: sheen 3s linear infinite; }
.inspector .status { font-size: .8rem; color: var(--ink-dim) !important; }
</style>
<div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div><div class="blob b4"></div>
<div class="cursor-light"></div>
"""

# Runs inside a same-origin iframe; reaches into the main page once to wire pointer effects.
GLASS_JS = """
<script>
(function () {
  const doc = window.parent.document;
  if (doc.__liquidGlass) return;
  doc.__liquidGlass = true;
  const root = doc.documentElement;
  doc.addEventListener('pointermove', (e) => {
    root.style.setProperty('--mx', e.clientX + 'px');
    root.style.setProperty('--my', e.clientY + 'px');
    const card = e.target.closest && e.target.closest('[data-testid="stChatMessage"]');
    doc.querySelectorAll('[data-testid="stChatMessage"]').forEach((el) => {
      if (el !== card) { el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg'); }
    });
    if (card) {
      const r = card.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      card.style.setProperty('--lx', (px * 100) + '%');
      card.style.setProperty('--ly', (py * 100) + '%');
      card.style.setProperty('--rx', ((px - 0.5) * 6) + 'deg');
      card.style.setProperty('--ry', ((0.5 - py) * 6) + 'deg');
    }
  }, { passive: true });
  doc.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest && e.target.closest('.stButton > button');
    if (!btn) return;
    const r = btn.getBoundingClientRect(), size = Math.max(r.width, r.height);
    const s = doc.createElement('span');
    s.className = 'ripple';
    s.style.width = s.style.height = size + 'px';
    s.style.left = (e.clientX - r.left - size / 2) + 'px';
    s.style.top = (e.clientY - r.top - size / 2) + 'px';
    btn.appendChild(s);
    setTimeout(() => s.remove(), 650);
  });
})();
</script>
"""
