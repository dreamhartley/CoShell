import { $, toast, formatSize } from './core.js';
import { activeTab } from './state.js';

function clearAgentFiles(tab){
  for(const item of tab.agentFiles||[])if(item.preview)URL.revokeObjectURL(item.preview);
  tab.agentFiles=[];
}
function addAgentFiles(tab,files){
  if(!tab?.sessionId||tab.agentBusy||tab.agentRestoring||tab!==activeTab())return toast('请先连接并等待当前任务结束',true);
  const queue=tab.agentFiles ??= [];
  let size=queue.reduce((sum,item)=>sum+item.file.size,0);
  for(const file of files){
    if(queue.length>=6||size+file.size>20*1024*1024){toast('最多附加 6 个文件，合计不超过 20 MiB',true);break}
    if(!file.size||file.size>10*1024*1024){toast(file.name+'：文件不能为空或超过 10 MiB',true);continue}
    const image=/^image\/(png|jpeg|gif|webp)$/i.test(file.type);
    queue.push({file,preview:image?URL.createObjectURL(file):null});
    size+=file.size;
  }
  renderAgentFiles(tab);
  $('#agent-chat-input').focus()
}
function renderAgentFiles(tab){
  const queue=tab?.agentFiles||[],list=$('#agent-file-list');
  $('#agent-attach-file').disabled=!tab?.sessionId||tab.agentBusy||tab.agentRestoring;
  $('#agent-files').hidden=!queue.length;
  if(list.queue===queue&&list.childElementCount===queue.length)return;
  list.queue=queue;list.replaceChildren();
  for(const item of queue){
    const chip=document.createElement('div'),name=document.createElement('span'),remove=document.createElement('button');
    chip.className='agent-file-chip';
    if(item.preview){
      const img=document.createElement('img');img.alt='';img.src=item.preview;chip.append(img)
    }
    name.textContent=item.file.name;name.title=item.file.name+' · '+formatSize(item.file.size);
    remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','移除 '+item.file.name);
    remove.onclick=()=>{
      if(item.preview)URL.revokeObjectURL(item.preview);
      queue.splice(queue.indexOf(item),1);renderAgentFiles(tab)
    };
    chip.append(name,remove);list.append(chip)
  }
}
const filePicker=$('#agent-file-input'),agentPanel=$('#panel-agent');
$('#agent-attach-file').onclick=()=>{filePicker.dataset.tab=activeTab().id;filePicker.click()};
filePicker.onchange=()=>{
  const tab=activeTab();
  if(tab&&tab.id===filePicker.dataset.tab)addAgentFiles(tab,filePicker.files);
  filePicker.value=''
};
$('#agent-chat-input').addEventListener('paste',event=>{
  if(event.clipboardData?.files.length){event.preventDefault();addAgentFiles(activeTab(),event.clipboardData.files)}
});
agentPanel.addEventListener('dragover',event=>{
  if(event.dataTransfer.types.includes('Files')){event.preventDefault();agentPanel.classList.add('file-drag')}
});
agentPanel.addEventListener('dragleave',event=>{
  if(!agentPanel.contains(event.relatedTarget))agentPanel.classList.remove('file-drag')
});
agentPanel.addEventListener('drop',event=>{
  event.preventDefault();agentPanel.classList.remove('file-drag');
  if(event.dataTransfer.files.length)addAgentFiles(activeTab(),event.dataTransfer.files)
});
function sendSidebarRequest(payload,files,signal){
  if(!files.length)return fetch('/api/agent/chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},signal,body:JSON.stringify(payload)});
  const form=new FormData();
  form.append('payload',JSON.stringify(payload));
  for(const item of files)form.append('files',item.file);
  return fetch('/api/agent/chat/stream/attachments',{method:'POST',signal,body:form})
}

export { clearAgentFiles, renderAgentFiles, sendSidebarRequest };
