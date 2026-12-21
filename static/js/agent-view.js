import { $, api, toast, uid } from './core.js';
import { state, activeTab } from './state.js';
import { writeClipboard } from './menus.js';
import { renderAgentFiles } from './attachments.js';
import { renderAgentStatus } from './agent-status.js';
import { renderAgentPlan } from './agent-plan.js';

function agentEntry(tab,entry){tab.agentChat.push(entry);renderAgentChat();return entry}
function agentProcessLabel(process){
  const seconds=Math.max(0,Math.round(((process.completedAt||Date.now())-process.startedAt)/1000));
  const status=process.status==='running'?'处理中':process.status==='failed'?'处理失败':process.status==='stopped'?'已停止':'已处理';
  return status+' '+seconds+'s'
}
function startAgentProcess(tab){
  if(tab.agentProcessTimer)clearInterval(tab.agentProcessTimer);const process={kind:'process',id:uid(),status:'running',startedAt:Date.now(),completedAt:null,open:true,items:[],currentText:null};tab.agentProcess=process;agentEntry(tab,process);
  tab.agentProcessTimer=setInterval(()=>{if(process.status!=='running')return;const label=$(`.agent-process[data-process-id="${process.id}"] .agent-process-label`);if(label)label.textContent=agentProcessLabel(process)},1000);return process
}
function settleAgentRetry(process,status='done'){const item=process?.retryItem;if(!item||item.status!=='running')return;item.status=status;item.text=status==='failed'?`重试失败（共 ${item.count} 次）`:`重试成功（共 ${item.count} 次）`}
function completeAgentProcess(tab,status='done'){const process=tab.agentProcess;if(!process||process.status!=='running')return;process.status=status;process.completedAt=Date.now();process.open=false;if(process.currentThinking){process.currentThinking.status=status==='failed'?'failed':'done';process.currentThinking.text=status==='failed'?'思考中断':'思考完成';process.currentThinking=null}settleAgentRetry(process,status);if(tab.agentProcessTimer){clearInterval(tab.agentProcessTimer);tab.agentProcessTimer=null}}
function renderAgentProcess(process){
  const root=document.createElement('section');root.className=`agent-process ${process.status}`;root.dataset.processId=process.id;const toggle=document.createElement('button');toggle.type='button';toggle.className='agent-process-toggle';toggle.setAttribute('aria-expanded',String(process.open));const label=document.createElement('span');label.className='agent-process-label';label.textContent=agentProcessLabel(process);const chevron=document.createElement('span');chevron.className='agent-process-chevron';chevron.setAttribute('aria-hidden','true');toggle.append(label,chevron);const body=document.createElement('div');body.className='agent-process-body';body.hidden=!process.open;
  for(const item of process.items){if(item.type==='text'){const note=document.createElement('div');note.className='agent-process-note';note.append(renderAgentChatMarkdown(item.text));body.append(note);continue}const row=document.createElement('div');row.className=`agent-activity ${item.status||''}${item.type==='command'?' agent-command':''}${item.type==='retry'?' agent-retry':''}`;const label=document.createElement('span');label.className='agent-activity-label';label.textContent=item.text;label.title=item.text;row.append(label);if(item.output){const output=document.createElement('pre');output.className='agent-command-output';output.textContent=item.output;row.append(output)}body.append(row)}
  toggle.onclick=()=>{process.open=!process.open;body.hidden=!process.open;toggle.setAttribute('aria-expanded',String(process.open))};root.append(toggle,body);return root
}
function appendAgentMarkdownInline(parent,text){
  const pattern=/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_([^_\n]+)_|\[[^\]\n]+\]\([^)\n]+\))/g;let cursor=0,match;
  while((match=pattern.exec(text))){if(match.index>cursor)parent.append(document.createTextNode(text.slice(cursor,match.index)));const token=match[0];let node;if(token.startsWith('`')){node=document.createElement('code');node.textContent=token.slice(1,-1)}else if(token.startsWith('**')||token.startsWith('__')){node=document.createElement('strong');node.textContent=token.slice(2,-2)}else if(token.startsWith('*')||token.startsWith('_')){node=document.createElement('em');node.textContent=token.slice(1,-1)}else{const parts=token.match(/^\[([^\]]+)\]\(([^)]+)\)$/),url=parts?.[2]?.trim()||'';if(/^https?:\/\//i.test(url)){node=document.createElement('a');node.href=url;node.target='_blank';node.rel='noopener noreferrer';node.textContent=parts[1]}else node=document.createTextNode(token)}parent.append(node);cursor=match.index+token.length}if(cursor<text.length)parent.append(document.createTextNode(text.slice(cursor)))
}
function agentTableCells(line){let value=line.trim();if(!value.includes('|'))return null;if(value.startsWith('|'))value=value.slice(1);if(value.endsWith('|'))value=value.slice(0,-1);const cells=[];let cell='',escaped=false;for(const char of value){if(escaped){cell+=char;escaped=false;continue}if(char==='\\'){cell+=char;escaped=true;continue}if(char==='|'){cells.push(cell.trim());cell='';continue}cell+=char}cells.push(cell.trim());return cells}
function agentTableBlock(lines,index){const header=agentTableCells(lines[index]||''),alignment=agentTableCells(lines[index+1]||'');return header&&alignment&&alignment.length===header.length&&alignment.every(cell=>/^:?-{3,}:?$/.test(cell))?{header,alignment}:null}
function renderAgentChatMarkdown(value=''){
  const root=document.createElement('div');root.className='agent-markdown';const lines=String(value).replace(/\r\n?/g,'\n').split('\n');
  for(let i=0;i<lines.length;){const line=lines[i];if(!line.trim()){i++;continue}const fence=line.match(/^\s*```\s*([^ ]*)\s*$/);if(fence){const pre=document.createElement('pre'),code=document.createElement('code');code.dataset.language=fence[1]||'';const body=[];i++;while(i<lines.length&&!/^\s*```/.test(lines[i]))body.push(lines[i++]);if(i<lines.length)i++;code.textContent=body.join('\n');pre.append(code);root.append(pre);continue}const heading=line.match(/^\s*(#{1,4})\s+(.+)$/);if(heading){const el=document.createElement(`h${heading[1].length}`);appendAgentMarkdownInline(el,heading[2]);root.append(el);i++;continue}if(/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)){root.append(document.createElement('hr'));i++;continue}const tableBlock=agentTableBlock(lines,i);if(tableBlock){const {header,alignment}=tableBlock,table=document.createElement('table'),thead=document.createElement('thead'),headRow=document.createElement('tr');header.forEach((cell,index)=>{const th=document.createElement('th');th.style.textAlign=alignment[index].startsWith(':')&&alignment[index].endsWith(':')?'center':alignment[index].endsWith(':')?'right':'left';appendAgentMarkdownInline(th,cell);headRow.append(th)});thead.append(headRow);table.append(thead);const tbody=document.createElement('tbody');i+=2;while(i<lines.length){const cells=agentTableCells(lines[i]);if(!cells)break;const tr=document.createElement('tr');header.forEach((_,index)=>{const td=document.createElement('td');td.style.textAlign=headRow.childNodes[index].style.textAlign;appendAgentMarkdownInline(td,cells[index]||'');tr.append(td)});tbody.append(tr);i++}table.append(tbody);root.append(table);continue}const list=line.match(/^\s*(?:([-+*])|(\d+)\.)\s+(.+)$/);if(list){const ordered=!!list[2],el=document.createElement(ordered?'ol':'ul');while(i<lines.length){const item=lines[i].match(/^\s*(?:([-+*])|(\d+)\.)\s+(.+)$/);if(!item||!!item[2]!==ordered)break;const li=document.createElement('li');appendAgentMarkdownInline(li,item[3]);el.append(li);i++}root.append(el);continue}if(/^\s*>/.test(line)){const quote=document.createElement('blockquote');while(i<lines.length&&/^\s*>/.test(lines[i])){if(quote.childNodes.length)quote.append(document.createElement('br'));appendAgentMarkdownInline(quote,lines[i].replace(/^\s*>\s?/,''));i++}root.append(quote);continue}const paragraph=document.createElement('p'),paragraphStart=i;while(i<lines.length&&lines[i].trim()&&!/^\s*(?:```|#{1,4}\s|>|[-+*]\s+|\d+\.\s+)/.test(lines[i])&&!agentTableBlock(lines,i)){if(paragraph.childNodes.length)paragraph.append(document.createElement('br'));appendAgentMarkdownInline(paragraph,lines[i++])}if(i===paragraphStart){appendAgentMarkdownInline(paragraph,lines[i]);i++}root.append(paragraph)}return root
}
function renderAgentApproval(tab){
  const root=$('#agent-approval-popover'),approval=tab?.agentApproval;if(!approval){root.classList.add('hidden');return}root.classList.remove('hidden');$('#agent-approval-title').textContent=approval.title||'请求执行权限';$('#agent-approval-reason').textContent=approval.reason||'该命令可能造成不可逆变更';$('#agent-approval-command').textContent=approval.command||'';$('#agent-approval-yes').disabled=!!approval.submitting;$('#agent-approval-no').disabled=!!approval.submitting
}
function renderAgentPermissionMode(tab){
  const button=$('#agent-permission-mode'),full=state.sidebarAgentPermissionMode==='full_access';if(full||tab?.agentBusy)state.sidebarAgentPermissionPrompt=false;const confirming=state.sidebarAgentPermissionPrompt;button.textContent=full?'完全访问':'请求批准';button.classList.toggle('full-access',full);button.setAttribute('aria-pressed',String(full));button.setAttribute('aria-expanded',String(confirming));button.disabled=!!tab?.agentBusy;$('#agent-permission-confirm').classList.toggle('hidden',!confirming)
}
function answerAgentPermissionMode(enable){
  if(!state.sidebarAgentPermissionPrompt)return;state.sidebarAgentPermissionPrompt=false;if(enable){state.sidebarAgentPermissionMode='full_access';sessionStorage.setItem('coshell-sidebar-agent-permission-mode',state.sidebarAgentPermissionMode)}renderAgentChat();$('#agent-permission-mode').focus()
}
async function answerAgentApproval(approved){
  const tab=activeTab(),pending=tab?.agentApproval;if(!tab||!pending||pending.submitting)return;pending.submitting=true;renderAgentApproval(tab);try{await api('/api/agent/approval',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,approval_id:pending.approval_id,approved})});if(tab.agentApproval===pending)tab.agentApproval=null;renderAgentChat()}catch(err){if(tab.agentApproval===pending){pending.submitting=false;renderAgentApproval(tab)}toast(err.message,true)}
}
const AGENT_WELCOME_PROMPTS=[
  '帮我看看服务器现在运行得怎么样',
  '检查一下磁盘空间，找出占用最多的目录',
  '查询 GitHub 仓库文档并在服务器上部署',
  '帮我排查 Nginx 启动失败的原因',
  '分析最近的错误日志并给出修复建议',
  '检查网站是否正常，并定位访问变慢的原因',
  '帮我配置 HTTPS 证书和自动续期',
  '把本地配置文件上传到服务器并安全替换',
  '查找最新版 Docker 安装方法并完成安装',
  '整理这台服务器的安全风险和优化建议',
];
let agentWelcomePromptIndex=0,agentWelcomeTypewriterTimer=null;
function stopAgentWelcomeTypewriter(){if(agentWelcomeTypewriterTimer!==null){clearTimeout(agentWelcomeTypewriterTimer);agentWelcomeTypewriterTimer=null}}
function startAgentWelcomeTypewriter(){
  stopAgentWelcomeTypewriter();const target=$('#agent-welcome-prompt');if(!target)return;
  if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){target.textContent=AGENT_WELCOME_PROMPTS[agentWelcomePromptIndex];return}
  let length=0,deleting=false;
  const tick=()=>{if(!target.isConnected){agentWelcomeTypewriterTimer=null;return}const prompt=AGENT_WELCOME_PROMPTS[agentWelcomePromptIndex];length+=deleting?-1:1;target.textContent=prompt.slice(0,length);let delay=deleting?45:90;if(!deleting&&length===prompt.length){deleting=true;delay=1800}else if(deleting&&length===0){deleting=false;agentWelcomePromptIndex=(agentWelcomePromptIndex+1)%AGENT_WELCOME_PROMPTS.length;delay=320}agentWelcomeTypewriterTimer=setTimeout(tick,delay)};
  tick()
}
function createAgentMessageCopyButton(text){
  const button=document.createElement('button');button.type='button';button.className='agent-message-copy';button.title='复制此消息';button.setAttribute('aria-label','复制此消息');
  button.onclick=async()=>{try{await writeClipboard(text);toast('聊天内容已复制')}catch(err){toast(err.message||'复制失败',true)}};
  return button
}
function renderAgentChat(){
  const tab=activeTab(),root=$('#agent-chat'),input=$('#agent-chat-input'),send=$('#agent-chat-send'),attach=$('#agent-attach-terminal'),contextTag=$('#agent-terminal-context-tag'),pendingContext=tab?.agentPendingContext;stopAgentWelcomeTypewriter();root.replaceChildren();
  $('#agent-session-label').textContent=tab?`${tab.title} · ${tab.status==='connected'?'已连接':'未连接'}`:'未连接终端';
  if(!tab||!tab.agentChat.length){root.innerHTML='<div class="agent-welcome"><span>✦</span><strong>SSH Agent</strong><p class="agent-welcome-prompt" aria-hidden="true"><span id="agent-welcome-prompt"></span></p></div>';startAgentWelcomeTypewriter()}
  else for(const entry of tab.agentChat){
    if(entry.kind==='process'){root.append(renderAgentProcess(entry));continue}
    if(entry.kind==='plan'){
      root.append(renderAgentPlan(entry, tab.agentBusy && entry===tab.agentChat.at(-1)));
      continue;
    }
    const el=document.createElement('div');
    el.className=`agent-message ${entry.role}${entry.error?' error':''}`;
    el.append(renderAgentChatMarkdown(entry.text));
    if(entry.role==='user'&&Array.isArray(entry.files)&&entry.files.length){
      const files=document.createElement('span');
      files.className='agent-sent-files';
      files.textContent='附件：'+entry.files.join('、');
      el.append(files)
    }
    if(entry.role==='assistant')el.append(createAgentMessageCopyButton(entry.text));
    root.append(el)
  }
  renderAgentFiles(tab);
  renderAgentStatus(tab);
  const disconnected=!tab||tab.status!=='connected'||!!tab.agentRestoring,busy=!!tab?.agentBusy||!!tab?.agentRestoring;input.disabled=disconnected||busy;send.disabled=disconnected;attach.disabled=disconnected||busy;$('#agent-history').disabled=!tab||busy;attach.setAttribute('aria-pressed',String(!!pendingContext));contextTag.classList.toggle('hidden',!pendingContext);contextTag.parentElement.classList.toggle('has-terminal-context',!!pendingContext);$('#agent-terminal-context-label').textContent=pendingContext?`已插入终端内容 ${pendingContext.lineCount}行`:'';send.classList.toggle('primary',!busy);send.classList.toggle('stop',busy);send.textContent=busy?'■':'↑';send.setAttribute('aria-label',busy?'停止当前任务':'发送');send.title=busy?'停止当前任务':'发送';renderAgentApproval(tab);renderAgentPermissionMode(tab);root.scrollTop=root.scrollHeight
}

$('#agent-approval-yes').onclick=()=>answerAgentApproval(true);
$('#agent-approval-no').onclick=()=>answerAgentApproval(false);
$('#agent-permission-confirm-yes').onclick=()=>answerAgentPermissionMode(true);
$('#agent-permission-confirm-no').onclick=()=>answerAgentPermissionMode(false);
$('#agent-permission-mode').onclick=()=>{const tab=activeTab();if(tab?.agentBusy)return;const full=state.sidebarAgentPermissionMode==='full_access';if(full){state.sidebarAgentPermissionMode='request_approval';state.sidebarAgentPermissionPrompt=false;sessionStorage.setItem('coshell-sidebar-agent-permission-mode',state.sidebarAgentPermissionMode);renderAgentChat();return}state.sidebarAgentPermissionPrompt=!state.sidebarAgentPermissionPrompt;renderAgentChat();if(state.sidebarAgentPermissionPrompt)$('#agent-permission-confirm-no').focus()};

export { agentEntry, completeAgentProcess, renderAgentChat, settleAgentRetry, startAgentProcess };
