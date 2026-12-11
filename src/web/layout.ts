export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const NAV = [
  ['/', 'Chat'],
  ['/book', 'Book a table'],
  ['/flowers', 'Flower shop'],
  ['/bookings', 'My bookings & orders'],
] as const;

const CSS = `
:root{--bg:#faf6f1;--card:#fff;--ink:#2b2b2b;--accent:#b5446e;--muted:#8a8178;--line:#eadfd3}
*{box-sizing:border-box}
body{margin:0;font:16px/1.45 system-ui,sans-serif;background:var(--bg);color:var(--ink)}
header{background:var(--card);border-bottom:1px solid var(--line);padding:14px 24px;display:flex;gap:24px;align-items:center;flex-wrap:wrap}
header h1{margin:0;font-size:20px;color:var(--accent)}
nav{display:flex;gap:6px;flex-wrap:wrap}
nav a{padding:6px 12px;border-radius:99px;text-decoration:none;color:var(--ink);font-size:14px}
nav a:hover{background:var(--bg)}nav a.on{background:var(--accent);color:#fff}
main{max-width:760px;margin:0 auto;padding:24px}
h2{margin:0 0 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px;margin-bottom:20px}
label{display:block;font-size:13px;color:var(--muted);margin:12px 0 4px}
input,select,textarea{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font:inherit;background:#fff}
input:focus,select:focus,textarea:focus{outline:2px solid var(--accent);border-color:transparent}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:0 16px}
button,.btn{display:inline-block;margin-top:16px;padding:10px 20px;border:0;border-radius:10px;background:var(--accent);color:#fff;font:inherit;cursor:pointer;text-decoration:none}
button.ghost{background:none;border:1px solid var(--line);color:var(--ink);margin:0;padding:4px 12px;font-size:13px}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);font-size:15px}
th{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
td input{width:80px}
.flash{padding:12px 16px;border-radius:10px;margin-bottom:20px}
.flash.ok{background:#dff3e4;color:#1d6b35}.flash.err{background:#fde4e4;color:#a11}
.muted{color:var(--muted)}
#log{height:380px;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding:4px}
.msg{max-width:85%;padding:10px 14px;border-radius:16px;white-space:pre-wrap;background:#fff;border:1px solid var(--line);align-self:flex-start}
.msg.user{align-self:flex-end;background:var(--accent);color:#fff;border-color:var(--accent)}
.tools{font:12px ui-monospace,monospace;color:var(--muted)}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0 0}
.chips button{margin:0;background:#fff;color:var(--ink);border:1px solid var(--line);border-radius:99px;padding:6px 12px;font-size:13px}
#chat-form{display:flex;gap:8px}#chat-form button{margin:0}
.badge{font-size:12px;padding:3px 8px;border-radius:99px;background:#fff1cc;color:#8a6500}
`;

export function page(opts: { title: string; active: string; flash?: { ok?: string; err?: string }; body: string; script?: string }) {
  const nav = NAV.map(([href, label]) => `<a href="${href}"${href === opts.active ? ' class="on"' : ''}>${label}</a>`).join('');
  const flash = opts.flash?.ok ? `<div class="flash ok">${esc(opts.flash.ok)}</div>` : opts.flash?.err ? `<div class="flash err">${esc(opts.flash.err)}</div>` : '';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(opts.title)} · Bloom &amp; Dine</title><style>${CSS}</style></head>
<body><header><h1>🌷 Bloom &amp; Dine</h1><nav>${nav}</nav></header>
<main>${flash}${opts.body}</main>${opts.script ? `<script>${opts.script}</script>` : ''}</body></html>`;
}
