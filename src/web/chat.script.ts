// Plain browser JS for the chat screen (served inline; no build step).
export const CHAT_SCRIPT = `
const log=document.getElementById('log'),input=document.getElementById('input'),send=document.getElementById('send'),mode=document.getElementById('mode');
let sid=sessionStorage.getItem('sid');
function add(t,c){const d=document.createElement('div');d.className=c;d.textContent=t;log.appendChild(d);log.scrollTop=log.scrollHeight;return d}
async function ask(text){
  text=text.trim();if(!text)return;
  add(text,'msg user');input.value='';send.disabled=true;
  const w=add('…','msg');
  try{
    const r=await fetch('/agent/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message:text,sessionId:sid||undefined})});
    const d=await r.json();w.remove();
    if(!r.ok){add('Error: '+(d.message||r.status),'msg');return}
    sid=d.sessionId;sessionStorage.setItem('sid',sid);
    mode.textContent=d.mode==='mock'?'mock mode':'Claude';mode.hidden=false;
    add(d.reply,'msg');
    if(d.toolCalls&&d.toolCalls.length)add('🔧 '+d.toolCalls.map(t=>t.name).join(' → '),'tools');
  }catch(e){w.remove();add('Network error: '+e.message,'msg')}
  finally{send.disabled=false;input.focus()}
}
document.getElementById('chat-form').addEventListener('submit',e=>{e.preventDefault();ask(input.value)});
document.querySelectorAll('.chips button').forEach(b=>b.addEventListener('click',()=>ask(b.textContent)));
document.getElementById('new').addEventListener('click',async()=>{
  if(sid)await fetch('/agent/sessions/'+sid,{method:'DELETE'});
  sid=null;sessionStorage.removeItem('sid');log.innerHTML='';add('Hi! I can book a table and sell flowers. How can I help?','msg');
});
add('Hi! I can book a table and sell flowers, including having them waiting at your table. How can I help?','msg');
`;
