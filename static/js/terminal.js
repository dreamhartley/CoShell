import { $, $$, api, toast, themedConfirm, themedInput, uid } from './core.js';
import { state, activeTab, saveTabs } from './state.js';
import { showContextMenu, readClipboard, writeClipboard } from './menus.js';
import {
  terminalText, createTerminalAgentAutocomplete, positionTerminalAgentAutocomplete,
  showTerminalAgentAutocomplete, hideTerminalAgentAutocomplete,
  handleAgentTerminalInput
} from './terminal-agent.js';
import { renderAgentChat } from './agent-view.js';
import { resumeAgentChat } from './agent-history.js';
import { clearAgentFiles } from './attachments.js';
import { currentTheme, terminalThemeFor } from './theme.js';
import { createHostManager } from './hosts.js';
import { switchAgentDraft } from './commands.js';
import { loadSftp } from './sftp.js';

const {loadServers, hideHostManager} = createHostManager({newTerminal, openConnect, connectTab, openVault});

let pendingHostKey=null;
function answerHostKey(accept){
  const pending=pendingHostKey;pendingHostKey=null;
  const dialog=$('#host-key-dialog');if(dialog.open)dialog.close();
  if(pending?.ws.readyState===WebSocket.OPEN)pending.ws.send(JSON.stringify({type:'trust_host',accept:!!accept}));
}
function showHostKeyDialog(ws,message){
  if(pendingHostKey)answerHostKey(false);
  pendingHostKey={ws};
  $('#host-key-host').textContent=`${message.host}:${message.port}`;$('#host-key-algorithm').textContent=message.algorithm;$('#host-key-fingerprint').textContent=message.fingerprint;
  const changed=!!message.changed;$('#host-key-title').textContent=changed?'主机身份已变化':'验证主机身份';$('#host-key-message').textContent=changed?'服务器返回的主机密钥与已信任记录不一致。':'首次连接此服务器，请核对以下指纹后再决定是否信任。';
  $('#host-key-warning').classList.toggle('hidden',!changed);$('#host-key-warning').textContent=changed?'这可能表示服务器已重装，也可能存在中间人攻击。请先通过可信渠道核对新指纹；确认无误后，可以信任新指纹并重新连接。':'';
  $('#host-key-accept').classList.remove('hidden');$('#host-key-accept').textContent=changed?'信任新指纹并连接':'信任并连接';$('#host-key-cancel').textContent='取消';
  $('#host-key-dialog').showModal();$('#host-key-cancel').focus();
}
$('#host-key-form').addEventListener('submit',e=>{e.preventDefault();answerHostKey(true)});$('#host-key-cancel').onclick=()=>answerHostKey(false);$('#host-key-dialog').addEventListener('cancel',e=>{e.preventDefault();answerHostKey(false)});

