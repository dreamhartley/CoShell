import { $, $$, api, toast, themedConfirm, themedInput, esc, formatSize } from './core.js';
import { state, activeTab, saveTabs } from './state.js';
import { showContextMenu, copyText } from './menus.js';
import { sftpFileIconPath, joinRemote } from './file-paths.js';
import { createFileEditor } from './editor.js';
import { downloadFile } from './downloads.js';
import { renderUploadTask, uploadFiles } from './uploads.js';

const openFileEditor = createFileEditor(loadSftp);

async function loadSftp(path){
  const tab=activeTab(),root=$('#file-list');if(!tab?.sessionId){root.innerHTML='<div class="empty">连接 SSH 后浏览文件</div>';return}
  path=path||$('#sftp-path').value||tab.last_path||'.';
  // Rapid navigation (double-click, repeated 上一级) fires overlapping
  // requests; keep only the latest one so an older response can never render
  // a stale directory or overwrite last_path out of order.
  const request=(tab.sftpRequestSeq=(tab.sftpRequestSeq||0)+1);
  if(tab.sftpAbort)tab.sftpAbort.abort();
  const controller=new AbortController();tab.sftpAbort=controller;
  root.innerHTML='<div class="empty">正在加载…</div>';
  try{const data=await api(`/api/sftp/list?session_id=${encodeURIComponent(tab.sessionId)}&path=${encodeURIComponent(path)}`,{signal:controller.signal});if(request!==tab.sftpRequestSeq||tab!==activeTab())return;tab.last_path=data.path;$('#sftp-path').value=data.path;saveTabs();renderFiles(data.items)}catch(err){if(request!==tab.sftpRequestSeq)return;root.innerHTML=`<div class="empty">${esc(err.message)}</div>`}}

function renderFiles(items){const root=$('#file-list');root.replaceChildren();state.selectedFiles.clear();updateBatch();items.forEach(item=>{const row=document.createElement('div');row.className='file-row';row.innerHTML=`<input type="checkbox" aria-label="选择 ${esc(item.name)}"><img class="file-icon" src="${sftpFileIconPath(item)}" alt="" aria-hidden="true" draggable="false"><span class="file-name" title="${esc(item.name)}">${esc(item.name)}</span><span class="file-size">${item.is_dir?'':formatSize(item.size)}</span>`;const check=$('input',row);check.onchange=()=>{check.checked?state.selectedFiles.add(item):state.selectedFiles.delete(item);updateBatch()};row.ondblclick=e=>{if(row.classList.contains('editing'))return;if(e.target!==check)(item.is_dir?loadSftp(joinRemote(activeTab().last_path,item.name)):openFileEditor(joinRemote(activeTab().last_path,item.name)))};row.oncontextmenu=e=>showFileMenu(e,item);root.append(row)});const tab=activeTab();for(const task of state.uploadTasks.values())if(task.tabId===tab?.id&&task.directory===tab.last_path)renderUploadTask(task);if(!root.children.length)root.innerHTML='<div class="empty">空目录</div>'}

