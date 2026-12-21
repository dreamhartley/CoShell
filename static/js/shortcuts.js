import { $, api, toast, themedConfirm } from './core.js';
import { state, activeTab } from './state.js';
import { showContextMenu } from './menus.js';
import { sendTerminalInput } from './terminal.js';
import { openEditor } from './forms.js';

async function loadShortcuts(){state.shortcuts=await api('/api/shortcuts');renderShortcuts()}
function shortcutActions(s){return [
  {label:'编辑',run:()=>editShortcut(s)},
  {label:'删除',run:()=>deleteShortcut(s)},
  null,
  {label:'填入',run:()=>sendShortcut(s,false)},
  {label:'执行',run:()=>sendShortcut(s,true)}
]}
function showShortcutMenu(event,s){showContextMenu(event,shortcutActions(s))}
async function deleteShortcut(s){if(await themedConfirm(`删除“${s.name}”？`)){await api(`/api/shortcuts/${s.id}`,{method:'DELETE'});await loadShortcuts()}}
function renderShortcuts(){const q=$('#shortcut-search').value.trim().toLowerCase(),root=$('#shortcut-list');root.replaceChildren();state.shortcuts.filter(s=>`${s.name} ${s.command}`.toLowerCase().includes(q)).forEach(s=>{const row=document.createElement('div');row.className='shortcut-row';row.title=s.name;const name=document.createElement('span');name.className='shortcut-name';name.textContent=s.name;const menu=document.createElement('button');menu.type='button';menu.className='shortcut-menu-button';menu.textContent='⋮';menu.title='更多操作';menu.setAttribute('aria-label',`${s.name} 的更多操作`);menu.onclick=event=>{event.stopPropagation();const rect=menu.getBoundingClientRect();showShortcutMenu({preventDefault(){},clientX:rect.right,clientY:rect.bottom},s)};row.append(name,menu);row.ondblclick=event=>{if(!event.target.closest('button'))sendShortcut(s,true)};row.oncontextmenu=event=>showShortcutMenu(event,s);root.append(row)});if(!root.children.length)root.innerHTML='<div class="empty">暂无快捷指令</div>'}
async function sendShortcut(s,run){const tab=activeTab();if(!tab||tab.status!=='connected')return toast('请先连接并选择一个终端',true);if(run&&s.command.includes('\n')&&!await themedConfirm('执行多行脚本？'))return;sendTerminalInput(tab,s.command+(run?'\n':''));tab.term.focus()}
function editShortcut(s={}){openEditor(s.id?'编辑快捷指令':'新建快捷指令',[['name','名称',s.name||'','text',{maxlength:30,required:true,placeholder:'最多 30 个字符'}],['command','命令或脚本',s.command||'','code']],async d=>{await api(s.id?`/api/shortcuts/${s.id}`:'/api/shortcuts',{method:s.id?'PUT':'POST',body:JSON.stringify({...d,sort_order:s.sort_order||0})});loadShortcuts()})}
$('#shortcut-search').oninput=renderShortcuts;$('#shortcut-add').onclick=()=>editShortcut();

export { loadShortcuts };