function sendTerminalInput(tab,data){if(tab.ws?.readyState===WebSocket.OPEN&&tab.status==='connected'){handleAgentTerminalInput(tab,data);return}if(tab.status==='idle'||tab.status==='error')handleLocalTerminalInput(tab,data)}
function terminalAppendRows(term){const buffer=term.buffer.active,cursorRow=buffer.baseY+buffer.cursorY;let contentRow=-1;for(let row=buffer.length-1;row>=0;row--){if(buffer.getLine(row)?.translateToString(true)){contentRow=row;break}}return Math.max(1,contentRow-cursorRow+1)}
function writeAtTerminalBottom(tab,data){tab.term.write('\x1b[?1049l',()=>{const rows=terminalAppendRows(tab.term);tab.term.write(`\x1b[0m${'\r\n'.repeat(rows)}\x1b[2K\r${data}`,()=>tab.term.scrollToBottom())});requestAnimationFrame(()=>tab.term.scrollToBottom())}
function showReconnectPrompt(tab,message='连接已断开'){if(tab.localPromptShown)return;tab.localPromptShown=true;tab.localInput='';tab.sessionId=null;writeAtTerminalBottom(tab,`\x1b[90m[${terminalText(message)}，输入 /reconnect 重新连接]\x1b[0m\r\n\x1b[36mlocal> \x1b[0m`)}
function handleLocalTerminalInput(tab,data){if(data.includes('\x1b'))return;data=data.replace(/\r\n/g,'\r');for(const char of data){if(char==='\r'||char==='\n'){const command=(tab.localInput||'').trim();tab.term.write('\r\n');tab.localInput='';if(command==='/reconnect'){reconnectTab(tab);return}if(command)tab.term.writeln('\x1b[33m离线状态仅支持 /reconnect\x1b[0m');tab.term.write('\x1b[36mlocal> \x1b[0m')}else if(char==='\x7f'||char==='\b'){if(tab.localInput){tab.localInput=[...tab.localInput].slice(0,-1).join('');tab.term.write('\b \b')}}else if(char>=' '){tab.localInput=(tab.localInput||'')+char;tab.term.write(char)}}}
function reconnectTab(tab){if(tab.status==='connecting'||tab.status==='connected')return;if(tab.server_id){if(!state.vault?.vault_unlocked){state.pendingReconnect=tab;openVault();return}connectTab(tab,{server_id:tab.server_id})}else openConnect({name:tab.title},tab)}
function syncTerminalSize(tab,cols=tab?.term.cols,rows=tab?.term.rows){if(tab?.ws?.readyState===WebSocket.OPEN&&tab.status==='connected')tab.ws.send(JSON.stringify({type:'resize',cols,rows}))}
function fitTerminal(tab,focus=false){if(!tab||tab.id!==state.activeId||!tab.host.classList.contains('active'))return;const rect=tab.host.getBoundingClientRect();if(rect.width<20||rect.height<20)return;try{tab.fit.fit();syncTerminalSize(tab);tab.term.refresh(0,Math.max(0,tab.term.rows-1));if(focus)tab.term.focus()}catch{}}
function scheduleTerminalFit(tab,focus=false){requestAnimationFrame(()=>{fitTerminal(tab,focus);setTimeout(()=>fitTerminal(tab,focus),60);setTimeout(()=>fitTerminal(tab,false),250)})}

function openVault(){ $('#vault-form').reset(); $('#vault-dialog').showModal(); }

function updateSSHKeyOptions(){const select=$('#connect-form').elements.ssh_key_id,current=select.value;select.replaceChildren(new Option('手动粘贴私钥',''));for(const key of state.sshKeys)select.add(new Option(`${key.name} · ${key.key_type}`,String(key.id)));select.value=[...select.options].some(x=>x.value===current)?current:'';authFields()}

