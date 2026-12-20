/* js/ui/terminal-panel.js
   Renders the bottom terminal panel: a row of terminal tabs (like VS
   Code's "powershell", "powershell", "electron"...) plus the active
   xterm.js instance. Requires xterm.js + xterm-addon-fit to be loaded
   via <script> tags in index.html (window.Terminal / window.FitAddon).
*/
import { TerminalService } from '../services/terminal.js';
import { showToast } from './toast.js';

export const TerminalPanel = (() => {
  const panelEl = document.getElementById('terminalPanel');
  const tabsEl = document.getElementById('terminalTabs');
  const bodyEl = document.getElementById('terminalBody');
  const newBtn = document.getElementById('terminalNewBtn');
  const closeBtn = document.getElementById('terminalCloseBtn');
  const toggleBtn = document.getElementById('toggleTerminalBtn');

  // session.id -> { id, label, xterm, fitAddon, container, unsubData, unsubExit }
  const sessions = new Map();
  let activeId = null;
  let isOpen = false;
  let shellCounter = 0;

  function ensureLibsLoaded(){
    if(!window.Terminal || !window.FitAddon){
      console.error('[terminal-panel] xterm.js not found on window. Make sure index.html loads the xterm CDN scripts.');
      renderErrorTab('The terminal UI could not load xterm.js. This build currently depends on the CDN scripts in index.html, so check your connection or bundle xterm locally.');
      return false;
    }
    return true;
  }

  async function openNewTerminal(cwd){
    if(!ensureLibsLoaded()) return;

    const { id, error, label: returnedLabel, warning } = await TerminalService.createSession(cwd);
    if(error){
      if(sessions.size > 0){
        showToast(error, 'fa-solid fa-triangle-exclamation');
        return;
      }
      renderErrorTab(error);
      return;
    }

    shellCounter++;
    const label = returnedLabel || (window.vecozip.platform === 'win32' ? 'powershell' : 'shell');

    const container = document.createElement('div');
    container.className = 'terminal-instance';
    container.dataset.id = id;
    bodyEl.appendChild(container);

    const xterm = new window.Terminal({
      cursorBlink: true,
      fontFamily: "'Fira Code', Consolas, 'Courier New', monospace",
      fontSize: 13,
      theme: {
        background: '#0d0f14',
        foreground: '#d4d4d4',
        cursor: '#ffffff'
      }
    });
    const fitAddon = new window.FitAddon.FitAddon();
    xterm.loadAddon(fitAddon);
    xterm.open(container);
    fitAddon.fit();

    if(warning){
      xterm.write(`\x1b[33m${warning}\x1b[0m`);
    }

    xterm.onData((data) => {
      TerminalService.write(id, data);
    });

    const unsubData = TerminalService.onData(id, (data) => {
      xterm.write(data);
    });

    const unsubExit = TerminalService.onExit(id, () => {
      closeTerminal(id);
    });

    sessions.set(id, { id, label, xterm, fitAddon, container, unsubData, unsubExit });

    TerminalService.resize(id, xterm.cols, xterm.rows);

    setActive(id);
    renderTabs();
    show();
  }

  function renderErrorTab(message){
    show();
    tabsEl.innerHTML = '';
    bodyEl.innerHTML = `<div class="terminal-error">${message}</div>`;
  }

  function setActive(id){
    activeId = id;
    sessions.forEach((s) => {
      s.container.classList.toggle('active', s.id === id);
    });
    const session = sessions.get(id);
    if(session){
      requestAnimationFrame(() => {
        session.fitAddon.fit();
        TerminalService.resize(id, session.xterm.cols, session.xterm.rows);
        session.xterm.focus();
      });
    }
    renderTabs();
  }

  function renderTabs(){
    tabsEl.innerHTML = '';
    sessions.forEach((s) => {
      const tab = document.createElement('div');
      tab.className = 'terminal-tab' + (s.id === activeId ? ' active' : '');
      tab.innerHTML = `
        <i class="fa-solid fa-terminal"></i>
        <span>${s.label}</span>
        <span class="terminal-tab-close"><i class="fa-solid fa-xmark"></i></span>
      `;
      tab.addEventListener('click', (e) => {
        if(e.target.closest('.terminal-tab-close')){
          closeTerminal(s.id);
          return;
        }
        setActive(s.id);
      });
      tabsEl.appendChild(tab);
    });
  }

  async function closeTerminal(id){
    const session = sessions.get(id);
    if(!session) return;

    session.unsubData();
    session.unsubExit();
    session.xterm.dispose();
    session.container.remove();
    sessions.delete(id);

    await TerminalService.kill(id);

    if(activeId === id){
      const remaining = Array.from(sessions.keys());
      activeId = remaining.length ? remaining[remaining.length - 1] : null;
    }

    renderTabs();
    if(activeId) setActive(activeId);
    if(sessions.size === 0) hide();
  }

  function show(){
    isOpen = true;
    panelEl.classList.add('visible');
    toggleBtn?.classList.add('active');
    const session = sessions.get(activeId);
    if(session){
      requestAnimationFrame(() => session.fitAddon.fit());
    }
  }

  function hide(){
    isOpen = false;
    panelEl.classList.remove('visible');
    toggleBtn?.classList.remove('active');
  }

  function toggle(cwd){
    if(isOpen){
      hide();
    } else if(sessions.size === 0){
      openNewTerminal(cwd);
    } else {
      show();
    }
  }

  function handleResize(){
    if(!isOpen) return;
    const session = sessions.get(activeId);
    if(session){
      session.fitAddon.fit();
      TerminalService.resize(activeId, session.xterm.cols, session.xterm.rows);
    }
  }

  function init(getCwd){
    newBtn?.addEventListener('click', () => openNewTerminal(getCwd ? getCwd() : undefined));
    closeBtn?.addEventListener('click', () => hide());
    window.addEventListener('resize', handleResize);
    window.addEventListener('terminal-panel-resized', handleResize);
  }

  async function disposeAll(){
    const ids = Array.from(sessions.keys());
    for(const id of ids){
      await closeTerminal(id);
    }
  }

  return { init, openNewTerminal, toggle, show, hide, disposeAll };
})();
