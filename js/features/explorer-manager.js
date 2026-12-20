import { FileManager } from '../core/file-manager.js';
import { TabManager } from '../core/tab-manager.js';
import { EditorManager } from './editor-manager.js';
import { showToast } from '../ui/toast.js';

export const ExplorerManager = (() => {
  const fileTreeEl = document.getElementById('fileTree');
  const openEditorsListEl = document.getElementById('openEditorsList');
  const tabbarEl = document.getElementById('tabbar');
  const ctxMenuEl = document.getElementById('fileContextMenu');

  let selectedNodeId = null;
  let renamingNodeId = null;
  let creatingNode = null;

  // Paths that have a saved AI codebase-index summary — used to show a
  // small checkmark badge in the tree. Populated by setIndexedPaths(),
  // called from main.js once CodebaseIndexer finishes (or loads an
  // existing index) for the current project.
  let indexedPaths = new Set();

  function setIndexedPaths(paths){
    indexedPaths = new Set(paths || []);
    renderFileTree();
  }

  function markPathIndexed(path){
    indexedPaths.add(path);
  }

  function init(){
    FileManager.init();
    renderFileTree();
    renderOpenEditors();
    renderTabs();
    bindGlobalEvents();
  }

  /* ---------- FILE TREE RENDERING ---------- */
  function renderFileTree(){
    fileTreeEl.innerHTML = '';
    const root = FileManager.getTree();
    renderChildren(root, fileTreeEl, 0);
  }

  function renderChildren(node, container, depth){
    if(!node.children) return;
    node.children
      .slice()
      .sort((a,b) => {
        if(a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .forEach(child => {
        const row = createTreeRow(child, depth);
        container.appendChild(row);
        if(child.type === 'folder'){
          const childWrap = document.createElement('div');
          childWrap.className = 'folder-children' + (child.expanded ? '' : ' collapsed');
          childWrap.dataset.parentId = child.id;
          renderChildren(child, childWrap, depth + 1);
          container.appendChild(childWrap);
        }
      });
  }

  function createTreeRow(node, depth){
    const row = document.createElement('div');
    row.className = 'tree-item' + (selectedNodeId === node.id ? ' selected' : '');
    row.dataset.id = node.id;
    row.dataset.type = node.type;
    row.style.paddingLeft = (8 + depth * 14) + 'px';

    const isFolder = node.type === 'folder';
    const iconInfo = FileManager.iconClassFor(node.name, isFolder);

    let inner = '';
    if(isFolder){
      inner += `<i class="fa-solid fa-chevron-down chevron${node.expanded ? '' : ' collapsed'}"></i>`;
    } else {
      inner += `<span class="indent" style="width:14px;"></span>`;
    }
    inner += `<i class="${iconInfo.cls} file-icon ${iconInfo.color}"></i>`;

    if(renamingNodeId === node.id){
      inner += `<input type="text" class="rename-input" value="${node.name}" data-id="${node.id}">`;
    } else {
      inner += `<span class="fname">${node.name}</span>`;
    }

    if(!isFolder && indexedPaths.has(node.path)){
      inner += `<span class="file-indexed-badge" title="Indexed by AI"><i class="fa-solid fa-circle-check"></i></span>`;
    }

    row.innerHTML = inner;

    if(renamingNodeId !== node.id){
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        selectedNodeId = node.id;
        if(isFolder){
          const expanded = FileManager.toggleFolder(node.id);
          renderFileTree();
        } else {
          openFile(node.id);
          renderFileTree();
        }
      });

      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        selectedNodeId = node.id;
        showContextMenu(e.clientX, e.clientY, node);
      });
    }

    return row;
  }

  /* ---------- RENAME ---------- */
  function startRename(nodeId){
    renamingNodeId = nodeId;
    renderFileTree();
    requestAnimationFrame(() => {
      const input = fileTreeEl.querySelector(`.rename-input[data-id="${nodeId}"]`);
      if(input){
        input.focus();
        input.select();
        input.addEventListener('keydown', (e) => {
          if(e.key === 'Enter') commitRename(nodeId, input.value);
          if(e.key === 'Escape'){ renamingNodeId = null; renderFileTree(); }
        });
        input.addEventListener('blur', () => commitRename(nodeId, input.value));
      }
    });
  }

  async function commitRename(nodeId, newName){
    renamingNodeId = null;
    newName = (newName || '').trim();
    if(!newName){ renderFileTree(); return; }
    const node = FileManager.findNode(nodeId);
    if(node && node.name !== newName){

      if(node.path && FileManager.isRealProject()){
        const result = await window.vecozip.renameTo(node.path, newName);
        if(!result.success){
          showToast(`Unable to rename ${node.name}`, 'fa-solid fa-circle-exclamation');
          renderFileTree();
          return;
        }
        FileManager.updatePathsAfterRename(node, result.newPath);
      }

      FileManager.renameNode(nodeId, newName);
      renderTabs();
      if(EditorManager.getCurrentFileId() === nodeId){
        EditorManager.render(node, handleEditorChange);
      }
      showToast(`Renamed to ${newName}`, 'fa-solid fa-pen');
    }
    renderFileTree();
    renderOpenEditors();
  }

  /* ---------- helpers: resolve target folder for create ops ---------- */
  function resolveCreateParentId(explicitParentId){
    // explicitParentId is used when called from a context menu on a specific node.
    // Otherwise (toolbar buttons), fall back to whatever is selected in the tree.
    if(explicitParentId) return explicitParentId;
    if(!selectedNodeId) return null;
    const selectedNode = FileManager.findNode(selectedNodeId);
    if(!selectedNode) return null;
    // If a file is selected, create alongside it -> use its parent folder.
    if(selectedNode.type === 'file'){
      const parentFolder = FileManager.findParent(selectedNodeId);
      return parentFolder ? parentFolder.id : null;
    }
    // If a folder is selected, create inside it.
    return selectedNodeId;
  }

  /* ---------- NEW FILE / FOLDER ---------- */
  async function createNewFile(parentId) {

    if(!FileManager.isRealProject()){
      showToast('Import a project first', 'fa-solid fa-folder-open');
      return;
    }

    const resolvedParentId = resolveCreateParentId(parentId);

  const parent =
    resolvedParentId
      ? FileManager.findNode(resolvedParentId)
      : FileManager.getTree();

  const target =
    (parent && parent.type === 'folder')
      ? parent
      : FileManager.getTree();

  let base = "untitled";
  let name = base + ".txt";
  let i = 1;

  while (target.children.some(c => c.name === name)) {
    name = `${base}-${i}.txt`;
    i++;
  }

  const result =
    await window.vecozip.createEmptyFile(
      target.path,
      name
    );
console.log("Target Path:", target.path);
console.log("File Name:", name);
console.log("Result:", result);
  if (!result.success) {
    showToast(
      "Unable to create file",
      "fa-solid fa-circle-exclamation"
    );
    return;
  }

  const file = FileManager.addFile(name, target.id);
  // ensure new file's folder is expanded so it's visible
  if(target.type === 'folder') target.expanded = true;

  if (!file) return;

  file.path = result.fullPath;
  FileManager.markSaved(file.id);

  renderFileTree();

  openFile(file.id);

  startRename(file.id);

}

  async function createNewFolder(parentId){

    if(!FileManager.isRealProject()){
      showToast('Import a project first', 'fa-solid fa-folder-open');
      return;
    }

    const resolvedParentId = resolveCreateParentId(parentId);

    let base = 'New Folder';
    let name = base;
    let i = 1;
    const parent = resolvedParentId ? FileManager.findNode(resolvedParentId) : FileManager.getTree();
    const target = (parent && parent.type === 'folder') ? parent : FileManager.getTree();
    while(target.children.some(c => c.name === name)){
      name = `${base} ${i}`;
      i++;
    }

    const result = await window.vecozip.createFolder(target.path, name);

    if(!result.success){
      showToast('Unable to create folder', 'fa-solid fa-circle-exclamation');
      return;
    }

    const folder = FileManager.addFolder(name, target.id);
    if(folder){
      folder.path = result.fullPath;
      if(target.type === 'folder') target.expanded = true;
      renderFileTree();
      startRename(folder.id);
    }
  }

  /* ---------- DELETE ---------- */
  async function deleteFile(nodeId){
    const node = FileManager.findNode(nodeId);
    if(!node) return;
    const isFile = node.type === 'file';

    if(node.path && FileManager.isRealProject()){
      const ok = await window.vecozip.deleteFile(node.path);
      if(!ok){
        showToast(`Unable to delete ${node.name}`, 'fa-solid fa-circle-exclamation');
        return;
      }
    }

    FileManager.deleteNode(nodeId);
    if(isFile){
      TabManager.removeIfOpen(nodeId);
      renderTabs();
      const activeId = TabManager.getActiveId();
      if(activeId){
        const activeNode = FileManager.findNode(activeId);
        if(activeNode) EditorManager.render(activeNode, handleEditorChange);
      } else {
        EditorManager.showWelcome();
      }
    }
    if(selectedNodeId === nodeId) selectedNodeId = null;
    renderFileTree();
    renderOpenEditors();
    showToast(`Deleted ${node.name}`, 'fa-solid fa-trash');
  }

  /* ---------- CONTEXT MENU ---------- */
  function showContextMenu(x, y, node){
    const isFile = node.type === 'file';
    const isRoot = node.id === 'root';
    let html = '';
    if(!isRoot){
      html += `<div class="ctx-item" data-action="rename">Rename<span class="ctx-shortcut">F2</span></div>`;
      html += `<div class="ctx-item" data-action="delete">Delete<span class="ctx-shortcut">Del</span></div>`;
      html += `<div class="ctx-sep"></div>`;
    }
    if(!isFile){
      html += `<div class="ctx-item" data-action="newFileIn">New File...</div>`;
      html += `<div class="ctx-item" data-action="newFolderIn">New Folder...</div>`;
    }
    html += `<div class="ctx-item" data-action="copyPath">Copy Path</div>`;

    ctxMenuEl.innerHTML = html;
    ctxMenuEl.style.left = x + 'px';
    ctxMenuEl.style.top = y + 'px';
    ctxMenuEl.classList.add('visible');

    // adjust if off-screen
    requestAnimationFrame(() => {
      const rect = ctxMenuEl.getBoundingClientRect();
      if(rect.right > window.innerWidth) ctxMenuEl.style.left = (window.innerWidth - rect.width - 8) + 'px';
      if(rect.bottom > window.innerHeight) ctxMenuEl.style.top = (window.innerHeight - rect.height - 8) + 'px';
    });

    ctxMenuEl.querySelectorAll('.ctx-item').forEach(item => {
      item.onclick = (e) => {
        e.stopPropagation();
        const action = item.dataset.action;
        hideContextMenu();
        if(action === 'rename') startRename(node.id);
        else if(action === 'delete') deleteFile(node.id);
        else if(action === 'newFileIn') createNewFile(node.id);
        else if(action === 'newFolderIn') createNewFolder(node.id);
        else if(action === 'copyPath') showToast('Path copied to clipboard', 'fa-solid fa-copy');
      };
    });
  }

  function hideContextMenu(){
    ctxMenuEl.classList.remove('visible');
  }

  /* ---------- OPEN EDITORS LIST ---------- */
  function renderOpenEditors(){
    openEditorsListEl.innerHTML = '';
    const tabs = TabManager.getTabs();
    const activeId = TabManager.getActiveId();

    if(tabs.length === 0){
      return;
    }

    tabs.forEach(id => {
      const node = FileManager.findNode(id);
      if(!node) return;
      const row = document.createElement('div');
      row.className = 'open-editor-item' + (id === activeId ? ' active' : '');
      const iconInfo = FileManager.iconClassFor(node.name, false);
      row.innerHTML = `
        <i class="${iconInfo.cls} file-icon ${iconInfo.color}"></i>
        <span class="fname">${node.name}</span>
        <span class="file-dot"></span>
        <span class="close-x"><i class="fa-solid fa-xmark"></i></span>
      `;
      row.addEventListener('click', (e) => {
        if(e.target.closest('.close-x')){
          closeFile(id);
          return;
        }
        openFile(id);
      });
      openEditorsListEl.appendChild(row);
    });
  }

  /* ---------- TABS ---------- */
  function renderTabs(){
    tabbarEl.innerHTML = '';
    const tabs = TabManager.getTabs();
    const activeId = TabManager.getActiveId();

    tabs.forEach(id => {
      const node = FileManager.findNode(id);
      if(!node) return;
      const tab = document.createElement('div');
      tab.className = 'tab' + (id === activeId ? ' active' : '');
      tab.dataset.id = id;
      const iconInfo = FileManager.iconClassFor(node.name, false);
      tab.innerHTML = `
        <i class="${iconInfo.cls} file-icon ${iconInfo.color}"></i>
        <span class="tname">${node.name}</span>
        <span class="tab-dot"></span>
        <span class="tab-close"><i class="fa-solid fa-xmark"></i></span>
      `;
      tab.addEventListener('click', (e) => {
        if(e.target.closest('.tab-close')){
          closeFile(id);
          return;
        }
        openFile(id);
      });
      tabbarEl.appendChild(tab);
    });
  }

  /* ---------- OPEN / CLOSE FILE ---------- */
  function handleEditorChange(fileId, content){
    FileManager.updateContent(fileId, content);
  }

  async function openFile(fileId){

  const node = FileManager.findNode(fileId);

  if(!node || node.type !== 'file') return;

  try{

    if(node.path){
      const content =
        await window.vecozip.readFile(node.path);

      node.content = content;
      FileManager.markSaved(fileId);
    }

  }catch(err){
    console.error(err);
  }

  TabManager.openTab(fileId);

  selectedNodeId = fileId;

  renderTabs();
  renderOpenEditors();
  renderFileTree();

  EditorManager.render(node, handleEditorChange);
}

  function closeFile(fileId){
    TabManager.closeTab(fileId);
    renderTabs();
    renderOpenEditors();
    const activeId = TabManager.getActiveId();
    if(activeId){
      const node = FileManager.findNode(activeId);
      if(node) EditorManager.render(node, handleEditorChange);
    } else {
      EditorManager.showWelcome();
    }
  }

  /* ---------- SAVE ---------- */
  async function saveFileToDisk(node, { silent } = {}){
    if(!node || !node.path) return false;
    const ok = await window.vecozip.saveFile(node.path, node.content);
    if(ok){
      FileManager.markSaved(node.id);
      if(!silent){
        showToast(`Saved ${node.name}`, 'fa-solid fa-floppy-disk');
      }
    }
    return ok;
  }

  /* ---------- AUTO-SAVE (every 2s, only dirty open files) ---------- */
  async function autoSaveTick(){
    if(!FileManager.isRealProject()) return;
    const tabs = TabManager.getTabs();
    for(const id of tabs){
      const node = FileManager.findNode(id);
      if(node && node.path && FileManager.isDirty(id)){
        await saveFileToDisk(node, { silent: true });
      }
    }
  }

  /* ---------- AUTO-REFRESH SIDEBAR TREE (every 2s) ---------- */
  async function autoRefreshTick(){
    if(!FileManager.isRealProject()) return;
    // Don't yank focus away from an in-progress rename or open context menu.
    if(renamingNodeId) return;
    if(ctxMenuEl.classList.contains('visible')) return;

    const tree = FileManager.getTree();
    const diskItems = await window.vecozip.readFolder(tree.path);

    FileManager.mergeFromDisk(diskItems, (path) => {
      // Keep orphaned-but-open files around if they still have unsaved
      // edits, so a delete-from-outside doesn't eat someone's work.
      const tabs = TabManager.getTabs();
      return tabs.some(id => {
        const n = FileManager.findNode(id);
        return n && n.path === path && FileManager.isDirty(id);
      });
    });

    renderFileTree();
    renderOpenEditors();
    renderTabs();
  }

  let pollIntervalId = null;

  function startPolling(){
    if(pollIntervalId) return; // already running
    pollIntervalId = setInterval(async () => {
      await autoSaveTick();
      await autoRefreshTick();
    }, 2000);
  }

  function stopPolling(){
    if(pollIntervalId){
      clearInterval(pollIntervalId);
      pollIntervalId = null;
    }
  }

  function refreshExplorer(){
    renderFileTree();
    renderOpenEditors();
    showToast('Explorer refreshed', 'fa-solid fa-arrows-rotate');
  }

  /* ---------- IMPORT PROJECT ---------- */
  async function importProject(){
    const folder = await window.vecozip.selectFolder();

    if (!folder) return;

    const files = await window.vecozip.readFolder(folder);

    FileManager.loadExternalFiles(
      files,
      folder,
      folder.split(/[\\/]/).pop()
    );

    refreshExplorer();

    const projectNameEl = document.getElementById('projectName');
    if(projectNameEl) projectNameEl.textContent = folder.split(/[\\/]/).pop();

    showToast(`Loaded ${files.length} items`, 'fa-solid fa-folder-open');

    startPolling();

    // Lets other modules (notably the AI codebase indexer) react to a
    // fresh import without explorer-manager needing to know anything
    // about them directly.
    window.dispatchEvent(new CustomEvent('project-imported', { detail: { folder } }));
  }

  /* ---------- GLOBAL EVENTS ---------- */
  function bindGlobalEvents(){
    document.addEventListener('click', () => hideContextMenu());
    document.getElementById('newFileBtn').addEventListener('click', (e) => { e.stopPropagation(); createNewFile(); });
    document.getElementById('newFolderBtn').addEventListener('click', (e) => { e.stopPropagation(); createNewFolder(); });
    document.getElementById('refreshBtn').addEventListener('click', (e) => { e.stopPropagation(); refreshExplorer(); });
    document.addEventListener('keydown', async (e) => {

  if ((e.ctrlKey || e.metaKey) && e.key === 's') {

    e.preventDefault();

    const activeId = TabManager.getActiveId();

    if (!activeId) return;

    const node = FileManager.findNode(activeId);

    await saveFileToDisk(node);
  }

});
    document.getElementById('moreBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      ctxMenuEl.innerHTML = `
        <div class="ctx-item" data-action="collapseAll">Collapse Folders in Explorer</div>
        <div class="ctx-item" data-action="closeAllTabs">Close All Editors</div>
      `;
      ctxMenuEl.style.left = (rect.left - 100) + 'px';
      ctxMenuEl.style.top = (rect.bottom + 2) + 'px';
      ctxMenuEl.classList.add('visible');
      ctxMenuEl.querySelectorAll('.ctx-item').forEach(item => {
        item.onclick = (ev) => {
          ev.stopPropagation();
          if(item.dataset.action === 'closeAllTabs'){
            TabManager.closeAll();
            renderTabs();
            renderOpenEditors();
            EditorManager.showWelcome();
          } else if(item.dataset.action === 'collapseAll'){
            collapseAllFolders(FileManager.getTree());
            renderFileTree();
          }
          hideContextMenu();
        };
      });
    });

    // Section collapse toggles
    document.querySelectorAll('.section-header[data-section]').forEach(header => {
      header.addEventListener('click', () => {
        header.classList.toggle('collapsed');
        const body = header.nextElementSibling;
        body.classList.toggle('collapsed');
      });
    });

    // Welcome screen links
    document.querySelectorAll('.welcome-link').forEach(link => {
      link.addEventListener('click', () => {
        const action = link.dataset.action;
        if(action === 'newFile') createNewFile(null);
        else if(action === 'openIndex') openFile(FileManager.findByName('index.html').id);
        else showToast('Feature coming soon in VecoZip', 'fa-solid fa-circle-info');
      });
    });

    // keyboard: F2 rename, Delete remove
    document.addEventListener('keydown', (e) => {
      if(renamingNodeId) return;
      if(!selectedNodeId) return;
      const activeEl = document.activeElement;
      const isTyping = activeEl && (
        activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.isContentEditable
      );
      if(isTyping) return;
      if(e.key === 'F2'){ e.preventDefault(); startRename(selectedNodeId); }
      if(e.key === 'Delete'){ e.preventDefault(); deleteFile(selectedNodeId); }
    });
  }

  function collapseAllFolders(node){
    if(node.type === 'folder' && node.id !== 'root'){
      node.expanded = false;
    }
    if(node.children) node.children.forEach(collapseAllFolders);
  }

  function closeAllTabs(){
    TabManager.closeAll();
    renderTabs();
    renderOpenEditors();
    EditorManager.showWelcome();
  }

  function showWelcome(){
    TabManager.closeAll();
    renderTabs();
    renderOpenEditors();
    EditorManager.showWelcome();
  }

  return { init, openFile, closeFile, refreshExplorer, showContextMenu, hideContextMenu, createNewFile, createNewFolder, closeAllTabs, showWelcome, importProject, startPolling, stopPolling, setIndexedPaths, markPathIndexed };
})();