let renameEditor=null;
function cancelInlineRename(){
  if(!renameEditor)return;
  const {row,item}=renameEditor;renameEditor=null;
  if(!row.isConnected)return;
  row.classList.remove('editing');
  const editor=$('.rename-editor',row);
  if(editor){
    const span=document.createElement('span');span.className='file-name';span.title=item.name;span.textContent=item.name;
    editor.replaceWith(span);
  }
  const size=$('.file-size',row);
  if(size)size.style.visibility='';
}
function startInlineRename(row,item){
  cancelInlineRename();cancelInlineCreate();
  if(!row.classList.contains('file-row'))return;
  row.classList.add('editing');
  const nameSpan=$('.file-name',row),sizeSpan=$('.file-size',row);
  if(!nameSpan)return;
  const editor=document.createElement('span');editor.className='rename-editor';
  const input=document.createElement('input');input.type='text';input.value=item.name;input.spellcheck=false;input.setAttribute('aria-label','重命名');
  const confirm=document.createElement('button');confirm.type='button';confirm.className='rename-confirm';confirm.textContent='✓';confirm.title='保存 (Enter)';
  const cancel=document.createElement('button');cancel.type='button';cancel.className='rename-cancel';cancel.textContent='×';cancel.title='取消 (Esc)';
  editor.append(input,confirm,cancel);
  nameSpan.replaceWith(editor);
  if(sizeSpan)sizeSpan.style.visibility='hidden';
  renameEditor={row,item};
  const finish=async save=>{
    if(!renameEditor||renameEditor.row!==row)return;
    const name=input.value.trim();
    if(!save||!name||name===item.name)return cancelInlineRename();
    if(name.includes('/')||name==='.'||name==='..'){toast('无效的文件名',true);input.focus();return}
    confirm.disabled=true;cancel.disabled=true;
    const tab=activeTab(),payload=session_id=>JSON.stringify({session_id:tab.sessionId,source:joinRemote(tab.last_path,item.name),destination:joinRemote(tab.last_path,name),overwrite:session_id});
    try{
      await api('/api/sftp/move',{method:'POST',body:payload(false)});
      cancelInlineRename();toast('已重命名');loadSftp();
    }catch(err){
      if(err.message.includes('存在')&&await themedConfirm('目标已存在，是否覆盖？')){
        try{
          await api('/api/sftp/move',{method:'POST',body:payload(true)});
          cancelInlineRename();toast('已重命名');loadSftp();
        }catch(retry){toast(retry.message,true)}
      }else toast(err.message,true);
      if(renameEditor?.row===row){confirm.disabled=false;cancel.disabled=false;input.focus()}
    }
  };
  input.onkeydown=e=>{
    if(e.key==='Enter'){e.preventDefault();finish(true)}
    else if(e.key==='Escape'){e.preventDefault();finish(false)}
  };
  input.onblur=e=>{
    if(e.relatedTarget?.closest?.('.rename-editor'))return;
    setTimeout(()=>{if(document.activeElement?.closest?.('.rename-editor'))return;finish(false)},0);
  };
  confirm.onclick=()=>finish(true);
  cancel.onclick=()=>finish(false);
  input.focus();input.select();
}
let createEditor=null;
function cancelInlineCreate(){
  if(!createEditor)return;
  const {row,wasEmpty}=createEditor;createEditor=null;
  if(!row.isConnected)return;
  row.remove();
  if(wasEmpty&&!$('.file-row:not(.create-row)',$('#file-list')))$('#file-list').innerHTML='<div class="empty">空目录</div>';
}
function startInlineCreate(kind){
  cancelInlineRename();cancelInlineCreate();
  const tab=activeTab();if(!tab?.sessionId)return toast('请先连接终端',true);
  const root=$('#file-list'),wasEmpty=!!$('.empty',root);
  // 创建期间不显示文件图标：占位两个空单元格，成功后 loadSftp 按类型渲染图标
  const row=document.createElement('div');row.className='file-row create-row';
  const slot=document.createElement('span'),iconSlot=document.createElement('span'),sizeSlot=document.createElement('span');sizeSlot.className='file-size';
  const editor=document.createElement('span');editor.className='rename-editor';
  const input=document.createElement('input');input.type='text';input.placeholder=kind==='dir'?'新目录名称':'新文件名';input.spellcheck=false;input.setAttribute('aria-label',kind==='dir'?'新建目录':'新建文件');
  const confirm=document.createElement('button');confirm.type='button';confirm.className='rename-confirm';confirm.textContent='✓';confirm.title='保存 (Enter)';
  const cancel=document.createElement('button');cancel.type='button';cancel.className='rename-cancel';cancel.textContent='×';cancel.title='取消 (Esc)';
  editor.append(input,confirm,cancel);
  row.append(slot,iconSlot,editor,sizeSlot);
  $('.empty',root)?.remove();
  root.prepend(row);
  createEditor={row,wasEmpty};
  const finish=async save=>{
    if(createEditor?.row!==row)return;
    const name=input.value.trim();
    if(!save||!name)return cancelInlineCreate();
    if(name.includes('/')||name.includes('\\')||name==='.'||name==='..'){toast('文件名不能包含路径分隔符',true);input.focus();return}
    confirm.disabled=true;cancel.disabled=true;
    try{
      if(kind==='dir'){
        await api('/api/sftp/mkdir',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,path:joinRemote(tab.last_path,name)})});
        cancelInlineCreate();toast('目录已创建');loadSftp();
      }else{
        const path=joinRemote(tab.last_path,name);
        await api('/api/sftp/file',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,path})});
        cancelInlineCreate();toast('文件已创建');await loadSftp();await openFileEditor(path);
      }
    }catch(err){
      toast(err.message,true);
      if(createEditor?.row===row){confirm.disabled=false;cancel.disabled=false;input.focus()}
    }
  };
  input.onkeydown=e=>{
    if(e.key==='Enter'){e.preventDefault();finish(true)}
    else if(e.key==='Escape'){e.preventDefault();finish(false)}
  };
  input.onblur=e=>{
    if(e.relatedTarget?.closest?.('.rename-editor'))return;
    setTimeout(()=>{if(document.activeElement?.closest?.('.rename-editor'))return;finish(false)},0);
  };
  confirm.onclick=()=>finish(true);
  cancel.onclick=()=>finish(false);
  input.focus();
}
function chmodModeFromGrid(){let mode=0;$$('#chmod-grid input:checked').forEach(cb=>mode|=Number(cb.dataset.bit));return mode}
function setChmodUI(mode){const value=Number(mode)&0o777;$$('#chmod-grid input').forEach(cb=>{cb.checked=!!(value&Number(cb.dataset.bit));cb.closest('.chmod-bit').classList.toggle('checked',cb.checked)});$('#chmod-mode').value=value.toString(8).padStart(3,'0')}
function changePermissions(item){
  const tab=activeTab();if(!tab?.sessionId)return toast('请先连接终端',true);
  const dialog=$('#chmod-dialog'),grid=$('#chmod-grid'),modeInput=$('#chmod-mode');
  $('#chmod-path').textContent=`${item.is_dir?'目录':'文件'} · ${joinRemote(tab.last_path,item.name)}`;
  grid.replaceChildren();
  for(const [role,r,w,x] of [['所有者',0o400,0o200,0o100],['组',0o040,0o020,0o010],['其他',0o004,0o002,0o001]]){
    const row=document.createElement('div');row.className='chmod-row';
    const label=document.createElement('span');label.className='chmod-role';label.textContent=role;
    row.append(label);
    for(const [bit,ch] of [[r,'r'],[w,'w'],[x,'x']]){
      const bitLabel=document.createElement('label');bitLabel.className='chmod-bit';
      const cb=document.createElement('input');cb.type='checkbox';cb.dataset.bit=String(bit);
      cb.addEventListener('change',()=>{bitLabel.classList.toggle('checked',cb.checked);modeInput.value=chmodModeFromGrid().toString(8).padStart(3,'0')});
      bitLabel.append(cb,document.createTextNode(ch));
      row.append(bitLabel);
    }
    grid.append(row);
  }
  setChmodUI(item.mode);
  modeInput.oninput=()=>{const value=modeInput.value.trim();if(/^[0-7]{3,4}$/.test(value))setChmodUI(parseInt(value,8))};
  $$('.chmod-presets button').forEach(btn=>btn.onclick=()=>setChmodUI(parseInt(btn.dataset.mode,8)));
  $('#chmod-form').onsubmit=async e=>{
    e.preventDefault();
    try{
      await api('/api/sftp/chmod',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,path:joinRemote(tab.last_path,item.name),mode:chmodModeFromGrid()})});
      dialog.close();toast('权限已修改');loadSftp();
    }catch(err){toast(err.message,true)}
  };
  dialog.showModal();modeInput.focus();modeInput.select();
}
function updateBatch(){$('#batch-btn').classList.toggle('hidden',!state.selectedFiles.size);$('#batch-btn').textContent=`批量操作 (${state.selectedFiles.size})`}
$('#batch-btn').onclick=async()=>{const items=[...state.selectedFiles],tab=activeTab();if(!items.length||!tab)return;const action=await themedInput('输入批量操作：move / copy / delete');if(!action)return;try{if(action==='delete'){if(!await themedConfirm(`递归删除选中的 ${items.length} 项？`))return;for(const item of items)await api('/api/sftp/delete',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,path:joinRemote(tab.last_path,item.name)})})}else if(action==='move'||action==='copy'){const target=await themedInput('目标目录完整路径');if(!target)return;for(const item of items)await api(`/api/sftp/${action}`,{method:'POST',body:JSON.stringify({session_id:tab.sessionId,source:joinRemote(tab.last_path,item.name),destination:joinRemote(target,item.name),overwrite:false})})}else return toast('未知操作',true);toast('批量操作完成');loadSftp()}catch(err){toast(err.message,true)}};

