import { $, toast } from './core.js';
import { activeTab } from './state.js';
import { showContextMenu, readClipboard, writeClipboard } from './menus.js';
import { runAgentChat } from './agent-chat.js';
import { showAgentStatus, hideAgentStatus } from './agent-status.js';

// One entry defines both completion and execution. Selecting only fills the draft.
const AGENT_SLASH_COMMANDS=[
  {name:'/status',description:'查看会话用量和上下文',run:showAgentStatus}
];
const commandInput=$('#agent-chat-input'),commandMenu=$('#agent-commands');
let commandMatches=[],commandIndex=0;
function closeCommandMenu(){
  commandMatches=[];commandMenu.hidden=true;
  commandInput.removeAttribute('aria-activedescendant')
}
function selectCommand(index){
  const command=commandMatches[index];if(!command)return;
  commandInput.value=command.name;
  closeCommandMenu();commandInput.focus();
  commandInput.setSelectionRange(command.name.length,command.name.length)
}
function highlightCommand(index){
  commandIndex=(index+commandMatches.length)%commandMatches.length;
  Array.from(commandMenu.children).forEach((row,i)=>row.setAttribute('aria-selected',String(i===commandIndex)));
  const selected=commandMenu.children[commandIndex];
  commandInput.setAttribute('aria-activedescendant',selected.id);
  selected.scrollIntoView({block:'nearest'})
}
function updateCommandMenu(){
  const query=commandInput.value.trimStart().toLowerCase();
  closeCommandMenu();
  if(commandInput.disabled||!query.startsWith('/')||/\s/.test(query))return;
  commandMatches=AGENT_SLASH_COMMANDS.filter(command=>command.name.startsWith(query));
  if(!commandMatches.length)return;
  const tab=activeTab();if(tab)tab.agentStatus=null;
  $('#agent-status').hidden=true;
  commandMenu.replaceChildren();
  commandMatches.forEach((command,index)=>{
    const row=document.createElement('button'),name=document.createElement('code');
    const description=document.createElement('span'),key=document.createElement('kbd');
    row.type='button';row.tabIndex=-1;row.className='agent-command-option';row.id='agent-command-'+index;
    row.setAttribute('role','option');name.textContent=command.name;
    description.textContent=command.description;key.textContent='Tab';
    row.append(name,description,key);
    row.onpointerdown=e=>e.preventDefault();
    row.onclick=()=>selectCommand(index);
    commandMenu.append(row)
  });
  commandMenu.hidden=false;highlightCommand(0)
}
commandInput.oninput=updateCommandMenu;
commandInput.onblur=closeCommandMenu;
$('#agent-chat-form').onsubmit=e=>{
  e.preventDefault();
  const tab=activeTab(),input=$('#agent-chat-input'),message=input.value;
  if(!tab?.sessionId)return toast('请先连接并选择一个终端',true);
  if(tab.agentRestoring)return;
  if(tab.agentBusy){tab.agentAbortController?.abort();return}
  const command=AGENT_SLASH_COMMANDS.find(item=>item.name===message.trim().toLowerCase());
  closeCommandMenu();
  if(command){input.value='';command.run(tab);return}
  if(!message.trim()&&!tab.agentFiles?.length)return;
  tab.agentStatus=null;
  input.value='';runAgentChat(tab,message)
};
$('#agent-chat-input').onkeydown=e=>{
  if(e.isComposing)return;
  if(commandMatches.length){
    if(e.key==='Escape'){e.preventDefault();closeCommandMenu();return}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();highlightCommand(commandIndex+(e.key==='ArrowDown'?1:-1));return
    }
    if(e.key==='Tab'||(e.key==='Enter'&&!e.shiftKey&&commandInput.value.trim().toLowerCase()!==commandMatches[commandIndex].name)){
      e.preventDefault();selectCommand(commandIndex);return
    }
  }
  if(e.key==='Escape'&&!$('#agent-status').hidden){e.preventDefault();hideAgentStatus();return}
  if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('#agent-chat-form').requestSubmit()}};
function showAgentComposerMenu(event){const tab=activeTab(),input=$('#agent-chat-input');if(input.disabled){event.preventDefault();return}const start=input.selectionStart,end=input.selectionEnd,selected=start!==end?input.value.slice(start,end):'';showContextMenu(event,[
  {label:'剪切',disabled:!selected,run:async()=>{await writeClipboard(selected);if(activeTab()!==tab)return;input.setRangeText('');input.focus();updateCommandMenu()}},
  {label:'复制',disabled:!selected,run:async()=>{await writeClipboard(selected);toast('已复制');input.focus()}},
  {label:'粘贴',run:async()=>{const text=await readClipboard();if(activeTab()!==tab)return;if(text)input.setRangeText(text,input.selectionStart,input.selectionEnd,'end');input.focus();updateCommandMenu()}},
  null,
  {label:'全选',run:()=>{input.select();input.focus()}},
  {label:'清空',disabled:!input.value,run:()=>{input.value='';input.focus();closeCommandMenu()}}
])}
$('#agent-chat-input').addEventListener('contextmenu',showAgentComposerMenu);

function switchAgentDraft(previous, next) {
  if (previous === next) return;
  closeCommandMenu();
  if (previous) previous.agentDraft = commandInput.value;
  commandInput.value = next?.agentDraft || '';
}

export { switchAgentDraft };
