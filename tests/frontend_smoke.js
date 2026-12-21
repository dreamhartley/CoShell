(async () => {
  const errors = [];
  window.addEventListener('error', event => errors.push(event.message));
  window.addEventListener('unhandledrejection', event => errors.push(String(event.reason)));
  const $ = selector => document.querySelector(selector);
  const check = (condition, label) => { if (!condition) throw new Error(label); };
  async function waitFor(condition, label) {
    for (let i = 0; i < 60; i++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(label + ' ' + $('#toast-stack').textContent);
  }
  await import('/static/app.js');
  const {state} = await import('/static/js/state.js');
  const {newTerminal, activateTab, sendTerminalInput} = await import('/static/js/terminal.js');
  await waitFor(() => state.appInfo && $('.agent-welcome'), 'startup');
  $('#host-library-button').click();
  check(!$('#host-manager').classList.contains('hidden'), 'host manager');
  $('#host-manager-close').click();
  $('#settings-btn').click();
  await waitFor(() => $('#settings-dialog').open, 'settings');
  $('#settings-dialog').close();

  // Keep xterm, CodeMirror and the event handlers real. No SSH or model traffic.
  const file = {name:'demo.txt', path:'/demo.txt', size:3, mtime:1, content:'abc'};
  let sent, saved, uploaded, quickFix, savedChat, finishPlan, listings = 0;
  const originalFetch = window.fetch;
  window.fetch = async (path, options = {}) => {
    const json = value => new Response(JSON.stringify(value), {headers:{'Content-Type':'application/json'}});
    if (path.startsWith('/api/system-info?')) return json({load:[], ip:'127.0.0.1'});
    if (path.startsWith('/api/sftp/list?')) {
      listings++;
      return json({path:'/', items:[file]});
    }
    if (path.startsWith('/api/sftp/editor?')) return json(file);
    if (path === '/api/sftp/editor') {
      saved = JSON.parse(options.body);
      return json({mtime:2});
    }
    if (path === '/api/sftp/uploads') return json({upload_id:'mock'});
    if (path === '/api/sftp/uploads/mock?offset=0') {
      uploaded = await options.body.text();
      return json({written:uploaded.length});
    }
    if (path === '/api/sftp/uploads/mock/finish') return json({ok:true});
    if (path === '/api/agent/quick-fix/stream') {
      quickFix = JSON.parse(options.body);
      return new Response('{"type":"answer","message":"quick answer"}\n');
    }
    if (path.startsWith('/api/agent/status?')) return json({model:'test', used:100, window:400});
    if (path === '/api/agent/chat/stream/attachments') {
      sent = options.body;
      const plan = (first, second) => ({type:'plan_update', items:[
        {step:'Check <service>', status:first}, {step:'Verify', status:second}
      ]});
      return new Response(new ReadableStream({
        start(controller) {
          const emit = event => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
          emit({type:'task_progress', reported:42});
          emit(plan('in_progress', 'pending'));
          emit(plan('completed', 'in_progress'));
          finishPlan = () => {
            emit(plan('completed', 'completed'));
            emit({type:'answer', message:'test reply'});
            controller.close();
          };
        }
      }));
    }
    if (path === '/api/agent/chats') {
      savedChat = JSON.parse(options.body);
      return json({ok:true});
    }
    return originalFetch(path, options);
  };
  const a = newTerminal({id:'one'}), b = newTerminal({id:'two'});
  Object.assign(a, {status:'connected', sessionId:'test-session', ws:{readyState:WebSocket.OPEN, send(){}}});
  activateTab(a.id);
  await waitFor(() => $('.file-row'), 'file list');
  $('.file-row').dispatchEvent(new MouseEvent('dblclick'));
  await waitFor(() => $('#file-editor-dialog').open, 'open editor');
  state.editor.cm.setValue('updated');
  $('#file-editor-save').click();
  await waitFor(() => saved && listings === 2, 'refresh after save');
  check(saved.content === 'updated' && saved.expected_mtime === 1, 'editor payload');
  $('#file-editor-close').click();

  const files = new DataTransfer();
  files.items.add(new File(['abc'], file.name, {type:'text/plain'}));
  $('#file-list').dispatchEvent(new DragEvent('drop', {dataTransfer:files}));
  await waitFor(() => uploaded === 'abc' && listings === 3, 'refresh after upload');
  check(!state.uploadTasks.size, 'upload cleanup');

  sendTerminalInput(a, '/agent --explain check\r');
  await waitFor(() => quickFix && !a.quickAgentBusy, 'terminal Agent');
  check(quickFix.explain_only && quickFix.message === 'check' && !a.agentChat.length, 'quick fix isolation');

  $('[data-panel="agent"]').click();
  const input = $('#agent-chat-input');
  const key = key => input.dispatchEvent(new KeyboardEvent('keydown', {key, cancelable:true}));
  input.dispatchEvent(new ClipboardEvent('paste', {clipboardData:files}));
  check($('.agent-file-chip'), 'paste');
  $('.agent-file-chip button').click();
  check($('#agent-files').hidden, 'remove attachment');
  $('#panel-agent').dispatchEvent(new DragEvent('drop', {dataTransfer:files}));
  activateTab(b.id);
  check($('#agent-files').hidden && input.disabled, 'tab isolation');
  activateTab(a.id);
  check(!$('#agent-files').hidden && !input.disabled, 'restore draft');
  input.value = '/st';
  input.dispatchEvent(new Event('input'));
  key('Tab');
  check(input.value === '/status', 'completion');
  key('Enter');
  await waitFor(() => !$('#agent-status').hidden, 'status');
  check(!sent && a.agentFiles.length === 1, 'status preserves attachment');
  key('Escape');
  check($('#agent-status').hidden, 'dismiss status');
  input.value = 'inspect';
  key('Enter');
  await waitFor(() => $('.agent-plan summary')?.textContent.includes('1/2'), 'live plan');
  check($('.agent-plan').open && $('.agent-plan .current').textContent.includes('Verify'), 'current step');
  finishPlan();
  await waitFor(() => !a.agentBusy && $('#agent-chat').textContent.includes('test reply'), 'chat stream');
  check(sent.get('files').name === file.name && JSON.parse(sent.get('payload')).session_id === a.sessionId, 'chat payload');
  check($('#agent-files').hidden, 'clear sent files');
  check(savedChat.display.filter(entry => entry.kind === 'plan').length === 1, 'one checklist per turn');
  check($('.agent-plan summary').textContent.includes('2/2') && !$('.agent-plan').open, 'completed checklist');
  $('.agent-plan summary').click();
  check($('.agent-plan').open && document.querySelectorAll('.agent-plan .completed').length === 2, 'expand checklist');
  check($('.agent-plan li').textContent.includes('<service>') && !$('.agent-plan service'), 'plain text step');
  activateTab(b.id);
  check(!$('.agent-plan'), 'checklist tab isolation');
  activateTab(a.id);
  check($('.agent-plan').open, 'preserve expansion');
  check(!errors.length, errors.join('\n'));
})().then(() => window.smokeResult = 'ok', error => window.smokeResult = String(error) + '\n' + error.stack);
true