async function fileAction(item){const action=await themedInput(`操作 ${item.name}\n输入：rename / move / copy / delete${item.is_dir?'':' / download'}`);if(!action)return;const tab=activeTab(),source=joinRemote(tab.last_path,item.name);try{if(action==='download'&&!item.is_dir)return downloadFile(item.name);if(action==='delete'){if(!await themedConfirm(`递归删除“${item.name}”？`))return;await api('/api/sftp/delete',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,path:source})})}else if(['rename','move','copy'].includes(action)){const dst=await themedInput('目标完整路径',source);if(!dst||dst===source)return;await api(`/api/sftp/${action==='copy'?'copy':'move'}`,{method:'POST',body:JSON.stringify({session_id:tab.sessionId,source,destination:dst,overwrite:false})})}else return toast('未知操作',true);loadSftp();toast('操作完成')}catch(err){if(err.message.includes('exist')&&await themedConfirm('目标已存在，是否覆盖？'))toast('请重新操作并使用其他目标路径',true);else toast(err.message,true)}}
function chosenItems(item){return state.selectedFiles.has(item)&&state.selectedFiles.size?[...state.selectedFiles]:[item]}

function showFileMenu(event,item){const tab=activeTab(),items=chosenItems(item),paths=items.map(x=>joinRemote(tab.last_path,x.name));showContextMenu(event,[
  ...(!item.is_dir&&items.length===1?[{label:'编辑',run:()=>openFileEditor(paths[0])}]:[]),
  ...(!item.is_dir&&items.length===1?[{label:'下载',run:()=>downloadFile(item.name)}]:[]),
  {label:items.length>1?`复制 ${items.length} 项`:'复制',run:async()=>{state.remoteClipboard={sessionId:tab.sessionId,items:paths.map((path,i)=>({path,name:items[i].name})),mode:'copy'};toast('已复制，可在目标目录右键粘贴')}},
  {label:'粘贴到此目录',disabled:!item.is_dir||!state.remoteClipboard,run:()=>pasteRemote(joinRemote(tab.last_path,item.name))},
  {label:'重命名',disabled:items.length!==1,run:()=>startInlineRename(event.target.closest('.file-row'),item)},
  {label:'修改权限',disabled:items.length!==1,run:()=>changePermissions(item)},
  null,
  {label:items.length>1?`删除 ${items.length} 项`:'删除',run:async()=>{if(!await themedConfirm(`确定递归删除选中的 ${items.length} 项？`))return;for(const path of paths)await api('/api/sftp/delete',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,path})});loadSftp()}},
  {label:'复制文件路径',disabled:items.length!==1,run:()=>copyText(paths[0])}
])}
async function pasteRemote(destination){const tab=activeTab(),clip=state.remoteClipboard;if(!clip)return;if(clip.sessionId!==tab.sessionId)throw new Error('当前版本仅支持在同一个 SSH 会话内粘贴');for(const item of clip.items){const target=joinRemote(destination,item.name);try{await api('/api/sftp/copy',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,source:item.path,destination:target,overwrite:false})})}catch(err){if(!err.message.includes('存在')||!await themedConfirm(`${item.name} 已存在，是否覆盖？`))throw err;await api('/api/sftp/copy',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,source:item.path,destination:target,overwrite:true})})}}toast('粘贴完成');loadSftp()}

