import { $, api, toast, themedConfirm, uid } from './core.js';
import { state, activeTab } from './state.js';
import { sftpFileIconPath } from './file-paths.js';

function renderUploadTask(task){const root=$('#file-list');let row=$(`.upload-row[data-upload-key="${CSS.escape(task.key)}"]`,root);if(!row){$('.empty',root)?.remove();row=document.createElement('div');row.className='file-row upload-row';row.dataset.uploadKey=task.key;row.innerHTML=`<span></span><img class="file-icon" src="${sftpFileIconPath({name:task.file.name,is_dir:false})}" alt="" aria-hidden="true" draggable="false"><span class="file-name"></span><span class="upload-progress"><span class="upload-ring"></span><span class="upload-percent">0%</span></span>`;$('.file-name',row).textContent=task.file.name;root.append(row)}const percent=task.file.size?Math.min(100,Math.round(task.written/task.file.size*100)):100;$('.upload-ring',row).style.setProperty('--progress',`${percent*3.6}deg`);$('.upload-percent',row).textContent=task.status==='error'?'失败':task.status==='finishing'?'校验中':`${percent}%`;row.classList.toggle('upload-error',task.status==='error')}
async function beginUpload(task,overwrite=false){const tab=state.tabs.find(t=>t.id===task.tabId);if(!tab?.sessionId)throw new Error('SSH 会话已断开');const init=await api('/api/sftp/uploads',{method:'POST',body:JSON.stringify({session_id:tab.sessionId,path:task.directory,filename:task.file.name,size:task.file.size,overwrite})});task.uploadId=init.upload_id;const chunkSize=1024*1024;for(let offset=0;offset<task.file.size;offset+=chunkSize){const chunk=task.file.slice(offset,Math.min(offset+chunkSize,task.file.size));const result=await api(`/api/sftp/uploads/${task.uploadId}?offset=${offset}`,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:chunk});task.written=result.written;renderUploadTask(task)}task.status='finishing';renderUploadTask(task);await api(`/api/sftp/uploads/${task.uploadId}/finish`,{method:'POST'});task.status='done'}
async function uploadFiles(files, loadSftp) {
  const tab = activeTab();
  if (!tab?.sessionId) return toast('请先连接终端', true);
  const tasks = [...files].map(file => ({
    key: uid(), file, tabId: tab.id, directory: tab.last_path,
    written: 0, status: 'uploading', uploadId: null
  }));
  tasks.forEach(task => {
    state.uploadTasks.set(task.key, task);
    renderUploadTask(task);
  });
  for (const task of tasks) {
    try {
      await beginUpload(task);
    } catch (err) {
      if (task.uploadId) {
        await api(`/api/sftp/uploads/${task.uploadId}`, {method: 'DELETE'}).catch(() => {});
        task.uploadId = null;
      }
      if (err.message.includes('存在') && await themedConfirm(`${task.file.name} 已存在，是否覆盖？`)) {
        try {
          await beginUpload(task, true);
        } catch (retry) {
          if (task.uploadId) await api(`/api/sftp/uploads/${task.uploadId}`, {method: 'DELETE'}).catch(() => {});
          task.status = 'error';
          toast(retry.message, true);
        }
      } else {
        task.status = 'error';
        toast(`${task.file.name}: ${err.message}`, true);
      }
      renderUploadTask(task);
    }
    if (task.status === 'error') continue;
    state.uploadTasks.delete(task.key);
    toast(`已上传 ${task.file.name}`);
  }
  loadSftp();
}

export { renderUploadTask, uploadFiles };
