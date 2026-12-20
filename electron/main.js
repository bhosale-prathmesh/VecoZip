const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { registerTerminalIpc, killAllSessions } = require('./ipc/terminal-runtime');
const { registerAiIpc } = require('./ipc/ai');
const { registerAiTerminalIpc } = require('./ipc/ai-terminal');
const { registerAiSearchIpc } = require('./ipc/ai-search');
const { registerAiIndexStorageIpc } = require('./ipc/ai-index-storage');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 860,
    minHeight: 540,
    frame: false,
    show: false,
    backgroundColor: '#0d0f14',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('window-maximized-changed', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('window-maximized-changed', false);
  });

  registerTerminalIpc(mainWindow);
  registerAiIpc(mainWindow);
  registerAiTerminalIpc();
  registerAiSearchIpc();
  registerAiIndexStorageIpc();
}

/* Window Controls */

ipcMain.on('window-minimize', () => mainWindow?.minimize());

ipcMain.on('window-maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});

ipcMain.on('window-close', () => mainWindow?.close());

ipcMain.handle(
  'window-is-maximized',
  () => mainWindow?.isMaximized() ?? false
);

/* Folder Picker */

ipcMain.handle('select-folder', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory']
  });

  if (result.canceled) return null;

  return result.filePaths[0];
});

/* Read Folder */

ipcMain.handle('read-folder', async (_event, folderPath) => {

  function scanFolder(currentPath){

    const items = fs.readdirSync(currentPath);

    return items.map(name => {

      const fullPath = path.join(currentPath, name);

      const isFolder =
        fs.statSync(fullPath).isDirectory();

      return {
        name,
        fullPath,
        type: isFolder ? 'folder' : 'file',
        children: isFolder
          ? scanFolder(fullPath)
          : []
      };

    });

  }

  try{
    return scanFolder(folderPath);
  }
  catch(err){
    console.error(err);
    return [];
  }

});
/* Read File */

ipcMain.handle('read-file', async (_event, filePath) => {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    console.error(err);
    return '';
  }
});

/* App Lifecycle */

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  killAllSessions();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on('before-quit', () => {
  killAllSessions();
});

ipcMain.handle('save-file', async (_event, filePath, content) => {
  try {
    fs.writeFileSync(filePath, content, 'utf8');
    return true;
  } catch (err) {
    console.error(err);
    return false;
  }
});

ipcMain.handle('create-file', async (_e, filePath) => {
  try{
    fs.writeFileSync(filePath, '');
    return true;
  }catch(err){
    console.error(err);
    return false;
  }
});

ipcMain.handle('delete-file', async (_e, filePath) => {
  try{
    const stat = fs.statSync(filePath);
    if(stat.isDirectory()){
      fs.rmSync(filePath, { recursive: true, force: true });
    } else {
      fs.unlinkSync(filePath);
    }
    return true;
  }catch(err){
    console.error(err);
    return false;
  }
});

ipcMain.handle(
  'rename-file',
  async (_e, oldPath, newPath) => {

    try{
      fs.renameSync(oldPath, newPath);
      return true;
    }catch(err){
      console.error(err);
      return false;
    }

  }
);

/* Rename by new name only — computes sibling path automatically,
   so the renderer never needs to know about path separators. */
ipcMain.handle('rename-to', async (_e, oldPath, newName) => {
  try{
    const newPath = path.join(path.dirname(oldPath), newName);
    fs.renameSync(oldPath, newPath);
    return { success: true, newPath };
  }catch(err){
    console.error(err);
    return { success: false, error: err.message };
  }
});
ipcMain.handle('create-empty-file', async (_e, folderPath, fileName) => {
  try {

    const fullPath = path.join(folderPath, fileName);

    if (!fs.existsSync(fullPath)) {
      fs.writeFileSync(fullPath, '', 'utf8');
    }

    return {
      success: true,
      fullPath
    };

  } catch (err) {

    console.error(err);

    return {
      success: false,
      error: err.message
    };

  }
});

/* Create Folder (real disk write) */

ipcMain.handle('create-folder', async (_e, folderPath, folderName) => {
  try {

    const fullPath = path.join(folderPath, folderName);

    if (!fs.existsSync(fullPath)) {
      fs.mkdirSync(fullPath, { recursive: true });
    }

    return {
      success: true,
      fullPath
    };

  } catch (err) {

    console.error(err);

    return {
      success: false,
      error: err.message
    };

  }
});