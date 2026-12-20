import { FileManager } from '../core/file-manager.js';
import { ExplorerManager } from '../features/explorer-manager.js';
import { showToast } from './toast.js';
import { TerminalCommands } from '../commands/terminal.js';

export function initTitlebar() {
  const dropdownMenu = document.createElement('div');
  dropdownMenu.className = 'dropdown-menu';
  document.body.appendChild(dropdownMenu);

  const menuData = {
    file: [
      ['Import Project', 'Ctrl+O'],
      'sep',
      ['New File', 'Ctrl+N'],
      ['New Folder', 'Ctrl+Shift+N'],
      'sep',
      ['Refresh Explorer', 'F5'],
      'sep',
      ['Close All Tabs', 'Ctrl+K W']
    ],
    edit: [
      ['Undo', 'Ctrl+Z'],
      ['Redo', 'Ctrl+Y'],
      'sep',
      ['Cut', 'Ctrl+X'],
      ['Copy', 'Ctrl+C'],
      ['Paste', 'Ctrl+V']
    ],
    view: [
      ['Toggle Sidebar', 'Ctrl+B'],
      ['Toggle Terminal', 'Ctrl+`'],
      ['New Terminal', 'Ctrl+Shift+`'],
      ['Command Palette', 'Ctrl+Shift+P']
    ],
    help: [
      ['Welcome'],
      'sep',
      ['About VecoZip']
    ]
  };

  function buildMenuHtml(items) {
    return items.map(item => {
      if (item === 'sep') return '<div class="ctx-sep"></div>';
      const [label, shortcut] = item;
      return `<div class="ctx-item">${label}${shortcut ? `<span class="ctx-shortcut">${shortcut}</span>` : ''}</div>`;
    }).join('');
  }

  let openMenuKey = null;

  document.querySelectorAll('.menu-item').forEach(item => {
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = item.dataset.menu;
      if (openMenuKey === key) {
        closeMenu();
        return;
      }
      openMenu(item, key);
    });
  });

  function handleMenuAction(label) {
    switch (label) {
      case 'Import Project':
        ExplorerManager.importProject();
        break;
      case 'New File':
        ExplorerManager.createNewFile(null);
        break;
      case 'New Folder':
        ExplorerManager.createNewFolder(null);
        break;
      case 'Refresh Explorer':
        ExplorerManager.refreshExplorer();
        break;
      case 'Close All Tabs':
        ExplorerManager.closeAllTabs();
        break;
      case 'Toggle Terminal':
        TerminalCommands.toggleTerminalPanel();
        break;
      case 'New Terminal':
        TerminalCommands.openNewTerminal();
        break;
      case 'About VecoZip':
        showToast('VecoZip v1.0 — local desktop editor', 'fa-solid fa-file-zipper');
        break;
      case 'Welcome':
        ExplorerManager.showWelcome();
        break;
      default:
        showToast(`${label} — coming soon`, 'fa-solid fa-circle-info');
    }
  }

  function openMenu(item, key) {
    document.querySelectorAll('.menu-item').forEach(m => m.classList.remove('open'));
    item.classList.add('open');
    openMenuKey = key;
    dropdownMenu.innerHTML = buildMenuHtml(menuData[key] || []);
    dropdownMenu.classList.add('visible');
    const rect = item.getBoundingClientRect();
    dropdownMenu.style.left = rect.left + 'px';
    dropdownMenu.style.top = rect.bottom + 2 + 'px';

    dropdownMenu.querySelectorAll('.ctx-item').forEach(ci => {
      ci.addEventListener('click', (e) => {
        e.stopPropagation();
        handleMenuAction(ci.childNodes[0].textContent.trim());
        closeMenu();
      });
    });
  }

  function closeMenu() {
    document.querySelectorAll('.menu-item').forEach(m => m.classList.remove('open'));
    dropdownMenu.classList.remove('visible');
    openMenuKey = null;
  }

  document.addEventListener('click', closeMenu);

  document.getElementById('globalSearchInput').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const term = e.target.value.trim();
    if (!term) return;

    const withExt = term.includes('.') ? term : `${term}.html`;
    const found = FileManager.findByName(withExt) || FileManager.findByName(term);
    if (found) {
      ExplorerManager.openFile(found.id);
      showToast(`Opened ${found.name}`, 'fa-solid fa-file');
    } else {
      showToast(`No file matching "${term}"`, 'fa-solid fa-magnifying-glass');
    }
  });

  document.getElementById('settingsBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    showToast('Settings — coming soon', 'fa-solid fa-gear');
  });

  document.getElementById('toggleTerminalBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    TerminalCommands.toggleTerminalPanel();
  });

  document.addEventListener('keydown', (e) => {
    // Ctrl+` toggles the terminal panel (VS Code convention).
    // Ctrl+Shift+` opens a brand new terminal.
    if ((e.ctrlKey || e.metaKey) && e.key === '`') {
      e.preventDefault();
      if (e.shiftKey) {
        TerminalCommands.openNewTerminal();
      } else {
        TerminalCommands.toggleTerminalPanel();
      }
    }
  });

  initWindowControls();
}

function initWindowControls() {
  const minimizeBtn = document.getElementById('minimizeBtn');
  const maximizeBtn = document.getElementById('maximizeBtn');
  const closeBtn = document.getElementById('closeBtn');
  const api = window.vecozip;

  if (api) {
    minimizeBtn?.addEventListener('click', () => api.minimize());
    maximizeBtn?.addEventListener('click', () => api.maximize());
    closeBtn?.addEventListener('click', () => api.close());

    api.isMaximized().then((maximized) => updateMaximizeIcon(maximizeBtn, maximized));
    api.onMaximizedChanged((maximized) => updateMaximizeIcon(maximizeBtn, maximized));
    return;
  }

  minimizeBtn?.addEventListener('click', () => showToast('Run with npm start for window controls', 'fa-solid fa-window-maximize'));
  maximizeBtn?.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  });
  closeBtn?.addEventListener('click', () => showToast('Close via terminal (Ctrl+C)', 'fa-solid fa-xmark'));
}

function updateMaximizeIcon(btn, maximized) {
  if (!btn) return;
  btn.innerHTML = maximized
    ? '<i class="fa-regular fa-clone"></i>'
    : '<i class="fa-regular fa-square"></i>';
}