function newTerminal(tabData={}){
  const id=tabData.id||uid(); if(state.tabs.some(t=>t.id===id))return;
  const host=document.createElement('div'); host.className='terminal-host'; host.dataset.id=id; $('#terminals').append(host);
  const term=new Terminal({cursorBlink:true,fontSize:14,fontFamily:'Cascadia Mono, Sarasa Mono SC, Noto Sans Mono CJK SC, Microsoft YaHei UI, Consolas, monospace',letterSpacing:0,lineHeight:1.08,scrollback:6000,theme:terminalThemeFor(currentTheme()),allowProposedApi:true,allowTransparency:true});
  const fit=new FitAddon.FitAddon(); term.loadAddon(fit); term.open(host);
  const tab={id,title:tabData.title||'新终端',server_id:tabData.server_id??null,last_path:tabData.last_path||'.',position:state.tabs.length,status:'idle',term,fit,host,ws:null,sessionId:null,localInput:'',localPromptShown:false,typedLine:'',lastCommand:'',lastCommandStart:null,agentBuffer:null,agentAutocomplete:null,agentAutocompleteOpen:false,agentAutocompleteIndex:0,agentBusy:false,agentBusyNotice:false,agentAbortController:null,agentPendingContext:null,agentApproval:null,agentChat:[],agentChatId:null,agentActivity:null,agentStreamingMessage:null,agentProcess:null,agentProcessTimer:null,quickAgentBusy:false,quickAgentAbort:null,quickAgentApproval:null,quickApprovalBuffer:'',quickAgentPermissionMode:'request_approval',quickIncidentCommandStart:null};
  createTerminalAgentAutocomplete(tab);
  term.writeln('\x1b[38;5;111mCoShell\x1b[0m — 点击连接开始会话\r\n');
  // xterm.js owns key-to-sequence conversion so application cursor/keypad modes
  // selected by ncurses programs are preserved and each key is emitted once.
  term.attachCustomKeyEventHandler(event=>{
    if(event.type!=='keydown'||!event.ctrlKey||event.altKey||event.metaKey)return true;
    const key=event.key.toLowerCase();
    if(key==='c'&&term.hasSelection()){writeClipboard(term.getSelection()).then(()=>toast('已复制终端内容')).catch(err=>toast(err.message,true));return false}
    if(key==='v'){readClipboard().then(text=>{if(text)term.paste(text)}).catch(err=>toast(err.message,true));return false}
    return true;
  });
  term.onData(data=>sendTerminalInput(tab,data));
  term.onResize(({cols,rows})=>{syncTerminalSize(tab,cols,rows);if(tab.agentAutocompleteOpen)positionTerminalAgentAutocomplete(tab)});
  host.addEventListener('pointerdown',event=>{if(tab.agentAutocompleteOpen&&!tab.agentAutocomplete.contains(event.target))hideTerminalAgentAutocomplete(tab)});
  host.addEventListener('contextmenu',event=>showTerminalMenu(event,tab));
  state.tabs.push(tab); renderTabs(); activateTab(id); saveTabs(); return tab;
}
function activateTab(id){
  if(id)hideHostManager();
  state.tabs.forEach(tab=>{if(tab.id!==id)hideTerminalAgentAutocomplete(tab)});
  const previous = activeTab();
  state.activeId=id; $$('.terminal-host').forEach(x=>x.classList.toggle('active',x.dataset.id===id));
  $$('.terminal-tab').forEach(x=>x.classList.toggle('active',x.dataset.id===id));
  $('#welcome').classList.toggle('hidden',!!id); const tab=activeTab();
  switchAgentDraft(previous, tab);
  if(tab){scheduleTerminalFit(tab,true);if(tab.agentBuffer==='/agent ')requestAnimationFrame(()=>showTerminalAgentAutocomplete(tab));$('#sftp-path').value=tab.last_path||'.'; loadSftp();}
  renderAgentChat();
  loadSystemInfo();
}
function renderTabs(){
  const root=$('#terminal-tabs'); root.replaceChildren();
  state.tabs.forEach(tab=>{const el=document.createElement('div');el.className='terminal-tab'+(tab.id===state.activeId?' active':'');el.dataset.id=tab.id;el.draggable=true;
    const dot=document.createElement('span');dot.className='status-dot '+tab.status;const title=document.createElement('span');title.className='tab-title';title.textContent=tab.title;title.title='双击重命名';const close=document.createElement('button');close.className='tab-close';close.textContent='×';
    el.append(dot,title,close);el.onclick=()=>activateTab(tab.id);el.oncontextmenu=async e=>{e.preventDefault();const action=await themedInput('标签操作：reconnect / rename / close');if(action==='reconnect'){activateTab(tab.id);tab.server_id?connectTab(tab,{server_id:tab.server_id}):openConnect({name:tab.title})}else if(action==='rename'){const name=await themedInput('标签名称',tab.title);if(name?.trim()){tab.title=name.trim();renderTabs();saveTabs()}}else if(action==='close')closeTab(tab)};title.ondblclick=async e=>{e.stopPropagation();const name=await themedInput('标签名称',tab.title);if(name?.trim()){tab.title=name.trim();renderTabs();saveTabs()}};close.onclick=e=>{e.stopPropagation();closeTab(tab)};
    el.ondragstart=()=>el.classList.add('dragging');el.ondragend=()=>el.classList.remove('dragging');el.ondragover=e=>e.preventDefault();el.ondrop=e=>{e.preventDefault();const from=$('.terminal-tab.dragging');if(!from||from===el)return;const a=state.tabs.findIndex(t=>t.id===from.dataset.id),b=state.tabs.findIndex(t=>t.id===tab.id);const [m]=state.tabs.splice(a,1);state.tabs.splice(b,0,m);renderTabs();saveTabs()};root.append(el);
  }); updateCount();
}
async function closeTab(tab){
  if(tab.status==='connected'&&!await themedConfirm(`关闭 ${tab.title} 并断开 SSH？`))return;
  clearAgentFiles(tab);
  if(tab.agentProcessTimer)clearInterval(tab.agentProcessTimer);tab.agentAbortController?.abort();tab.quickAgentAbort?.abort();
  if(tab.ws?.readyState===WebSocket.OPEN){tab.ws.send(JSON.stringify({type:'close'}));tab.ws.close()}
  tab.term.dispose();tab.host.remove();const i=state.tabs.indexOf(tab);state.tabs.splice(i,1);
  const nextId = state.activeId === tab.id ? state.tabs[Math.max(0,i-1)]?.id || null : state.activeId;
  renderTabs();activateTab(nextId);saveTabs();
}
function updateCount(){const n=state.tabs.filter(t=>t.status==='connected').length;$('#connection-count').textContent=`${n} 个连接`;const desktop=window.pywebview?.api;if(desktop?.set_active_connections)Promise.resolve(desktop.set_active_connections(n)).catch(()=>{})}

