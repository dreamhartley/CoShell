import { $, api, toast, themedConfirm } from './core.js';
import { activeTab } from './state.js';
import { renderAgentChat } from './agent-view.js';
import { clearAgentFiles } from './attachments.js';

$('#agent-new-chat').onclick=async()=>{const tab=activeTab();if(!tab||tab.agentBusy||tab.agentRestoring)return;if(tab.sessionId)try{await api('/api/agent/chat/reset',{method:'POST',body:JSON.stringify({session_id:tab.sessionId})})}catch(err){return toast(err.message,true)}clearAgentFiles(tab);tab.agentStatus=null;tab.agentChat=[];tab.agentChatId=null;tab.agentPendingContext=null;renderAgentChat();toast('已新建会话')};
function saveAgentChat(tab){
  const chatId=tab?.agentChatId,sessionId=tab?.sessionId;
  if(!chatId||!sessionId)return;
  return api('/api/agent/chats',{method:'PUT',body:JSON.stringify({chat_id:chatId,session_id:sessionId,server_id:tab.server_id??0,display:tab.agentChat})}).catch(err=>{console.warn('保存 Agent 会话历史失败',err);toast(`历史会话保存失败：${err.message}`,true)});
}
function agentHistoryQuery(tab){
  return tab.sessionId ? `session_id=${encodeURIComponent(tab.sessionId)}` : `server_id=${tab.server_id??0}`;
}
async function resumeAgentChat(tab,hostChanged){
  const sessionId=tab.sessionId,chatId=tab.agentChatId;
  tab.agentPendingContext=null;
  tab.agentAbortController?.abort();
  tab.agentApproval=null;
  if(!chatId){tab.agentChat=[];return}
  tab.agentRestoring=true;
  try{
    if(hostChanged)throw new Error('主机指纹已更改');
    await tab.agentSave;
    if(tab.sessionId!==sessionId||tab.agentChatId!==chatId)return;
    const data=await api(`/api/agent/chats/${encodeURIComponent(chatId)}/restore`,{method:'POST',body:JSON.stringify({session_id:sessionId})});
    if(tab.sessionId===sessionId&&tab.agentChatId===chatId)tab.agentChat=data.display;
  }catch(err){
    if(tab.sessionId!==sessionId||tab.agentChatId!==chatId)return;
    tab.agentChat=[];tab.agentChatId=null;
    toast(`未恢复上次会话，已新建会话：${err.message}`,true);
  }finally{
    if(tab.sessionId===sessionId||!tab.sessionId){tab.agentRestoring=false;renderAgentChat()}
  }
}
function renderAgentHistoryList(tab,items){
  const list=$('#agent-history-list');list.replaceChildren();
  if(!items.length){const empty=document.createElement('p');empty.className='agent-history-empty';empty.textContent='暂无历史会话';list.append(empty);return}
  for(const item of items){
    const current=item.id===tab.agentChatId,row=document.createElement('div');
    row.className=`agent-history-item${current?' current':''}`;row.tabIndex=0;row.setAttribute('role','option');row.setAttribute('aria-selected',String(current));
    const main=document.createElement('div');main.className='agent-history-main';
    const titleRow=document.createElement('div');titleRow.className='agent-history-title-row';
    const pending=!item.titled&&item.generating,title=document.createElement('span');
    title.className=`agent-history-item-title${pending?' pending':''}`;title.textContent=item.title||'新会话';
    if(pending)title.title='正在生成标题…';
    titleRow.append(title);
    if(current){const badge=document.createElement('span');badge.className='agent-history-badge';badge.textContent='当前会话';titleRow.append(badge)}
    const meta=document.createElement('div');meta.className='agent-history-item-meta';
    const time=document.createElement('span');time.className='agent-history-time';time.textContent=String(item.created_at||'').slice(0,16);meta.append(time);
    main.append(titleRow,meta);
    const del=document.createElement('button');del.type='button';del.className='agent-history-delete';del.title='删除会话';del.setAttribute('aria-label','删除会话');
    del.onclick=async event=>{event.stopPropagation();if(!await themedConfirm('确定删除该历史会话？删除后无法恢复。',{title:'删除历史会话',confirmText:'删除',danger:true}))return;
      try{await api(`/api/agent/chats/${encodeURIComponent(item.id)}?${agentHistoryQuery(tab)}`,{method:'DELETE'});const active=activeTab();if(active?.agentChatId===item.id)active.agentChatId=null;row.remove();if(!list.children.length)renderAgentHistoryList(activeTab(),[]);toast('已删除历史会话')}
      catch(err){toast(err.message,true)}};
    row.append(main,del);
    row.onclick=()=>restoreAgentChat(tab,item.id);
    row.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();restoreAgentChat(tab,item.id)}};
    list.append(row);
  }
}
async function restoreAgentChat(tab,chatId){
  if(tab.agentChatId===chatId)return $('#agent-history-dialog').close();
  const sessionId=tab.sessionId;
  if(!sessionId)return toast('请先连接终端后再恢复会话',true);
  if(tab.agentRestoring)return;
  tab.agentRestoring=true;
  try{
    const data=await api(`/api/agent/chats/${encodeURIComponent(chatId)}/restore`,{method:'POST',body:JSON.stringify({session_id:tab.sessionId})});
    if(tab.sessionId!==sessionId)return;
    clearAgentFiles(tab);tab.agentStatus=null;
    tab.agentChat=Array.isArray(data.display)?data.display:[];tab.agentChatId=chatId;tab.agentPendingContext=null;tab.agentApproval=null;
    renderAgentChat();$('#agent-history-dialog').close();toast('已恢复历史会话');
  }catch(err){if(tab.sessionId===sessionId)toast(err.message,true)}
  finally{if(tab.sessionId===sessionId||!tab.sessionId){tab.agentRestoring=false;renderAgentChat()}}
}
let agentHistoryTimer=null;
function agentHistoryHasPending(items){return items.some(item=>!item.titled&&item.generating)}
function stopAgentHistoryPolling(){if(agentHistoryTimer){clearInterval(agentHistoryTimer);agentHistoryTimer=null}}
function startAgentHistoryPolling(tab){
  if(agentHistoryTimer)return;
  agentHistoryTimer=setInterval(async()=>{
    if(!$('#agent-history-dialog').open)return stopAgentHistoryPolling();
    try{const items=(await api(`/api/agent/chats?${agentHistoryQuery(tab)}`)).items||[];renderAgentHistoryList(tab,items);if(!agentHistoryHasPending(items))stopAgentHistoryPolling()}
    catch(err){stopAgentHistoryPolling()}
  },3000);
}
$('#agent-history-dialog').addEventListener('close',stopAgentHistoryPolling);
async function openAgentHistoryDialog(){
  const tab=activeTab();if(!tab)return;
  const dialog=$('#agent-history-dialog'),list=$('#agent-history-list');
  stopAgentHistoryPolling();
  $('#agent-history-subtitle').textContent=tab.server_id?`${tab.title} · ${tab.status==='connected'?'已连接':'未连接'}`:'未保存的服务器';
  list.replaceChildren();const loading=document.createElement('p');loading.className='agent-history-empty';loading.textContent='加载中…';list.append(loading);
  dialog.showModal();
  let items=[];
  try{items=(await api(`/api/agent/chats?${agentHistoryQuery(tab)}`)).items||[]}catch(err){toast(err.message,true)}
  renderAgentHistoryList(tab,items);
  if(agentHistoryHasPending(items))startAgentHistoryPolling(tab);
}
$('#agent-history').onclick=()=>{const tab=activeTab();if(!tab||tab.agentBusy||tab.agentRestoring)return;openAgentHistoryDialog()};

export { resumeAgentChat, saveAgentChat };
