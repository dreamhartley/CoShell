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
  const {newTerminal, activateTab, sendTerminalInput, loadServers} = await import('/static/js/terminal.js');
  await waitFor(() => state.appInfo && $('.agent-welcome'), 'startup');
  $('#host-library-button').click();
  check(!$('#host-manager').classList.contains('hidden'), 'host manager');
  const created = await fetch('/api/servers', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'Demo', host:'one.invalid', username:'demo'})
  });
  check(created.ok, 'create test host');
  await loadServers();
  $('.host-card-more').click();
  [...document.querySelectorAll('.context-menu button')].find(btn => btn.textContent === '编辑').click();
  const form = $('#editor-form');
  form.elements.host.value = 'two.invalid';
  form.requestSubmit();
  await waitFor(() => $('#app-prompt-dialog').open, 'changed target prompt');
  $('#app-prompt-cancel').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  check($('#editor-dialog').open && form.elements.host.value === 'two.invalid', 'keep host edits on cancel');
  form.requestSubmit();
  await waitFor(() => $('#app-prompt-dialog').open, 'retry save');
  $('.app-prompt-option').click();
  $('#app-prompt-submit').click();
  await waitFor(() => !$('#editor-dialog').open, 'save separate host');
  check(state.servers.map(s => s.host).sort().join() === 'one.invalid,two.invalid', 'separate hosts');
  $('#host-manager-close').click();
  $('#settings-btn').click();
  await waitFor(() => $('#settings-dialog').open, 'settings');
  $('#settings-dialog').close();

  // Keep xterm, CodeMirror and the event handlers real. No SSH or model traffic.
  const file = {name:'demo.txt', path:'/demo.txt', size:3, mtime:1, sha256:'a'.repeat(64), content:'abc'};
  let approval, conflict = true, attempts = 0, stopRequests = 0;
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
      attempts++;
      if (conflict) return new Response(JSON.stringify({detail:'远端文件已被其他程序修改'}), {status:409});
      saved = JSON.parse(options.body);
      return json({mtime:2, sha256:'b'.repeat(64)});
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
    if (path === '/api/agent/approval') {
      approval = JSON.parse(options.body);
      return json({ok:true});
    }
    if (path === '/api/agent/chat/stream') {
      stopRequests++;
      return new Promise((resolve, reject) => options.signal.addEventListener('abort',
        () => reject(new DOMException('stopped', 'AbortError')), {once:true}));
    }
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
          emit({type:'command_approval_required', approval_id:'test-approval-id', command:'test'});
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
  await waitFor(() => $('#app-prompt-dialog').open, 'remote edit conflict');
  $('#app-prompt-cancel').click();
  await waitFor(() => !state.editor.saving, 'cancel save');
  check(attempts === 1 && !saved && state.editor.dirty && state.editor.cm.getValue() === 'updated', 'keep draft');
  conflict = false;
  $('#file-editor-save').click();
  await waitFor(() => saved && listings === 2, 'refresh after save');
  check(saved.content === 'updated' && saved.expected_mtime === 1 && saved.expected_sha256 === file.sha256, 'editor payload');
  $('#file-editor-close').click();

  const files = new DataTransfer();
  files.items.add(new File(['abc'], file.name, {type:'text/plain'}));
  $('#file-list').dispatchEvent(new DragEvent('drop', {dataTransfer:files}));
  await waitFor(() => uploaded === 'abc' && listings === 3, 'refresh after upload');
  check(!state.uploadTasks.size, 'upload cleanup');

  await new Promise(resolve => a.term.write('\r\nmock output\r\n', resolve));
  a.term.selectAll();
  sendTerminalInput(a, '/agent --explain check\r');
  await waitFor(() => quickFix && !a.quickAgentBusy, 'terminal Agent');
  check(quickFix.explain_only && quickFix.message === 'check' && !a.agentChat.length, 'quick fix isolation');
  check(quickFix.session_id === a.sessionId && quickFix.terminal_context.includes('mock output'), 'selected context');

  $('[data-panel="agent"]').click();
  const input = $('#agent-chat-input');
  const key = key => input.dispatchEvent(new KeyboardEvent('keydown', {key, cancelable:true}));
  input.dispatchEvent(new ClipboardEvent('paste', {clipboardData:files}));
  check($('.agent-file-chip'), 'paste');
  $('.agent-file-chip button').click();
  check($('#agent-files').hidden, 'remove attachment');
  $('#panel-agent').dispatchEvent(new DragEvent('drop', {dataTransfer:files}));
  input.value = 'draft one';
  Object.assign(b, {status:'connected', sessionId:'other-session', ws:{readyState:WebSocket.OPEN, send(){}}});
  activateTab(b.id);
  check($('#agent-files').hidden && !input.value && !input.disabled, 'tab isolation');
  await new Promise(resolve => b.term.write('\r\nearlier result\r\n$ ', resolve));
  sendTerminalInput(b, 'pwd\r');
  await new Promise(resolve => b.term.write('pwd\r\n/home/second\r\n$ ', resolve));
  sendTerminalInput(b, '/agent --explain pwd\r');
  await waitFor(() => quickFix.session_id === b.sessionId && !b.quickAgentBusy, 'second terminal Agent');
  check(quickFix.terminal_context.includes('/home/second') && !/earlier result|mock output/.test(quickFix.terminal_context),
    'last command context belongs to second tab');
  input.value = 'draft two';
  activateTab(a.id);
  check(!$('#agent-files').hidden && input.value === 'draft one', 'restore draft');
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
  activateTab(b.id);
  check($('#agent-approval-popover').classList.contains('hidden') && input.value === 'draft two', 'approval isolation');
  activateTab(a.id);
  $('#agent-approval-no').click();
  await waitFor(() => approval && !a.agentApproval, 'deny operation');
  check(approval.session_id === a.sessionId && approval.approved === false, 'approval owner');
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
  input.value = 'stop this task';
  key('Enter');
  await waitFor(() => stopRequests === 1 && a.agentBusy, 'running task');
  $('#agent-chat-send').click();
  await waitFor(() => !a.agentBusy && $('#agent-chat').textContent.includes('任务已停止'), 'stop task');
  check(stopRequests === 1 && !a.agentApproval, 'no retry after stop');
  check(!errors.length, errors.join('\n'));
})().then(() => window.smokeResult = 'ok', error => window.smokeResult = String(error) + '\n' + error.stack);
true