function openConnect(prefill={},reuseTab=null){
  const f=$('#connect-form'),saveOnly=!!prefill.saveOnly;f.reset();f.dataset.reuseTabId=reuseTab?.id||'';f.dataset.saveOnly=String(saveOnly);f.elements.port.value=prefill.port||22;Object.entries(prefill).forEach(([k,v])=>{if(f.elements[k]&&v!=null)f.elements[k].value=v});
  updateSSHKeyOptions();
  f.elements.save.checked=!!prefill.forceSave||saveOnly;$('#connect-save-field').classList.toggle('hidden',saveOnly);$('#connect-dialog-title').textContent=saveOnly?'新建主机':'新建 SSH 连接';$('#connect-submit').textContent=saveOnly?'保存主机':'连接';authFields(); $('#connect-dialog').showModal();
}
function authFields(){const f=$('#connect-form'),key=f.elements.auth_type.value==='private_key',saved=!!f.elements.ssh_key_id.value;$$('.key-field').forEach(x=>x.classList.toggle('hidden',!key));$$('.manual-key-field').forEach(x=>x.classList.toggle('hidden',!key||saved));$('.password-field').classList.toggle('hidden',key)}
$('#connect-form').elements.auth_type.addEventListener('change',authFields);
$('#connect-form').elements.ssh_key_id.addEventListener('change',authFields);
$('#connect-form').addEventListener('submit',async e=>{e.preventDefault();const f=e.target,d=Object.fromEntries(new FormData(f));let serverId=d.server_id?Number(d.server_id):null;
  const payload={name:d.name||d.host,host:d.host,port:Number(d.port),username:d.username,auth_type:d.auth_type,password:d.password||null,private_key:d.private_key||null,passphrase:d.passphrase||null,ssh_key_id:d.ssh_key_id?Number(d.ssh_key_id):null,note:''};
  try{if(d.save||f.dataset.saveOnly==='true'){const saved=await api('/api/servers',{method:'POST',body:JSON.stringify(payload)});serverId=saved.id;await loadServers()}
    if(f.dataset.saveOnly==='true'){$('#connect-dialog').close();toast('主机已保存');return}
    const reused=state.tabs.find(t=>t.id===f.dataset.reuseTabId),tab=reused||newTerminal({title:payload.name,server_id:serverId});tab.title=payload.name;tab.server_id=serverId;renderTabs();saveTabs();$('#connect-dialog').close();connectTab(tab,serverId?{server_id:serverId}:payload);
  }catch(err){if(err.message.includes('锁定'))openVault();toast(err.message,true)}});
