import { api } from './core.js';

const storedSidebarAgentPermissionMode = sessionStorage.getItem('coshell-sidebar-agent-permission-mode');
const state = {
  tabs: [],
  activeId: null,
  servers: [],
  shortcuts: [],
  sshKeys: [],
  mcpServers: [],
  vault: null,
  agentSettings: null,
  appInfo: null,
  updateInfo: null,
  updateChecking: false,
  sidebarAgentPermissionMode: storedSidebarAgentPermissionMode === 'full_access' ? 'full_access' : 'request_approval',
  sidebarAgentPermissionPrompt: false,
  selectedFiles: new Set(),
  uploadTasks: new Map(),
  remoteClipboard: null,
  pendingReconnect: null,
  downloadTasks: new Map(),
  downloadMinimized: false,
  downloadPollTimer: null,
  downloadPollUntil: 0,
  editor: {cm: null, sessionId: null, path: null, mtime: null, dirty: false, saving: false},
  terminalBackground: {image: null, blur: 30, mask: 55},
};

function activeTab() {
  return state.tabs.find(tab => tab.id === state.activeId);
}

let saveTimer;
function saveTabs() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tabs = state.tabs.map((tab, position) => ({
      id: tab.id,
      title: tab.title,
      server_id: tab.server_id,
      position,
      last_path: tab.last_path || '.',
    }));
    api('/api/tabs', {method: 'PUT', body: JSON.stringify(tabs)}).catch(() => {});
  }, 250);
}

export { activeTab, saveTabs, state };
