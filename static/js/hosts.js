import { $, $$, api, toast, themedChoice, themedConfirm, esc } from './core.js';
import { state } from './state.js';
import { closeContextMenu, showContextMenu } from './menus.js';
import { openEditor } from './forms.js';

function createHostManager({newTerminal, openConnect, connectTab, openVault}) {
  function showHostManager(){
    renderHostManager();
    $('#host-manager').classList.remove('hidden');
    $('#host-manager-search').focus();
  }
  function hideHostManager(){ $('#host-manager').classList.add('hidden');closeContextMenu() }
  function connectSavedServer(server){
    hideHostManager();
    const tab=newTerminal({title:server.name,server_id:server.id});
    if(!state.vault?.vault_unlocked){state.pendingReconnect=tab;openVault();return}
    connectTab(tab,{server_id:server.id});
  }
  function recentConnectionLabel(value){
    if(!value)return '尚未连接';
    const time=new Date(value.includes('T')?value:`${value.replace(' ','T')}Z`),seconds=Math.max(0,(Date.now()-time.getTime())/1000);
    if(!Number.isFinite(seconds))return '最近使用';
    if(seconds<60)return '刚刚连接';
    if(seconds<3600)return `${Math.floor(seconds/60)} 分钟前`;
    if(seconds<86400)return `${Math.floor(seconds/3600)} 小时前`;
    if(seconds<604800)return `${Math.floor(seconds/86400)} 天前`;
    return time.toLocaleDateString('zh-CN',{month:'short',day:'numeric'});
  }
  const hostSystemIcons={
    default:{label:'未知系统'},linux:{label:'Linux'},ubuntu:{label:'Ubuntu'},debian:{label:'Debian'},
    fedora:{label:'Fedora'},centos:{label:'CentOS'},rhel:{label:'Red Hat'},rocky:{label:'Rocky Linux'},
    alma:{label:'AlmaLinux'},alpine:{label:'Alpine Linux'},arch:{label:'Arch Linux'},opensuse:{label:'openSUSE'},
    kali:{label:'Kali Linux'},mint:{label:'Linux Mint'},amazon:{label:'Amazon Linux'},oracle:{label:'Oracle Linux'},
    freebsd:{label:'FreeBSD'},macos:{label:'macOS'},windows:{label:'Windows'},gentoo:{label:'Gentoo'},void:{label:'Void Linux'}
  };
  function hostIconMarkup(server){const type=hostSystemIcons[server.os_type]?server.os_type:'default',icon=hostSystemIcons[type];return `<span class="host-icon host-icon-${type}" title="${icon.label}" aria-hidden="true">${type==='default'?'<span class="host-icon-server"><i></i><i></i></span>':`<img src="/static/icons/os/${type}.svg" alt="">`}</span>`}
  function showHostMenu(event,server){showContextMenu(event,[
    {label:'连接',run:()=>connectSavedServer(server)},
    {label:'编辑',run:()=>editServer(server)},
    {label:'打开workspace',run:()=>openServerWorkspace(server)},
    null,
    {label:'删除',run:()=>deleteServer(server)}
  ])}
  function renderHostManager(){
    const query=$('#host-manager-search').value.trim().toLowerCase(),root=$('#host-manager-list');root.replaceChildren();
    const servers=state.servers.filter(server=>`${server.name} ${server.host} ${server.username} ${server.note||''}`.toLowerCase().includes(query));
    $('#host-manager-count').textContent=query?`${servers.length} 个结果`:`${state.servers.length} 台主机`;
    for(const server of servers){
      const card=document.createElement('article');card.className='host-card';card.tabIndex=0;card.setAttribute('aria-label',`${server.name}，双击连接`);
      card.innerHTML=`${hostIconMarkup(server)}<span class="host-card-copy"><strong>${esc(server.name)}</strong><span>${esc(server.username)}@${esc(server.host)}${server.port===22?'':`:${server.port}`}</span><small>${esc(recentConnectionLabel(server.last_connected_at))}</small></span><button class="host-card-more" type="button" aria-label="${esc(server.name)} 的更多操作">•••</button>`;
      card.onclick=()=>{$$('.host-card',root).forEach(item=>item.classList.toggle('selected',item===card))};
      card.ondblclick=()=>connectSavedServer(server);card.oncontextmenu=event=>showHostMenu(event,server);
      card.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();connectSavedServer(server)}};
      $('.host-card-more',card).onclick=event=>{event.stopPropagation();showHostMenu(event,server)};root.append(card)
    }
    if(!root.children.length){
      root.innerHTML=query?'<div class="host-manager-empty"><span class="host-manager-empty-search" aria-hidden="true"></span><strong>没有匹配的主机</strong></div>':'<div class="host-manager-empty"><span class="host-manager-empty-icon" aria-hidden="true"></span><strong>点击右上新建主机</strong></div>';
    }
  }
  $('#host-library-button').onclick=showHostManager;
  $('#host-manager-close').onclick=hideHostManager;
  $('#host-manager-new').onclick=()=>openConnect({forceSave:true,saveOnly:true});
  $('#host-manager-search').oninput=renderHostManager;
  $('#host-manager').addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();hideHostManager();$('#host-library-button').focus()}});
  $('#welcome-connect').onclick=showHostManager;

  async function loadServers(){state.servers=await api('/api/servers');renderHostManager()}
  async function openServerWorkspace(server){try{await api(`/api/servers/${server.id}/workspace/open`,{method:'POST'});toast('已在资源管理器中打开 workspace')}catch(err){toast(err.message||'打开 workspace 失败',true)}}
  async function deleteServer(server){if(!await themedConfirm(`删除主机“${server.name}”？`,{title:'删除主机',confirmText:'删除',danger:true}))return;const deleteWorkspace=await themedConfirm(`是否同时删除“${server.name}”对应 workspace 中的所有文件？\n\n选择“取消”将保留这些文件。`);await api(`/api/servers/${server.id}?delete_workspace=${deleteWorkspace}`,{method:'DELETE'});await loadServers();toast(deleteWorkspace?'主机和 workspace 已删除':'主机已删除，workspace 已保留')}
  function updateServerEditorAuthFields(form=$('#editor-form')){
    const usesKey=form.elements.auth_type.value==='private_key',usesSavedKey=!!form.elements.ssh_key_id.value;
    for(const [name,visible] of [['password',!usesKey],['ssh_key_id',usesKey],['private_key',usesKey&&!usesSavedKey],['passphrase',usesKey&&!usesSavedKey]]){
      const input=form.elements[name];
      input.closest('label').classList.toggle('hidden',!visible);
      input.disabled=!visible;
    }
  }
  function editServer(s){
    openEditor('编辑主机',[
    ['name','名称',s.name],['host','主机',s.host],['port','端口',s.port,'number'],['username','用户名',s.username],['auth_type','认证方式',s.auth_type,'select'],['ssh_key_id','密码库密钥',s.ssh_key_id||'','sshkey'],['password','新密码（留空保持不变）','', 'password'],['private_key','新私钥（留空保持不变）','','textarea'],['passphrase','新私钥口令（留空保持不变）','','password'],['note','备注',s.note,'textarea']
    ],async d=>{
      const usesKey=d.auth_type==='private_key';
      const changed = d.host.trim().toLowerCase() !== s.host.trim().toLowerCase()
        || Number(d.port) !== s.port || d.username.trim() !== s.username.trim();
      let target = `/api/servers/${s.id}`;
      if (changed) {
        const choice = await themedChoice(
          `${s.username}@${s.host}:${s.port} → ${d.username}@${d.host}:${d.port}\n另存时保留原主机，不复制留空的密码或私钥。更新原主机会沿用已保存的凭据、Agent 会话和工作区。`,
          [{label:'另存为新主机', value:'new'}, {label:'更新原主机并沿用', value:'reuse'}],
          '连接目标已变化'
        );
        if (!choice) return false;
        target = choice === 'new' ? '/api/servers' : target + '?reuse_context=true';
      }
      await api(target,{method:target === '/api/servers' ? 'POST' : 'PUT',body:JSON.stringify({
        ...d,
        port:Number(d.port),
        ssh_key_id:usesKey&&d.ssh_key_id?Number(d.ssh_key_id):null,
        password:!usesKey&&d.password?d.password:null,
        private_key:usesKey&&d.private_key?d.private_key:null,
        passphrase:usesKey&&d.passphrase?d.passphrase:null,
      })});
      await loadServers();
    });
    const form=$('#editor-form');
    form.elements.auth_type.addEventListener('change',()=>updateServerEditorAuthFields(form));
    form.elements.ssh_key_id.addEventListener('change',()=>updateServerEditorAuthFields(form));
    updateServerEditorAuthFields(form);
  }
  return {loadServers, hideHostManager};
}

export { createHostManager };