function connectTab(tab,connection){
  clearAgentFiles(tab);tab.agentStatus=null;
  tab.sessionId=null;
  tab.agentAbortController?.abort();
  fitTerminal(tab);
  const reconnecting=tab.localPromptShown;if(tab.ws?.readyState===WebSocket.OPEN)tab.ws.close();tab.status='connecting';tab.localInput='';tab.typedLine='';tab.lastCommand='';tab.lastCommandStart=null;tab.agentBuffer=null;tab.localPromptShown=false;renderTabs();renderAgentChat();writeAtTerminalBottom(tab,`\x1b[33m${reconnecting?'正在重新连接':'正在连接'}…\x1b[0m\r\n`);
  const proto=location.protocol==='https:'?'wss':'ws';const ws=new WebSocket(`${proto}://${location.host}/ws/terminal`);tab.ws=ws;
  ws.onopen=()=>{let payload={type:'connect',cols:tab.term.cols,rows:tab.term.rows,...connection};ws.send(JSON.stringify(payload))};
  ws.onmessage=e=>{if(tab.ws!==ws)return;const m=JSON.parse(e.data);if(m.type==='connected'){tab.status='connected';tab.sessionId=m.session_id;tab.agentRestoring=false;resumeAgentChat(tab,m.host_changed);fitTerminal(tab);tab.term.writeln('\x1b[32m已连接\x1b[0m');renderTabs();renderAgentChat();scheduleTerminalFit(tab,true);loadSftp();loadSystemInfo();loadServers()}
    else if(m.type==='output'&&!tab.localPromptShown&&(tab.status==='connecting'||tab.status==='connected')){const bytes=Uint8Array.from(atob(m.data),c=>c.charCodeAt(0));tab.term.write(bytes)}
    else if(m.type==='host_key')showHostKeyDialog(ws,m)
    else if(m.type==='error'){tab.status='error';renderTabs();renderAgentChat();showReconnectPrompt(tab,m.message);toast(m.message,true)}else if(m.type==='disconnected'){tab.status='idle';renderTabs();renderAgentChat();showReconnectPrompt(tab);loadSystemInfo()}};
  ws.onerror=()=>{if(tab.ws!==ws)return;tab.status='error';renderTabs();renderAgentChat();showReconnectPrompt(tab,'连接失败')};ws.onclose=()=>{if(pendingHostKey?.ws===ws){pendingHostKey=null;if($('#host-key-dialog').open)$('#host-key-dialog').close()}if(tab.ws!==ws)return;if(tab.status==='connected'||tab.status==='connecting'){tab.status='idle';renderTabs();renderAgentChat();showReconnectPrompt(tab);loadSftp();loadSystemInfo()}};
}
function markTabDisconnected(tab){if(!tab||tab.status==='idle'&&!tab.sessionId)return;tab.status='idle';tab.sessionId=null;if(tab.ws?.readyState===WebSocket.OPEN)tab.ws.close();renderTabs();renderAgentChat();showReconnectPrompt(tab);loadSftp();loadSystemInfo()}

