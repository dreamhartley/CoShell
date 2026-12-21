import { $, $$, toast, themedInput } from './core.js';

function closeContextMenu(){$('.context-menu')?.remove()}
function showContextMenu(event,actions){event.preventDefault();closeContextMenu();const menu=document.createElement('div');menu.className='context-menu';for(const action of actions){if(action===null){menu.append(document.createElement('hr'));continue}const button=document.createElement('button');button.textContent=action.label;button.disabled=!!action.disabled;button.onclick=async()=>{closeContextMenu();try{await action.run()}catch(err){toast(err.message,true)}};menu.append(button)}const dialogs=$$('dialog[open]'),dialog=dialogs[dialogs.length-1];(dialog||document.body).append(menu);const left=Math.min(event.clientX,innerWidth-menu.offsetWidth-8),top=Math.min(event.clientY,innerHeight-menu.offsetHeight-8);menu.style.left=`${Math.max(8,left)}px`;menu.style.top=`${Math.max(8,top)}px`}
function showCodeMirrorMenu(event,cm){const selected=cm.somethingSelected();showContextMenu(event,[
  {label:'剪切',disabled:!selected,run:async()=>{await writeClipboard(cm.getSelection());cm.replaceSelection('');cm.focus()}},
  {label:'复制',disabled:!selected,run:async()=>{await writeClipboard(cm.getSelection());toast('已复制');cm.focus()}},
  {label:'粘贴',run:async()=>{const text=await readClipboard();if(text)cm.replaceSelection(text,'end');cm.focus()}},
  null,
  {label:'全选',run:()=>{cm.execCommand('selectAll');cm.focus()}}
])}
function desktopClipboard(){return window.pywebview?.api}
async function readClipboard(){
  const desktop=desktopClipboard();
  if(desktop?.read_clipboard)try{return await desktop.read_clipboard()}catch{}
  try{return await navigator.clipboard.readText()}catch{return await themedInput('浏览器无法直接读取剪贴板，请在下方粘贴内容。','',{title:'粘贴到终端',label:'粘贴内容'})}
}
async function writeClipboard(value){
  const desktop=desktopClipboard();
  if(desktop?.write_clipboard)try{await desktop.write_clipboard(value);return}catch{}
  try{await navigator.clipboard.writeText(value)}catch{const area=document.createElement('textarea');area.value=value;area.style.position='fixed';area.style.opacity='0';document.body.append(area);area.select();document.execCommand('copy');area.remove()}
}

async function copyText(value){await writeClipboard(value);toast('路径已复制')}

document.addEventListener('pointerdown',e=>{if(!e.target.closest('.context-menu'))closeContextMenu()});window.addEventListener('blur',closeContextMenu);

export { closeContextMenu, copyText, readClipboard, showCodeMirrorMenu, showContextMenu, writeClipboard };
