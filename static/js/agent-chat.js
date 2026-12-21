import { $, toast, uid, formatSize } from './core.js';
import { state, activeTab } from './state.js';
import { showContextMenu, writeClipboard } from './menus.js';
import { recentTerminalContext } from './terminal-context.js';
import {
  agentEntry, startAgentProcess, settleAgentRetry, completeAgentProcess,
  renderAgentChat
} from './agent-view.js';
import { saveAgentChat } from './agent-history.js';
import { sendSidebarRequest } from './attachments.js';

function localAgentToolAction(event){if(event.tool==='workspace_list')return '列出本地目录';if(event.tool==='workspace_read')return '读取本地文件';if(event.tool==='workspace_write')return '写入本地文件';if(event.tool==='workspace_edit')return '编辑本地文件';if(event.tool==='initialize_host_workspace')return '初始化主机环境';if(event.tool==='sftp_transfer')return event.direction==='download'?'下载文件':'上传文件';if(event.tool==='workspace_root_list')return '列出共享根目录';if(event.tool==='workspace_root_read')return '读取共享文件';if(event.tool==='workspace_root_write')return '写入共享文件';if(event.tool==='workspace_root_edit')return '编辑共享文件';if(event.tool==='workspace_root_sftp_transfer')return event.direction==='download'?'下载到共享根目录':'从共享根目录上传';return '访问本地 workspace'}
function localAgentToolText(event,phase){const action=localAgentToolAction(event),label=String(event.label||'workspace');if(phase==='start')return `正在${action}：${label}`;if(!event.success)return `${action}失败：${label}${event.error?` · ${event.error}`:''}`;const detail=event.size!==null&&event.size!==undefined?` · ${formatSize(Number(event.size)||0)}`:event.entry_count!==null&&event.entry_count!==undefined?` · ${event.entry_count} 项`:'';return `${action}完成：${label}${detail}`}
function handleAgentChatEvent(tab,event){
  const process=tab.agentProcess;
  if(event.type==='plan_update' && process){
    settleAgentRetry(process);
    const last = tab.agentChat.at(-1);
    if(last?.kind === 'plan') last.items = event.items;
    else tab.agentChat.push({kind:'plan', items:event.items});
    renderAgentChat();
    return;
  }
  if(event.type==='task_progress'&&process){
    process.metrics=event;
    renderAgentChat();return
  }
  if(event.type==='task_stopped'){
    completeAgentProcess(tab,'stopped');
    agentEntry(tab,{kind:'message',role:'assistant',text:event.message});return
  }
  if(process?.retryItem?.status==='running'&&(event.type==='thinking_start'||event.type==='answer_delta'||event.type==='command_start'||event.type==='command_denied'||event.type==='command_approval_required'||event.type==='local_tool_prepare'||event.type==='local_tool_start'||(event.type==='activity'&&event.activity!=='retry')))settleAgentRetry(process);
  if(event.type==='thinking_start'){if(process&&!process.currentThinking){process.currentThinking={type:'thinking',status:'running',text:'正在思考'};process.items.push(process.currentThinking);renderAgentChat()}}
  else if(event.type==='command_approval_required'){tab.agentApproval={...event,source:'sidebar',submitting:false};renderAgentChat()}
  else if(event.type==='command_approval_resolved'){if(tab.agentApproval?.approval_id===event.approval_id)tab.agentApproval=null;renderAgentChat()}
  else if(event.type==='command_denied'){process?.items.push({type:'command',status:'failed',text:`已拒绝执行：${String(event.command||'').replace(/\s+/g,' ').trim()}`});renderAgentChat()}
  else if(event.type==='thinking_end'){if(process?.currentThinking){process.currentThinking.status='done';process.currentThinking.text='思考完成';process.currentThinking=null;renderAgentChat()}}
  else if(event.type==='command_start'){const command=String(event.command||'').replace(/\s+/g,' ').trim();tab.agentActivity={type:'command',command,status:'running',text:`正在执行命令：${command}`,output:''};process?.items.push(tab.agentActivity);if(process)process.currentText=null;renderAgentChat()}
  else if(event.type==='command_output'&&tab.agentActivity){tab.agentActivity.output=(tab.agentActivity.output+String(event.data||'')).slice(-8000);renderAgentChat()}
  else if(event.type==='command_end'&&tab.agentActivity){const success=Number(event.exit_code)===0;tab.agentActivity.status=success?'done':'failed';tab.agentActivity.text=`${success?'命令执行完成':'命令执行失败'}：${tab.agentActivity.command}`;renderAgentChat()}
  else if(event.type==='local_tool_prepare'){const key=event.id||`preparing:${event.tool}`,item={type:'tool',tool:event.tool,status:'running',text:(event.tool==='workspace_write'||event.tool==='workspace_edit')?'正在编辑文件：生成内容中…':'正在准备本地操作…'};if(!tab.agentLocalActivities)tab.agentLocalActivities=new Map();tab.agentLocalActivities.set(key,item);process?.items.push(item);if(process)process.currentText=null;renderAgentChat()}
  else if(event.type==='local_tool_start'){const key=event.id||`${event.tool}:${event.label}`;if(!tab.agentLocalActivities)tab.agentLocalActivities=new Map();let item=tab.agentLocalActivities.get(key);if(item){item.text=localAgentToolText(event,'start')}else{item={type:'tool',tool:event.tool,status:'running',text:localAgentToolText(event,'start')};tab.agentLocalActivities.set(key,item);process?.items.push(item)}if(process)process.currentText=null;renderAgentChat()}
  else if(event.type==='local_tool_end'){const key=event.id||`${event.tool}:${event.label}`,item=tab.agentLocalActivities?.get(key);if(item){item.status=event.success?'done':'failed';item.text=localAgentToolText(event,'end');tab.agentLocalActivities.delete(key)}else process?.items.push({type:'tool',status:event.success?'done':'failed',text:localAgentToolText(event,'end')});renderAgentChat()}
  else if(event.type==='activity'&&event.activity==='retry'){
    if(process){
      const count=Math.max(1,Number(event.attempt)||0);
      if(process.retryItem){process.retryItem.count=Math.max(process.retryItem.count||0,count);process.retryItem.status='running';process.retryItem.text=`正在重试（${process.retryItem.count}）`}
      else{process.retryItem={type:'retry',status:'running',count,text:`正在重试（${count}）`};process.items.push(process.retryItem)}
      renderAgentChat()
    }
  }
  else if(event.type==='activity'){const names={search:'在线搜索',fetch:'读取网页',mcp:'调用 MCP',workspace:'访问本地 workspace',sftp:'SFTP 文件传输'};process?.items.push({type:'tool',status:'done',text:`${names[event.activity]||'执行工具'}：${event.label}`});renderAgentChat()}
  else if(event.type==='answer_delta'){if(process){if(!process.currentText){process.currentText={type:'text',text:''};process.items.push(process.currentText)}process.currentText.text+=event.delta||'';renderAgentChat()}}
  else if(event.type==='answer_cancel'){if(process)process.currentText=null;renderAgentChat()}
  else if(event.type==='answer'){const text=event.message+(event.limit_reached?'\n\n已达到本轮执行上限，可发送“继续”接着处理。':'');if(process?.currentText){const index=process.items.indexOf(process.currentText);if(index>=0)process.items.splice(index,1);process.currentText=null}completeAgentProcess(tab);agentEntry(tab,{kind:'message',role:'assistant',text})}
  else if(event.type==='error'){completeAgentProcess(tab,'failed');agentEntry(tab,{kind:'message',role:'assistant',error:true,text:event.message})}
  else if(event.type==='cancelled'){completeAgentProcess(tab,'failed');agentEntry(tab,{kind:'message',role:'assistant',text:event.message||'任务已停止'})}
  else if(event.type==='done'&&process?.status==='running'){completeAgentProcess(tab);renderAgentChat()}
}

