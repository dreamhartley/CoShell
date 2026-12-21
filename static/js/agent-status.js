import { $, api, toast } from './core.js';
import { activeTab } from './state.js';

function sessionTokenUsage(entries){
  let reported=0,estimated=0,incomplete=false;
  for(const entry of entries){
    if(entry.kind!=='process')continue;
    const m=entry.metrics;
    if(!m){incomplete=true;continue}
    if(Number.isFinite(m.reported))reported+=m.reported;
    if(Number.isFinite(m.estimated))estimated+=m.estimated;
  }
  if(entries.length&&!reported&&!estimated)incomplete=true;
  return {reported,estimated,incomplete}
}
function renderAgentStatus(tab){
  const panel=$('#agent-status'),data=tab?.agentStatus;
  panel.hidden=!data||data.sessionId!==tab.sessionId||data.chatId!==tab.agentChatId||tab.agentBusy||tab.agentRestoring;
  if(panel.hidden)return;
  const {reported,estimated,incomplete}=sessionTokenUsage(tab.agentChat);
  const format=n=>n.toLocaleString('zh-CN');
  const details=[];
  if(estimated)details.push('模型返回 '+format(reported)+' · 本地估算 '+format(estimated));
  if(incomplete)details.push('部分历史消息缺少用量记录');
  $('#agent-status-model').textContent=data.model||'未配置模型';
  $('#agent-status-tokens').textContent=incomplete&&!reported&&!estimated?'暂无记录':(estimated?'≈ ':'')+format(reported+estimated);
  const detail=$('#agent-status-detail');
  detail.hidden=!details.length;detail.textContent=details.join(' · ');
  const ratio=data.window?Math.min(1,data.used/data.window):0;
  const context=$('#agent-status-context'),fill=$('#agent-status-fill');
  context.textContent=data.window?format(data.used)+' / '+format(data.window)+' · 剩余 '+Math.round((1-ratio)*100)+'%':'窗口未知';
  context.title='包含系统提示、工具定义和当前保留的对话，不含待发附件。'+(data.provisional?'窗口为暂估值，发送后可重新查看。':'');
  fill.style.width=(ratio*100)+'%';fill.classList.toggle('near-limit',ratio>=0.85);
  fill.parentElement.hidden=!data.window
}
async function showAgentStatus(tab){
  const sessionId=tab.sessionId,chatId=tab.agentChatId,entries=tab.agentChat;
  try{
    const data=await api('/api/agent/status?session_id='+encodeURIComponent(sessionId));
    if(tab.sessionId!==sessionId||tab.agentChatId!==chatId||tab.agentChat!==entries||tab.agentBusy)return;
    tab.agentStatus={...data,sessionId,chatId};
    if(activeTab()===tab)renderAgentStatus(tab)
  }catch(err){if(activeTab()===tab)toast(err.message,true)}
}
function hideAgentStatus(){
  const tab=activeTab();
  if(tab)tab.agentStatus=null;
  $('#agent-status').hidden=true;
  $('#agent-chat-input').focus()
}
$('#agent-status-close').onclick=hideAgentStatus;

export { hideAgentStatus, renderAgentStatus, showAgentStatus };