function formatBytes(value){if(!value)return '0M';const units=['B','K','M','G','T'];let n=value,i=0;while(n>=1024&&i<units.length-1){n/=1024;i++}return `${n>=10||i<2?Math.round(n):n.toFixed(1)}${units[i]}`}
function formatUptime(seconds){seconds=Math.max(0,Number(seconds)||0);const days=Math.floor(seconds/86400),hours=Math.floor(seconds%86400/3600),minutes=Math.floor(seconds%3600/60);return [days&&`${days}天`,hours&&`${hours}小时`,(!days&&minutes||(!days&&!hours))&&`${minutes}分钟`].filter(Boolean).join(' ')}
function setMetric(name,percent,value,detail){percent=Math.max(0,Math.min(100,Number(percent)||0));$(`#${name}-bar`).style.width=`${percent}%`;$(`#${name}-value`).textContent=value;if(detail!==undefined)$(`#${name}-detail`).textContent=detail}
function resetSystemInfo(){$('#system-ip').textContent='--';$('#copy-system-ip').disabled=true;$('#system-uptime').textContent='--';$('#system-load').textContent='--, --, --';setMetric('cpu',0,'--');setMetric('memory',0,'--','--/--');setMetric('swap',0,'--','--/--')}
let systemInfoRequest=0;
async function loadSystemInfo(){const tab=activeTab(),request=++systemInfoRequest;if(!tab?.sessionId)return resetSystemInfo();try{const data=await api(`/api/system-info?session_id=${encodeURIComponent(tab.sessionId)}`);if(request!==systemInfoRequest||tab!==activeTab())return;$('#system-ip').textContent=data.ip;$('#copy-system-ip').disabled=false;$('#system-uptime').textContent=formatUptime(data.uptime);$('#system-load').textContent=data.load.join(', ');const memoryPercent=data.memory_total?data.memory_used*100/data.memory_total:0,swapPercent=data.swap_total?data.swap_used*100/data.swap_total:0;setMetric('cpu',data.cpu_percent,`${Math.round(data.cpu_percent)}%`);setMetric('memory',memoryPercent,`${Math.round(memoryPercent)}%`,`${formatBytes(data.memory_used)}/${formatBytes(data.memory_total)}`);setMetric('swap',swapPercent,`${Math.round(swapPercent)}%`,`${formatBytes(data.swap_used)}/${formatBytes(data.swap_total)}`)}catch(err){if(request!==systemInfoRequest)return;resetSystemInfo();if((err.status===404||err.status===410)&&tab.sessionId)markTabDisconnected(tab)}}
$('#copy-system-ip').onclick=async()=>{const ip=$('#system-ip').textContent;if(ip==='--')return;try{await writeClipboard(ip);toast('IP 已复制')}catch{toast('复制失败',true)}};
$('#system-info-toggle').onclick=()=>{const collapsed=$('#system-info').classList.toggle('collapsed');$('#system-info-toggle').setAttribute('aria-expanded',String(!collapsed))};
setInterval(()=>{if(!document.hidden)loadSystemInfo()},5000);

async function disconnectTerminal(tab){if(!await themedConfirm(`断开 ${tab.title} 的 SSH 连接？`,{title:'断开连接',confirmText:'断开',danger:true}))return;if(tab.ws?.readyState===WebSocket.OPEN)tab.ws.send(JSON.stringify({type:'close'}));tab.ws?.close()}
function showTerminalMenu(event,tab){const connected=tab.status==='connected',hasSelection=tab.term.hasSelection();showContextMenu(event,[
  {label:'复制',disabled:!hasSelection,run:async()=>{await writeClipboard(tab.term.getSelection());toast('已复制终端内容')}},
  {label:'粘贴',disabled:!connected,run:async()=>{const text=await readClipboard();if(text)sendTerminalInput(tab,text);tab.term.focus()}},
  {label:'Agent 命令',disabled:!connected,run:()=>{sendTerminalInput(tab,'/agent ');tab.term.focus()}},
  null,
  {label:'全选终端内容',run:()=>{tab.term.selectAll();tab.term.focus()}},
  {label:'清空终端显示',run:()=>{tab.term.clear();tab.term.focus()}},
  null,
  ...(connected||tab.status==='connecting'?[{label:'断开连接',run:()=>disconnectTerminal(tab)}]:[{label:'重新连接',run:()=>reconnectTab(tab)}]),
  {label:'关闭标签页',run:()=>closeTab(tab)}
])}

export { activateTab, fitTerminal, loadServers, newTerminal, openVault, reconnectTab, scheduleTerminalFit, sendTerminalInput, showReconnectPrompt, updateSSHKeyOptions };
