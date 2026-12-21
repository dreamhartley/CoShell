// Remember manual expansion across streaming redraws without saving it in chat history.
const expanded = new WeakMap();

function renderAgentPlan(entry, running) {
  const items = Array.isArray(entry.items) ? entry.items : [];
  const done = items.filter(item => item?.status === 'completed').length;
  const panel = document.createElement('details');
  panel.className = 'agent-plan';
  panel.open = expanded.get(entry) ?? (done < items.length);
  const summary = document.createElement('summary');
  summary.textContent = `任务清单 · ${done}/${items.length}`;
  summary.onclick = event => {
    event.preventDefault();
    panel.open = !panel.open;
    expanded.set(entry, panel.open);
  };
  const list = document.createElement('ol');
  for (const item of items) {
    const row = document.createElement('li');
    const mark = document.createElement('span');
    const label = document.createElement('span');
    const status = item?.status;
    if (status === 'completed') {
      row.className = 'completed';
      mark.textContent = '✓';
      mark.title = '已完成';
    } else if (status === 'blocked') {
      row.className = 'blocked';
      mark.textContent = '!';
      mark.title = '受阻';
    } else if (status === 'in_progress') {
      row.className = 'current';
      mark.textContent = running ? '●' : '?';
      mark.title = running ? '进行中' : '待核实';
    } else {
      mark.textContent = '○';
      mark.title = '待处理';
    }
    mark.setAttribute('aria-label', mark.title);
    label.textContent = String(item?.step || '');
    row.append(mark, label);
    list.append(row);
  }
  panel.append(summary, list);
  return panel;
}

export { renderAgentPlan };