$('#upload-btn').onclick=()=>$('#upload-input').click();$('#upload-input').onchange=e=>uploadFiles(e.target.files, loadSftp);$('#sftp-refresh').onclick=()=>loadSftp();$('#sftp-go').onclick=()=>loadSftp();$('#sftp-path').onkeydown=e=>{if(e.key==='Enter')loadSftp()};$('#sftp-up').onclick=()=>{const p=activeTab()?.last_path||'.';loadSftp(p==='/'?'/':p.replace(/\/[^/]+\/?$/,'')||'/')};$('#mkdir-btn').onclick=()=>startInlineCreate('dir');
$('#new-file-btn').onclick=()=>startInlineCreate('file');
const drop=$('#file-list');['dragenter','dragover'].forEach(x=>drop.addEventListener(x,e=>{e.preventDefault();drop.classList.add('drag')}));['dragleave','drop'].forEach(x=>drop.addEventListener(x,e=>{e.preventDefault();drop.classList.remove('drag')}));drop.addEventListener('drop',e=>uploadFiles(e.dataTransfer.files, loadSftp));
drop.addEventListener('contextmenu',e=>{if(e.target.closest('.file-row'))return;const tab=activeTab();showContextMenu(e,[{label:'新建文件',run:()=>startInlineCreate('file')},{label:'新建目录',run:()=>startInlineCreate('dir')},{label:'上传文件',run:()=>$('#upload-input').click()},null,{label:'粘贴',disabled:!state.remoteClipboard,run:()=>pasteRemote(tab.last_path)},{label:'刷新',run:()=>loadSftp()}])});

export { loadSftp };
