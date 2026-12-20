/* electron/ipc/terminal.js
   Owns the lifecycle of real interactive shell sessions (PTYs) for the
   VecoZip terminal panel. Each renderer-side terminal tab corresponds to
   one PTY process here, tracked by a string id the renderer generates.

   Requires @homebridge/node-pty-prebuilt-multiarch on the host machine:
     npm install @homebridge/node-pty-prebuilt-multiarch

   This is a drop-in fork of node-pty that ships prebuilt native binaries
   for common Electron versions, so it normally does NOT need a local
   C++ build toolchain (node-gyp / Visual Studio Build Tools) — it only
   falls back to building from source if no prebuilt binary matches your
   exact Electron version + OS + architecture. If you hit a native-module
   load error, the fix is almost always to align this dependency's version
   with your installed Electron version, or run:
     npx electron-rebuild -f -w @homebridge/node-pty-prebuilt-multiarch
*/

const os = require('os');
const path = require('path');
const { ipcMain } = require('electron');

let pty;
try {
  pty = require('@homebridge/node-pty-prebuilt-multiarch');
} catch (err) {
  console.error('[terminal] Failed to load node-pty. Run: npm install @homebridge/node-pty-prebuilt-multiarch');
  console.error(err);
}

// id -> pty process instance
const sessions = new Map();

function defaultShell() {
  if (os.platform() === 'win32') {
    // Prefer PowerShell, matching the screenshot's PS prompt.
    return process.env.COMSPEC && false
      ? process.env.COMSPEC
      : 'powershell.exe';
  }
  return process.env.SHELL || 'bash';
}

function registerTerminalIpc(mainWindow) {
  if (!pty) {
    // Still register handlers so the renderer gets a clean error instead
    // of "no handler registered" — easier to diagnose from the UI.
    ipcMain.handle('terminal-create', async () => ({
      success: false,
      error: 'node-pty is not installed. Run: npm install @homebridge/node-pty-prebuilt-multiarch'
    }));
    return;
  }

  ipcMain.handle('terminal-create', async (_e, { id, cwd, cols, rows }) => {
    try {
      if (sessions.has(id)) {
        return { success: true, alreadyExists: true };
      }

      const shell = defaultShell();
      const ptyProcess = pty.spawn(shell, [], {
        name: 'xterm-color',
        cols: cols || 80,
        rows: rows || 24,
        cwd: cwd && cwd.length ? cwd : os.homedir(),
        env: process.env
      });

      ptyProcess.onData((data) => {
        mainWindow?.webContents.send('terminal-data', { id, data });
      });

      ptyProcess.onExit(({ exitCode, signal }) => {
        mainWindow?.webContents.send('terminal-exit', { id, exitCode, signal });
        sessions.delete(id);
      });

      sessions.set(id, ptyProcess);

      return { success: true, shell };
    } catch (err) {
      console.error('[terminal] create failed:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.on('terminal-write', (_e, { id, data }) => {
    const proc = sessions.get(id);
    if (proc) {
      try { proc.write(data); } catch (err) { console.error('[terminal] write failed:', err); }
    }
  });

  ipcMain.on('terminal-resize', (_e, { id, cols, rows }) => {
    const proc = sessions.get(id);
    if (proc && cols > 0 && rows > 0) {
      try { proc.resize(cols, rows); } catch (err) { console.error('[terminal] resize failed:', err); }
    }
  });

  ipcMain.handle('terminal-kill', async (_e, { id }) => {
    const proc = sessions.get(id);
    if (proc) {
      try { proc.kill(); } catch (err) { /* already dead, ignore */ }
      sessions.delete(id);
    }
    return true;
  });

  // Safety net: kill all sessions if the window/app is closing, so we
  // don't leave orphaned shell processes running on the user's machine.
  ipcMain.handle('terminal-kill-all', async () => {
    sessions.forEach((proc) => {
      try { proc.kill(); } catch (err) { /* ignore */ }
    });
    sessions.clear();
    return true;
  });
}

function killAllSessions() {
  sessions.forEach((proc) => {
    try { proc.kill(); } catch (err) { /* ignore */ }
  });
  sessions.clear();
}

module.exports = { registerTerminalIpc, killAllSessions };