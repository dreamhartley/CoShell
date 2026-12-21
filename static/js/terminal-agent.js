import { $, $$, api } from './core.js';
import { state } from './state.js';
import { recentTerminalContext } from './terminal-context.js';
import { renderAgentChat } from './agent-view.js';

function rawTerminalInput(tab,data){if(tab.ws?.readyState!==WebSocket.OPEN||tab.status!=='connected')return;const bytes=new TextEncoder().encode(data);let binary='';for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));tab.ws.send(JSON.stringify({type:'input',encoding:'base64',data:btoa(binary)}))}
function eraseTerminalCells(term,width){if(width>0)term.write('\b'.repeat(width)+' '.repeat(width)+'\b'.repeat(width))}
function eraseLocalInput(term,text){for(const char of [...text].reverse())eraseTerminalCells(term,terminalCellWidth(char))}
function eraseLastLocalCharacter(term,text){const chars=[...text],last=chars.pop()||'';eraseTerminalCells(term,terminalCellWidth(last));return chars.join('')}
function terminalText(value=''){return String(value).replace(/\x1b(?:\[[0-?]*[ -\/]*[@-~]|\][^\x07]*(?:\x07|$))?/g,'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'')}
function terminalLines(value=''){return terminalText(value).replace(/\r\n?/g,'\n').split('\n')}
function renderAgentCommand(value=''){
  const lines=terminalLines(value);while(lines.length&& !lines[0].trim())lines.shift();while(lines.length&& !lines[lines.length-1].trim())lines.pop();
  return lines.map(line=>{const comment=line.trimStart().startsWith('#');return `\x1b[38;5;${comment?'245':'117'}m│ ${line||' '}\x1b[0m`}).join('\r\n')
}
function renderMarkdownInline(value=''){
  const tokens=[];const hold=text=>{const key=`\uE000${tokens.length}\uE001`;tokens.push(text);return key};let text=terminalText(value);
  text=text.replace(/`([^`\n]+)`/g,(_,code)=>hold(`\x1b[38;5;229m\x1b[48;5;236m ${code} \x1b[0m`));
  text=text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g,(_,label,url)=>hold(`\x1b[4;38;5;111m${label}\x1b[0m \x1b[90m(${url})\x1b[0m`));
  text=text.replace(/\*\*([^*\n]+)\*\*/g,'\x1b[1m$1\x1b[0m').replace(/__([^_\n]+)__/g,'\x1b[1m$1\x1b[0m');
  text=text.replace(/~~([^~\n]+)~~/g,'\x1b[9m$1\x1b[0m');
  text=text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,'$1\x1b[3m$2\x1b[0m').replace(/(^|[^_])_([^_\n]+)_(?!_)/g,'$1\x1b[3m$2\x1b[0m');
  return text.replace(/\uE000(\d+)\uE001/g,(_,index)=>tokens[Number(index)]||'')
}
function markdownTableCells(line=''){
  let text=line.trim();if(!text.includes('|'))return null;if(text.startsWith('|'))text=text.slice(1);if(text.endsWith('|'))text=text.slice(0,-1);
  const cells=[];let cell='',escaped=false;for(const char of text){if(escaped){cell+=char;escaped=false;continue}if(char==='\\'){escaped=true;continue}if(char==='|'){cells.push(cell.trim());cell='';continue}cell+=char}if(escaped)cell+='\\';cells.push(cell.trim());return cells
}
function markdownTableAlignment(line=''){
  const cells=markdownTableCells(line);if(!cells||!cells.length||cells.some(cell=>!/^:?(?:-{3,}|─{3,}):?$/.test(cell.replace(/\s/g,''))))return null;
  return cells.map(cell=>{const value=cell.replace(/\s/g,'');return value.startsWith(':')&&value.endsWith(':')?'center':value.endsWith(':')?'right':'left'})
}
function terminalCellWidth(value=''){
  const text=terminalText(value).replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g,'');let width=0;for(const char of text){const cp=char.codePointAt(0);if(cp===0x200d||(cp>=0xfe00&&cp<=0xfe0f)||(/\p{Mark}/u.test(char)))continue;width+=(cp>=0x1100&&(cp<=0x115f||cp===0x2329||cp===0x232a||(cp>=0x2e80&&cp<=0xa4cf&&cp!==0x303f)||(cp>=0xac00&&cp<=0xd7a3)||(cp>=0xf900&&cp<=0xfaff)||(cp>=0xfe10&&cp<=0xfe19)||(cp>=0xfe30&&cp<=0xfe6f)||(cp>=0xff00&&cp<=0xff60)||(cp>=0xffe0&&cp<=0xffe6)||(cp>=0x1f300&&cp<=0x1faff)||(cp>=0x20000&&cp<=0x3fffd)))?2:1}return width
}
function renderMarkdownTable(rows,alignments){
  const columns=Math.max(...rows.map(row=>row.length),alignments.length);const widths=Array.from({length:columns},(_,index)=>Math.max(3,...rows.map(row=>terminalCellWidth(row[index]||''))));
  const border=(left,middle,right,fill='─')=>left+widths.map(width=>fill.repeat(width+2)).join(middle)+right;
  const renderRow=(row,header=false)=>'│'+widths.map((width,index)=>{const value=renderMarkdownInline(row[index]||''),space=width-terminalCellWidth(value),alignment=alignments[index]||'left';let before=0,after=space;if(alignment==='right'){before=space;after=0}else if(alignment==='center'){before=Math.floor(space/2);after=space-before}return ` ${' '.repeat(before)}${header?'\x1b[1m'+value+'\x1b[0m':value}${' '.repeat(after)} `}).join('│')+'│';
  const output=[border('┌','┬','┐'),renderRow(rows[0],true),border('├','┼','┤')];rows.slice(1).forEach(row=>output.push(renderRow(row)));output.push(border('└','┴','┘'));return output
}
function renderAgentMarkdown(value=''){
  const lines=terminalText(value).replace(/\r\n/g,'\n').split('\n');let inCode=false,language='';const output=[];
  for(let lineIndex=0;lineIndex<lines.length;lineIndex++){const raw=lines[lineIndex];
    const fence=raw.match(/^\s*```\s*([^`]*)$/);if(fence){if(!inCode){inCode=true;language=fence[1].trim();if(language)output.push(`\x1b[90m[${language}]\x1b[0m`)}else{inCode=false;language=''}continue}
    if(inCode){output.push(`\x1b[38;5;252m\x1b[48;5;236m ${raw||' '} \x1b[0m`);continue}
    const tableHeader=markdownTableCells(raw),tableAlignments=lineIndex+1<lines.length?markdownTableAlignment(lines[lineIndex+1]):null;
    if(tableHeader&&tableAlignments&&tableHeader.length===tableAlignments.length){const rows=[tableHeader];lineIndex+=2;while(lineIndex<lines.length){const row=markdownTableCells(lines[lineIndex]);if(!row)break;rows.push(row);lineIndex++}lineIndex--;output.push(...renderMarkdownTable(rows,tableAlignments));continue}
    let match;if((match=raw.match(/^\s*(#{1,6})\s+(.+)$/))){const color=match[1].length<=2?'117':'111';output.push(`\x1b[1;38;5;${color}m${renderMarkdownInline(match[2])}\x1b[0m`);continue}
    if(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(raw)){output.push('\x1b[90m────────────────────────────────────────\x1b[0m');continue}
    if((match=raw.match(/^(\s*)[-*+]\s+(.+)$/))){output.push(`${match[1]}\x1b[38;5;111m•\x1b[0m ${renderMarkdownInline(match[2])}`);continue}
    if((match=raw.match(/^(\s*)\d+[.)]\s+(.+)$/))){const number=raw.trim().match(/^\d+/)?.[0]||'1';output.push(`${match[1]}\x1b[38;5;111m${number}.\x1b[0m ${renderMarkdownInline(match[2])}`);continue}
    if((match=raw.match(/^\s*>\s?(.*)$/))){output.push(`\x1b[38;5;111m│\x1b[0m \x1b[90m${renderMarkdownInline(match[1])}\x1b[0m`);continue}
    if(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(raw)){output.push('\x1b[90m'+raw.replace(/-/g,'─')+'\x1b[0m');continue}
    output.push(renderMarkdownInline(raw))
  }
  if(inCode)output.push('\x1b[0m');return output.join('\r\n')
}

function parseTerminalAgentRequest(value=''){
  let message=value.trim(),explainOnly=false,noContext=false,continueIncident=false;
  if(/^--explain(?:\s|$)/i.test(message)){explainOnly=true;message=message.replace(/^--explain\s*/i,'')}
  if(/^--no-context(?:\s|$)/i.test(message)){noContext=true;message=message.replace(/^--no-context\s*/i,'')}
  if(/^(?:继续|continue)(?:[\s,，:：]|$)/i.test(message)){continueIncident=true;message=message.replace(/^(?:继续|continue)[\s,，:：]*/i,'').trim()||'继续处理刚才的终端故障并验证结果'}
  return {message,explainOnly,noContext,continueIncident}
}
function terminalAgentPermissionModeLabel(mode){return mode==='full_access'?'完全访问模式':'请求批准模式'}
const TERMINAL_AGENT_COMPLETIONS=[
  {value:'--explain ',label:'--explain',description:'只读分析和解释终端问题'},
  {value:'--no-context ',label:'--no-context',description:'不附带最近终端输出'},
  {value:'继续 ',label:'继续',description:'继续处理最近一次终端故障'},
  {value:'mode',label:'mode',description:'查看当前终端 Agent 权限模式'},
  {value:'mode approval',label:'mode approval',description:'高风险命令执行前请求批准'},
  {value:'mode full',label:'mode full',description:'完全访问，执行命令时不请求批准'},
  {value:'clear',label:'clear',description:'清除终端 Agent 临时故障上下文'},
];
function createTerminalAgentAutocomplete(tab){
  const root=document.createElement('div');root.className='terminal-agent-autocomplete hidden';root.setAttribute('role','listbox');root.setAttribute('aria-label','Agent 子命令');
  const title=document.createElement('div');title.className='terminal-agent-autocomplete-title';title.textContent='Agent 子命令';root.append(title);
  TERMINAL_AGENT_COMPLETIONS.forEach((item,index)=>{const button=document.createElement('button');button.type='button';button.className='terminal-agent-autocomplete-option';button.setAttribute('role','option');const command=document.createElement('code');command.textContent=item.label;const description=document.createElement('span');description.textContent=item.description;button.append(command,description);button.onpointerdown=event=>event.preventDefault();button.onmouseenter=()=>{tab.agentAutocompleteIndex=index;renderTerminalAgentAutocompleteSelection(tab)};button.onclick=()=>selectTerminalAgentAutocomplete(tab,index);root.append(button)});
  tab.host.append(root);tab.agentAutocomplete=root
}
function renderTerminalAgentAutocompleteSelection(tab){
  $$('.terminal-agent-autocomplete-option',tab.agentAutocomplete).forEach((option,index)=>{const selected=index===tab.agentAutocompleteIndex;option.classList.toggle('selected',selected);option.setAttribute('aria-selected',String(selected))})
}
function positionTerminalAgentAutocomplete(tab){
  const root=tab.agentAutocomplete,screen=$('.xterm-screen',tab.host);if(!root||!screen||!tab.agentAutocompleteOpen)return;const hostRect=tab.host.getBoundingClientRect(),screenRect=screen.getBoundingClientRect(),cellWidth=screenRect.width/Math.max(1,tab.term.cols),cellHeight=screenRect.height/Math.max(1,tab.term.rows),buffer=tab.term.buffer.active,startColumn=Math.max(0,buffer.cursorX-terminalCellWidth('/agent '));let left=screenRect.left-hostRect.left+startColumn*cellWidth,top=screenRect.top-hostRect.top+(buffer.cursorY+1)*cellHeight;left=Math.max(8,Math.min(left,hostRect.width-root.offsetWidth-8));root.classList.remove('above');if(top+root.offsetHeight>hostRect.height-8){top=Math.max(8,screenRect.top-hostRect.top+buffer.cursorY*cellHeight-root.offsetHeight-4);root.classList.add('above')}root.style.left=`${left}px`;root.style.top=`${top}px`;root.style.visibility='visible'
}
function showTerminalAgentAutocomplete(tab){
  if(tab.id!==state.activeId||tab.agentBuffer!=='/agent '||!tab.agentAutocomplete)return;tab.agentAutocompleteOpen=true;tab.agentAutocompleteIndex=0;tab.agentAutocomplete.classList.remove('hidden');tab.agentAutocomplete.style.visibility='hidden';renderTerminalAgentAutocompleteSelection(tab);requestAnimationFrame(()=>positionTerminalAgentAutocomplete(tab))
}
function hideTerminalAgentAutocomplete(tab){
  if(!tab?.agentAutocomplete)return;tab.agentAutocompleteOpen=false;tab.agentAutocomplete.classList.add('hidden');tab.agentAutocomplete.style.visibility='';tab.agentAutocomplete.classList.remove('above')
}
function selectTerminalAgentAutocomplete(tab,index=tab.agentAutocompleteIndex){
  if(!tab.agentAutocompleteOpen||tab.agentBuffer!=='/agent ')return;const item=TERMINAL_AGENT_COMPLETIONS[index];if(!item)return;tab.agentBuffer+=item.value;tab.term.write(item.value);hideTerminalAgentAutocomplete(tab);tab.term.focus()
}
function handleTerminalAgentAutocompleteKey(tab,data){
  if(!tab.agentAutocompleteOpen)return false;
  if(['\x1b[A','\x1bOA','\x1b[B','\x1bOB'].includes(data)){const direction=data.endsWith('A')?-1:1;tab.agentAutocompleteIndex=(tab.agentAutocompleteIndex+direction+TERMINAL_AGENT_COMPLETIONS.length)%TERMINAL_AGENT_COMPLETIONS.length;renderTerminalAgentAutocompleteSelection(tab);return true}
  if(data==='\t'||data==='\r'||data==='\n'){selectTerminalAgentAutocomplete(tab);return true}
  if(data==='\x1b'){hideTerminalAgentAutocomplete(tab);return true}
  hideTerminalAgentAutocomplete(tab);return false
}
function handleTerminalAgentModeCommand(tab,message=''){
  const match=message.trim().match(/^(?:mode|模式)(?:\s+(.*))?$/i);if(!match)return false;const value=(match[1]||'').trim().toLowerCase();
  if(!value){tab.term.writeln(`\x1b[38;5;111m[终端 Agent 当前为${terminalAgentPermissionModeLabel(tab.quickAgentPermissionMode)}]\x1b[0m\r\n\x1b[90m切换：/agent mode approval 或 /agent mode full\x1b[0m`);return true}
  if(['approval','request','request_approval','ask','请求批准','批准'].includes(value)){tab.quickAgentPermissionMode='request_approval';tab.term.writeln('\x1b[38;5;111m[终端 Agent 已切换为请求批准模式]\x1b[0m');return true}
  if(['full','full_access','access','完全访问'].includes(value)){tab.quickAgentPermissionMode='full_access';tab.term.writeln('\x1b[33m[终端 Agent 已切换为完全访问模式；高风险命令将不再请求授权]\x1b[0m');return true}
  tab.term.writeln('\x1b[31m[未知模式。请使用 /agent mode approval 或 /agent mode full]\x1b[0m');return true
}
async function answerTerminalAgentApproval(tab,approved){
  const pending=tab.quickAgentApproval;if(!pending||pending.submitting)return;pending.submitting=true;try{await api('/api/agent/approval',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,approval_id:pending.approval_id,approved})});if(tab.quickAgentApproval===pending)tab.quickAgentApproval=null;tab.quickApprovalBuffer='';tab.term.writeln(`\x1b[${approved?'38;5;111':'33'}m[已${approved?'批准':'拒绝'}执行该命令]\x1b[0m`)}catch(err){pending.submitting=false;tab.term.writeln(`\x1b[31m[授权响应失败：${terminalText(err.message)}]\x1b[0m\r\n\x1b[1;33m请重新输入 是/否：\x1b[0m`)}
}
function handleTerminalAgentApprovalInput(tab,data){
  if(data.includes('\x03')){tab.quickAgentAbort?.abort();return}
  if(tab.quickAgentApproval?.submitting)return;
  for(const char of data){
    if(char==='\r'||char==='\n'){
      const answer=(tab.quickApprovalBuffer||'').trim().toLowerCase();tab.quickApprovalBuffer='';tab.term.write('\r\n');
      if(['是','y','yes'].includes(answer)){answerTerminalAgentApproval(tab,true);return}
      if(['否','n','no'].includes(answer)){answerTerminalAgentApproval(tab,false);return}
      tab.term.write('\x1b[33m请输入 是 或 否：\x1b[0m');continue
    }
    if(char==='\x7f'||char==='\b'){if(tab.quickApprovalBuffer)tab.quickApprovalBuffer=eraseLastLocalCharacter(tab.term,tab.quickApprovalBuffer);continue}
    if(char>=' '){tab.quickApprovalBuffer=(tab.quickApprovalBuffer||'')+char;tab.term.write(char)}
  }
}
async function resetTerminalAgent(tab){await api('/api/agent/quick-fix/reset',{method:'POST',body:JSON.stringify({session_id:tab.sessionId})});tab.quickIncidentCommandStart=null;tab.term.writeln('\x1b[90m[已清除终端 Agent 的临时故障上下文]\x1b[0m')}
function handleTerminalAgentEvent(tab,event,state){
  if(event.type==='thinking_start'&&!state.thinkingShown){state.thinkingShown=true;tab.term.writeln('\x1b[90m[分析] 正在定位故障原因…\x1b[0m')}
  else if(event.type==='command_approval_required'){tab.quickAgentApproval={...event,submitting:false};tab.quickApprovalBuffer='';tab.term.writeln(`\r\n\x1b[1;33m[Agent 请求执行权限]\x1b[0m\r\n\x1b[33m${terminalText(event.reason||'该命令可能造成不可逆变更')}\x1b[0m\r\n${renderAgentCommand(event.command)}\r\n\x1b[1;33m是否允许执行？请输入 是/否：\x1b[0m`)}
  else if(event.type==='command_approval_resolved'){if(tab.quickAgentApproval?.approval_id===event.approval_id){tab.quickAgentApproval=null;tab.quickApprovalBuffer=''}}
  else if(event.type==='command_start'){state.commandOpen=true;tab.term.writeln(`\r\n\x1b[1;38;5;111m┌─ 检查或修复\x1b[0m\r\n${renderAgentCommand(event.command)}`)}
  else if(event.type==='command_output'){const value=terminalText(event.data||'').replace(/\r?\n/g,'\r\n');if(value)tab.term.write(event.stream==='stderr'?`\x1b[31m${value}\x1b[0m`:value)}
  else if(event.type==='command_end'){state.commandOpen=false;const failed=Number(event.exit_code)!==0;tab.term.writeln(`\r\n\x1b[${failed?'31':'90'}m└─ ${failed?'失败':'完成'} · 退出码 ${event.exit_code}\x1b[0m`)}
  else if(event.type==='activity'){const names={search:'在线搜索',fetch:'读取网页',retry:'自动重试'};tab.term.writeln(`\x1b[90m[${names[event.activity]||'辅助检查'}] ${terminalText(event.label)}\x1b[0m`)}
  else if(event.type==='answer'){state.answerShown=true;tab.term.writeln(`\r\n\x1b[38;5;111mAgent:\x1b[0m ${renderAgentMarkdown(event.message)}${event.limit_reached?'\r\n\x1b[33m已达到本次快速处置上限，可使用 /agent 继续 接着处理。\x1b[0m':''}`)}
  else if(event.type==='cancelled'){state.cancelled=true;tab.term.writeln('\r\n\x1b[33m[终端 Agent 已停止]\x1b[0m')}
  else if(event.type==='error'){state.error=true;tab.term.writeln(`\r\n\x1b[31m[Agent] ${terminalText(event.message)}\x1b[0m`)}
}
async function runAgent(tab,value,context){
  const request=parseTerminalAgentRequest(value);if(/^clear$/i.test(request.message)){try{await resetTerminalAgent(tab)}catch(err){tab.term.writeln(`\x1b[31m[Agent] ${terminalText(err.message)}\x1b[0m`)}finally{rawTerminalInput(tab,'\r')}return}
  if(handleTerminalAgentModeCommand(tab,request.message)){rawTerminalInput(tab,'\r');return}
  if(!request.message){tab.term.writeln('\x1b[33m用法：/agent 帮我解决这个报错 · /agent --explain 解释报错 · /agent mode · /agent clear\x1b[0m');rawTerminalInput(tab,'\r');return}
  const noNewContext=request.continueIncident&&tab.quickIncidentCommandStart===tab.lastCommandStart;const terminalContext=request.noContext||noNewContext?{text:'',lineCount:0,source:'none',redactions:0}:context;if(!request.continueIncident)tab.quickIncidentCommandStart=tab.lastCommandStart;tab.quickAgentBusy=true;tab.quickAgentAbort=new AbortController();const progress={thinkingShown:false,answerShown:false,cancelled:false,error:false,commandOpen:false};
  const sourceName=terminalContext.source==='selection'?'选中内容':terminalContext.source==='last_command'?'上一条命令现场':'最近终端输出';tab.term.writeln(`\x1b[38;5;111m[终端 Agent · ${terminalAgentPermissionModeLabel(tab.quickAgentPermissionMode)} · ${terminalContext.text?`已附带${sourceName} ${terminalContext.lineCount} 行${terminalContext.redactions?`，隐藏 ${terminalContext.redactions} 处敏感信息`:''}`:'未附带终端上下文'} · Ctrl+C 停止]\x1b[0m`);
  renderAgentChat();try{const response=await fetch('/api/agent/quick-fix/stream',{method:'POST',headers:{'Content-Type':'application/json'},signal:tab.quickAgentAbort.signal,body:JSON.stringify({session_id:tab.sessionId,message:request.message,terminal_context:terminalContext.text||null,continue_incident:request.continueIncident,explain_only:request.explainOnly,permission_mode:tab.quickAgentPermissionMode})});if(!response.ok){let detail=response.statusText;try{detail=(await response.json()).detail||detail}catch{}throw new Error(detail)}if(!response.body)throw new Error('当前环境不支持流式响应');const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';while(true){const {value:chunk,done}=await reader.read();buffer+=decoder.decode(chunk||new Uint8Array(),{stream:!done});const lines=buffer.split('\n');buffer=lines.pop()||'';for(const line of lines)if(line.trim())handleTerminalAgentEvent(tab,JSON.parse(line),progress);if(done)break}if(buffer.trim())handleTerminalAgentEvent(tab,JSON.parse(buffer),progress)}catch(err){if(err.name!=='AbortError')tab.term.writeln(`\r\n\x1b[31m[Agent] ${terminalText(err.message)}\x1b[0m`);else if(!progress.cancelled)tab.term.writeln('\r\n\x1b[33m[正在停止终端 Agent…]\x1b[0m')}finally{tab.quickAgentBusy=false;tab.quickAgentAbort=null;tab.quickAgentApproval=null;tab.quickApprovalBuffer='';renderAgentChat();tab.term.write('\r\n');rawTerminalInput(tab,'\r');tab.term.focus()}
}

function handleAgentTerminalInput(tab,data){
  if(tab.quickAgentBusy){if(tab.quickAgentApproval)return handleTerminalAgentApprovalInput(tab,data);if(data.includes('\x03')){tab.quickAgentAbort?.abort();return}if(!tab.agentBusyNotice){tab.term.writeln('\r\n\x1b[33m终端 Agent 正在处置，按 Ctrl+C 停止…\x1b[0m');tab.agentBusyNotice=true}return}
  tab.agentBusyNotice=false;
  if(tab.agentAutocompleteOpen&&handleTerminalAgentAutocompleteKey(tab,data))return;
  if(tab.agentBuffer===null&&data.includes('\x1b')){rawTerminalInput(tab,data);tab.typedLine='?';return}
  for(const char of data){
    if(tab.agentBuffer!==null){
      if(char==='\x7f'||char==='\b'){hideTerminalAgentAutocomplete(tab);if(tab.agentBuffer)tab.agentBuffer=eraseLastLocalCharacter(tab.term,tab.agentBuffer);if(!tab.agentBuffer)tab.agentBuffer=null;continue}
      if(char==='\r'||char==='\n'){
        const captured=tab.agentBuffer;hideTerminalAgentAutocomplete(tab);tab.agentBuffer=null;tab.typedLine='';
        if(captured==='/agent'||captured.startsWith('/agent ')){const context=recentTerminalContext(tab,captured);tab.term.write('\r\n');runAgent(tab,captured.slice(6).trim(),context)}else{eraseLocalInput(tab.term,captured);tab.lastCommandStart=Math.max(0,tab.term.buffer.active.baseY+tab.term.buffer.active.cursorY-Math.floor(terminalCellWidth(captured)/Math.max(1,tab.term.cols)));tab.lastCommand=captured;rawTerminalInput(tab,captured+'\r')}continue
      }
      if(char>=' '){tab.agentBuffer+=char;const showCompletions=tab.agentBuffer==='/agent ';tab.term.write(char,showCompletions?()=>showTerminalAgentAutocomplete(tab):undefined);if(!showCompletions)hideTerminalAgentAutocomplete(tab);const valid='/agent'.startsWith(tab.agentBuffer)||tab.agentBuffer==='/agent'||tab.agentBuffer.startsWith('/agent ');if(!valid){const buffered=tab.agentBuffer;hideTerminalAgentAutocomplete(tab);eraseLocalInput(tab.term,buffered);tab.agentBuffer=null;tab.typedLine=buffered;rawTerminalInput(tab,buffered)}}
      else{const buffered=tab.agentBuffer;hideTerminalAgentAutocomplete(tab);eraseLocalInput(tab.term,buffered);tab.agentBuffer=null;tab.typedLine=buffered;rawTerminalInput(tab,buffered+char)}
      continue
    }
    if(char==='/'&&!tab.typedLine&&tab.term.buffer.active.type!=='alternate'){tab.agentBuffer='/';tab.term.write('/');continue}
    if(char==='\r'||char==='\n'){tab.lastCommandStart=Math.max(0,tab.term.buffer.active.baseY+tab.term.buffer.active.cursorY-Math.floor(terminalCellWidth(tab.typedLine)/Math.max(1,tab.term.cols)));tab.lastCommand=tab.typedLine}
    rawTerminalInput(tab,char);
    if(char==='\r'||char==='\n'||char==='\x03'||char==='\x15')tab.typedLine='';else if(char==='\x7f'||char==='\b')tab.typedLine=[...tab.typedLine].slice(0,-1).join('');else if(char>=' ')tab.typedLine+=char
  }
}

export { createTerminalAgentAutocomplete, handleAgentTerminalInput, hideTerminalAgentAutocomplete, positionTerminalAgentAutocomplete, showTerminalAgentAutocomplete, terminalText };