async function runAgentChat(tab,message){
  const runSession=tab.sessionId;
  if(tab.agentRestoring||tab.agentBusy||!runSession)return;
  const files=tab.agentFiles||[],pendingContext=tab.agentPendingContext;
  const question=message.trim()||(files.length?'请分析所附文件。':'');
  if(!question)return;
  tab.agentFiles=[];tab.agentPendingContext=null;
  tab.agentBusy=true;tab.agentAbortController=new AbortController();tab.agentActivity=null;
  tab.agentLocalActivities=new Map();tab.agentStreamingMessage=null;
  if(!tab.agentChatId)tab.agentChatId=uid();
  const entry={kind:'message',role:'user',text:question};
  if(files.length)entry.files=files.map(item=>item.file.name);
  agentEntry(tab,entry);startAgentProcess(tab);renderAgentChat();
  let accepted=false;
  try{
    await tab.agentSave;
    if(tab.sessionId!==runSession)return;
    const payload={chat_id:tab.agentChatId,session_id:runSession,
      message:question,terminal_context:pendingContext?.text||null,permission_mode:state.sidebarAgentPermissionMode};
    const response=await sendSidebarRequest(payload,files,tab.agentAbortController.signal);
    if(!response.ok){
      let detail=response.statusText;
      try{const result=await response.json();if(typeof result.detail==='string')detail=result.detail}catch{}
      throw new Error(detail)
    }
    accepted=true;
    if(!response.body)throw new Error('当前环境不支持流式响应');
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let buffer='';
    while(true){
      const {value,done}=await reader.read();if(tab.sessionId!==runSession)return;
      buffer+=decoder.decode(value||new Uint8Array(),{stream:!done});
      const lines=buffer.split('\n');buffer=lines.pop()||'';
      for(const line of lines)if(line.trim())handleAgentChatEvent(tab,JSON.parse(line));
      if(done)break
    }
    if(buffer.trim())handleAgentChatEvent(tab,JSON.parse(buffer))
  }catch(err){
    if(tab.sessionId!==runSession)return;
    completeAgentProcess(tab,'failed');
    if(!accepted&&files.length&&err.name!=='AbortError'){
      tab.agentChat=tab.agentChat.filter(item=>item!==entry&&item!==tab.agentProcess);
      tab.agentFiles=files;tab.agentPendingContext=pendingContext;
      if(activeTab()===tab)$('#agent-chat-input').value=message;
      else tab.agentDraft=message;
      toast(err.message,true)
    }else if(err.name==='AbortError'){
      agentEntry(tab,{kind:'message',role:'assistant',text:'任务已停止'})
    }else{
      agentEntry(tab,{kind:'message',role:'assistant',error:true,text:err.message});toast(err.message,true)
    }
  }finally{
    if(tab.agentFiles!==files)for(const item of files)if(item.preview)URL.revokeObjectURL(item.preview);
    tab.agentBusy=false;tab.agentAbortController=null;tab.agentActivity=null;tab.agentLocalActivities=null;tab.agentStreamingMessage=null;
    if(tab.agentApproval?.source==='sidebar')tab.agentApproval=null;
    if(tab.agentProcess?.status==='running')completeAgentProcess(tab);
    renderAgentChat();
    if(tab.sessionId===runSession&&accepted)tab.agentSave=saveAgentChat(tab)
  }
}

