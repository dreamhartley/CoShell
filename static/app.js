import { $, $$, api, toast } from './js/core.js';
import { state, activeTab } from './js/state.js';
import { currentTheme, applyTheme, restoreTheme, restoreTerminalBackground } from './js/theme.js';
import { loadApplicationInfo, checkForUpdates } from './js/updates.js';
import { refreshStatus, loadSSHKeys, autoUnlockVault } from './js/settings.js';
import {
  showReconnectPrompt, fitTerminal, scheduleTerminalFit, newTerminal, activateTab,
  loadServers
} from './js/terminal.js';
import { loadShortcuts } from './js/shortcuts.js';
import './js/commands.js';

const WELCOME_GREETINGS=[
  {start:0,messages:['夜深了。终端可以继续连着，人不用，有情况我盯着。','凌晨了。如果你还醒着，那我就陪你一起加班一会儿。']},
  {start:5,messages:['早呀~我已经在线，准备好陪你建立今天的第一条连接。','早上好。咖啡可以慢慢来，终端这边我帮你守着。']},
  {start:11,messages:['中午好。忙了一上午，记得给自己和服务器都喘口气。我在。','中午好～远程的世界还在转，这里可以安静一点。想连哪边？']},
  {start:14,messages:['嗨，下午好。还有主机要处理的话，我陪你；想歇一会儿也行。','下午好。午后容易犯困，终端这边我帮你盯着。需要连机还是排查？']},
  {start:18,messages:['嗨，傍晚好。想把今天的活儿收个尾，还是先歇会儿再说？','傍晚了。忙了一天，终于能喘口气了吧？我在。']},
  {start:20,messages:['嗨，晚上好。不着急下线的话，我陪你多待会儿。','晚上好。夜色下来了，终端的光刚好。今天想要做什么？']}
];
function welcomeGreeting(date=new Date()){
  const hour=date.getHours();let period=WELCOME_GREETINGS[0],periodIndex=0;
  for(let i=1;i<WELCOME_GREETINGS.length&&hour>=WELCOME_GREETINGS[i].start;i++){period=WELCOME_GREETINGS[i];periodIndex=i}
  const daySeed=date.getFullYear()*372+(date.getMonth()+1)*31+date.getDate()+periodIndex;
  return period.messages[daySeed%period.messages.length]
}
function updateWelcomeGreeting(date=new Date()){const target=$('#welcome-greeting');if(target)target.textContent=welcomeGreeting(date)}
updateWelcomeGreeting();
setInterval(()=>updateWelcomeGreeting(),60_000);

$$('.dialog-close').forEach(x=>x.addEventListener('click',()=>x.closest('dialog').close()));

$$('.side-tab').forEach(btn => {
  btn.onclick = () => {
    $$('.side-tab').forEach(x => x.classList.toggle('active', x === btn));
    $$('.side-panel').forEach(x => x.classList.toggle('active', x.id === `panel-${btn.dataset.panel}`));
  };
});

function bindSidebarResize() {
  const sidebar = $('#sidebar');
  const clampRatio = ratio => Math.max(240 / innerWidth, Math.min(.55, ratio));

  $('#sidebar-toggle').onclick = () => {
    sidebar.classList.toggle('collapsed');
    scheduleTerminalFit(activeTab());
  };
  let resizing = false;
  $('#resizer').onmousedown = () => { resizing = true; };
  window.addEventListener('mousemove', e => {
    if (!resizing) return;
    const ratio = clampRatio(e.clientX / innerWidth);
    sidebar.style.width = `${ratio * 100}%`;
    localStorage.setItem('webssh-sidebar-ratio', ratio);
  });
  window.addEventListener('mouseup', () => {
    if (resizing) scheduleTerminalFit(activeTab());
    resizing = false;
  });

  let ratio = Number(localStorage.getItem('webssh-sidebar-ratio'));
  if (!ratio) {
    const oldWidth = Number(localStorage.getItem('webssh-sidebar-width'));
    if (oldWidth) ratio = oldWidth / innerWidth;
  }
  if (ratio > 0) sidebar.style.width = `${clampRatio(ratio) * 100}%`;
}

bindSidebarResize();
window.addEventListener('resize', () => scheduleTerminalFit(activeTab()));
new ResizeObserver(() => fitTerminal(activeTab())).observe($('#terminals'));

async function init() {
  applyTheme(currentTheme(), false);
  await Promise.all([restoreTheme(), restoreTerminalBackground()]);
  await Promise.all([refreshStatus(), loadApplicationInfo()]);
  await autoUnlockVault();
  await Promise.all([loadServers(), loadShortcuts(), loadSSHKeys()]);

  const tabs = await api('/api/tabs');
  for (const data of tabs) {
    const tab = newTerminal(data);
    if (tab) showReconnectPrompt(tab);
  }
  activateTab(tabs.length ? tabs[0].id : null);
  if (state.appInfo?.packaged) checkForUpdates(false);
}

init().catch(err => toast(err.message, true));
