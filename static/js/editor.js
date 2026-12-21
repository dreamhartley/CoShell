import { $, api, toast, themedConfirm } from './core.js';
import { state, activeTab } from './state.js';
import { showCodeMirrorMenu } from './menus.js';
import { themeModes, currentTheme } from './theme.js';

function createFileEditor(loadSftp) {
  function editorMode(name){const ext=(name.split('.').pop()||'').toLowerCase(),map={py:'python',js:'javascript',mjs:'javascript',cjs:'javascript',json:{name:'javascript',json:true},ts:'javascript',tsx:'javascript',html:'htmlmixed',htm:'htmlmixed',css:'css',scss:'text/x-scss',xml:'xml',svg:'xml',sh:'shell',bash:'shell',zsh:'shell',yaml:'yaml',yml:'yaml',md:'markdown',markdown:'markdown',c:'text/x-csrc',h:'text/x-csrc',cpp:'text/x-c++src',cc:'text/x-c++src',hpp:'text/x-c++src',java:'text/x-java',cs:'text/x-csharp'};return map[ext]||null}
  function editorModeLabel(name){const mode=editorMode(name);return typeof mode==='string'?mode:(mode?.json?'JSON':'纯文本')}
  function ensureEditor(){if(state.editor.cm)return state.editor.cm;const cm=CodeMirror.fromTextArea($('#file-editor-textarea'),{lineNumbers:true,indentUnit:2,tabSize:2,indentWithTabs:false,smartIndent:true,matchBrackets:true,autoCloseBrackets:true,styleActiveLine:true,lineWrapping:false,theme:themeModes[currentTheme()]==='dark'?'material-darker':'default',extraKeys:{'Ctrl-S':()=>saveFileEditor(),'Cmd-S':()=>saveFileEditor(),Tab:editor=>editor.somethingSelected()?editor.indentSelection('add'):editor.execCommand('insertSoftTab'),'Shift-Tab':editor=>editor.indentSelection('subtract')}});cm.on('change',()=>{if(!state.editor.loading){state.editor.dirty=true;updateEditorState()}});cm.on('cursorActivity',()=>{const pos=cm.getCursor();$('#file-editor-position').textContent=`Ln ${pos.line+1}, Col ${pos.ch+1}`});cm.getWrapperElement().addEventListener('contextmenu',event=>showCodeMirrorMenu(event,cm));state.editor.cm=cm;return cm}
  function updateEditorState(){const e=state.editor;$('#file-editor-dirty').classList.toggle('hidden',!e.dirty);$('#file-editor-state').textContent=e.saving?'正在保存…':e.dirty?'UTF-8 · 未保存':'UTF-8 · 已保存';$('#file-editor-save').disabled=e.saving||!e.dirty}
  let readSequence = 0;
  async function openFileEditor(path) {
    const tab = activeTab(), sessionId = tab?.sessionId;
    if (!sessionId) return toast('请先连接终端', true);
    if (state.editor.saving) return;
    const request = ++readSequence;
    try {
      const data = await api(`/api/sftp/editor?session_id=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(path)}`);
      if (request !== readSequence || tab !== activeTab() || tab.sessionId !== sessionId) return;
      const cm = ensureEditor();
      Object.assign(state.editor, {
        sessionId, path:data.path, mtime:data.mtime, sha256:data.sha256,
        dirty:false, saving:false, loading:true
      });
      cm.setOption('mode', editorMode(data.name));
      cm.setValue(data.content);
      cm.clearHistory();
      state.editor.loading = false;
      $('#file-editor-name').textContent = data.name;
      $('#file-editor-path').textContent = data.path;
      $('#file-editor-mode').textContent = editorModeLabel(data.name);
      updateEditorState();
      if (!$('#file-editor-dialog').open) $('#file-editor-dialog').showModal();
      setTimeout(() => { cm.refresh(); cm.focus(); }, 30);
    } catch (err) {
      if (request === readSequence && tab === activeTab()) toast(err.message, true);
    }
  }

  async function saveFileEditor(force=false) {
    const e = state.editor;
    if (!e.cm || !e.path || e.saving || !e.dirty) return;
    const content = e.cm.getValue();
    e.saving = true;
    updateEditorState();
    try {
      const result = await api('/api/sftp/editor', {method:'PUT', body:JSON.stringify({
        session_id:e.sessionId, path:e.path, content,
        expected_mtime:e.mtime, expected_sha256:e.sha256, force
      })});
      e.mtime = result.mtime;
      e.sha256 = result.sha256;
      e.dirty = e.cm.getValue() !== content;
      toast(e.dirty ? '已保存提交的版本，后续修改尚未保存' : '文件已保存');
      loadSftp();
    } catch (err) {
      if (!force && err.status === 409 && err.message.includes('其他程序修改')) {
        if (await themedConfirm(err.message + '\n\n仍要覆盖远端文件吗？')) {
          e.saving = false;
          return await saveFileEditor(true);
        }
      } else toast(err.message, true);
    } finally {
      e.saving = false;
      updateEditorState();
    }
  }

  async function reloadFileEditor() {
    if (state.editor.saving) return;
    if (activeTab()?.sessionId !== state.editor.sessionId) return toast('原 SSH 会话已断开，请保留本地修改', true);
    if (state.editor.dirty && !await themedConfirm('放弃未保存的更改并重新载入？')) return;
    await openFileEditor(state.editor.path);
  }
  async function closeFileEditor() {
    if (state.editor.saving) return;
    if (state.editor.dirty && !await themedConfirm('文件尚未保存，确定关闭？')) return;
    $('#file-editor-dialog').close();
  }
  $('#file-editor-save').onclick = () => saveFileEditor();
  $('#file-editor-reload').onclick = reloadFileEditor;
  $('#file-editor-close').onclick = closeFileEditor;
  $('#file-editor-dialog').addEventListener('cancel', e => { e.preventDefault(); closeFileEditor(); });
  $('#file-editor-dialog').addEventListener('close', () => { readSequence++; });
  return openFileEditor;
}

export { createFileEditor };