$('#agent-attach-terminal').onclick=()=>{const tab=activeTab();if(!tab?.sessionId)return toast('请先连接并选择一个终端',true);tab.agentPendingContext=recentTerminalContext(tab);renderAgentChat();$('#agent-chat-input').focus()};
$('#agent-terminal-context-remove').onclick=()=>{const tab=activeTab();if(!tab)return;tab.agentPendingContext=null;renderAgentChat();$('#agent-chat-input').focus()};
let agentChatSelection='';
$('#agent-chat').addEventListener('pointerdown',event=>{
  if(event.button!==2)return;
  const selection=window.getSelection();
  agentChatSelection=selection&&!selection.isCollapsed?selection.toString():'';
});
$('#agent-chat').addEventListener('contextmenu',event=>{
  if(!activeTab()?.agentChat.length){event.preventDefault();return}
  const selection=window.getSelection();
  const selected=selection&&!selection.isCollapsed?selection.toString():agentChatSelection;
  const message=event.target.closest('.agent-message'),messageText=message?.querySelector('.agent-markdown')?.textContent.trim()||'';
  showContextMenu(event,[
    {label:'复制',disabled:!selected.trim(),run:async()=>{await writeClipboard(selected);toast('已复制选中内容')}},
    {label:'复制本条消息',disabled:!messageText,run:async()=>{await writeClipboard(messageText);toast('已复制本条消息')}},
  ]);
});
const agentTerminalContextTagObserver=window.ResizeObserver?new ResizeObserver(()=>{const tag=$('#agent-terminal-context-tag');if(!tag.classList.contains('hidden'))tag.parentElement.style.setProperty('--agent-terminal-context-indent',`${tag.offsetWidth+7}px`)}):null;
agentTerminalContextTagObserver?.observe($('#agent-terminal-context-tag'));

export { runAgentChat };
