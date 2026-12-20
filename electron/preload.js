const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vecozip', {
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),

  isMaximized: () => ipcRenderer.invoke('window-is-maximized'),

  onMaximizedChanged: (callback) => {
    ipcRenderer.on(
      'window-maximized-changed',
      (_event, value) => callback(value)
    );
  },

  platform: process.platform,

  selectFolder: () =>
    ipcRenderer.invoke('select-folder'),

  readFolder: (folderPath) =>
    ipcRenderer.invoke('read-folder', folderPath),

  readFile: (filePath) =>
    ipcRenderer.invoke('read-file', filePath),

  saveFile: (filePath, content) =>
    ipcRenderer.invoke('save-file', filePath, content),
  
  createFile: (path) =>
  ipcRenderer.invoke('create-file', path),

deleteFile: (path) =>
  ipcRenderer.invoke('delete-file', path),

renameFile: (oldPath,newPath) =>
  ipcRenderer.invoke(
    'rename-file',
    oldPath,
    newPath
    ),

  renameTo: (oldPath, newName) =>
  ipcRenderer.invoke(
    'rename-to',
    oldPath,
    newName
  ),
  createEmptyFile: (folderPath, fileName) =>
  ipcRenderer.invoke(
    'create-empty-file',
    folderPath,
    fileName
  ),

  createFolder: (folderPath, folderName) =>
  ipcRenderer.invoke(
    'create-folder',
    folderPath,
    folderName
  ),

  ai: {
    runCommand: (command, cwd) =>
      ipcRenderer.invoke('ai-run-command', { command, cwd }),

    webSearch: (query) =>
      ipcRenderer.invoke('ai-web-search', { query }),

    loadIndex: (projectRoot) =>
      ipcRenderer.invoke('ai-index-load', { projectRoot }),

    saveIndex: (projectRoot, summaries, status, totalFiles) =>
      ipcRenderer.invoke('ai-index-save', { projectRoot, summaries, status, totalFiles }),

    clearIndex: (projectRoot) =>
      ipcRenderer.invoke('ai-index-clear', { projectRoot }),

    send: (requestId, messages, model, tools) =>
      ipcRenderer.invoke('ai-chat-send', { requestId, messages, model, tools }),

    stop: (requestId) =>
      ipcRenderer.invoke('ai-chat-stop', { requestId }),

    listModels: () =>
      ipcRenderer.invoke('ai-list-models'),

    onChunk: (callback) => {
      ipcRenderer.on('ai-chat-chunk', (_event, payload) => callback(payload));
    },

    onToolCalls: (callback) => {
      ipcRenderer.on('ai-chat-tool-calls', (_event, payload) => callback(payload));
    },

    onDone: (callback) => {
      ipcRenderer.on('ai-chat-done', (_event, payload) => callback(payload));
    },

    onError: (callback) => {
      ipcRenderer.on('ai-chat-error', (_event, payload) => callback(payload));
    }
  },

  terminal: {
    create: (id, cwd, cols, rows) =>
      ipcRenderer.invoke('terminal-create', { id, cwd, cols, rows }),

    write: (id, data) =>
      ipcRenderer.send('terminal-write', { id, data }),

    resize: (id, cols, rows) =>
      ipcRenderer.send('terminal-resize', { id, cols, rows }),

    kill: (id) =>
      ipcRenderer.invoke('terminal-kill', { id }),

    killAll: () =>
      ipcRenderer.invoke('terminal-kill-all'),

    onData: (callback) => {
      ipcRenderer.on('terminal-data', (_event, payload) => callback(payload));
    },

    onExit: (callback) => {
      ipcRenderer.on('terminal-exit', (_event, payload) => callback(payload));
    }
  },
});