/* electron/ipc/terminal-runtime.js
   Owns the lifecycle of terminal sessions for the VecoZip terminal panel.
   It prefers a real PTY via node-pty, but falls back to a compatibility
   shell over stdio when Windows blocks PTY startup.
*/

const os = require('os');
const { spawn } = require('child_process');
const { ipcMain } = require('electron');

let pty;
try {
  pty = require('@homebridge/node-pty-prebuilt-multiarch');
} catch (err) {
  console.error('[terminal] Failed to load node-pty. Falling back to compatibility mode when needed.');
  console.error(err);
}

// id -> { write(), resize(), kill() }
const sessions = new Map();

function defaultShell() {
  if (os.platform() === 'win32') {
    return 'powershell.exe';
  }
  return process.env.SHELL || 'bash';
}

function shellLabel(shell, mode) {
  const normalized = String(shell || '').toLowerCase();
  const base = normalized.includes('cmd')
    ? 'cmd'
    : normalized.includes('pwsh')
      ? 'pwsh'
      : normalized.includes('powershell')
        ? 'powershell'
        : 'shell';

  return mode === 'stream' ? `${base} (compat)` : base;
}

function emitTerminalData(mainWindow, id, data) {
  mainWindow?.webContents.send('terminal-data', { id, data });
}

function emitTerminalExit(mainWindow, id, exitCode, signal) {
  mainWindow?.webContents.send('terminal-exit', { id, exitCode, signal });
}

function normalizeShellError(error) {
  if (!error) {
    return 'Unknown terminal error';
  }

  if (error.code === 'EPERM') {
    return 'Windows blocked terminal pipe access for this shell session.';
  }

  return error.message || String(error);
}

function createPtySession(mainWindow, { id, cwd, cols, rows }) {
  const shell = defaultShell();
  const options = {
    name: 'xterm-color',
    cols: cols || 80,
    rows: rows || 24,
    cwd: cwd && cwd.length ? cwd : os.homedir(),
    env: process.env
  };
  const attempts = os.platform() === 'win32'
    ? [
        { useConpty: true, backend: 'conpty' },
        { useConpty: false, backend: 'winpty' }
      ]
    : [
        { backend: 'pty' }
      ];
  const failures = [];

  for (const attempt of attempts) {
    try {
      const ptyProcess = pty.spawn(shell, [], {
        ...options,
        ...(attempt.useConpty === undefined ? {} : { useConpty: attempt.useConpty })
      });

      ptyProcess.onData((data) => {
        emitTerminalData(mainWindow, id, data);
      });

      ptyProcess.onExit(({ exitCode, signal }) => {
        emitTerminalExit(mainWindow, id, exitCode, signal);
        sessions.delete(id);
      });

      return {
        session: {
          write(data) {
            ptyProcess.write(data);
          },
          resize(nextCols, nextRows) {
            if (nextCols > 0 && nextRows > 0) {
              ptyProcess.resize(nextCols, nextRows);
            }
          },
          kill() {
            ptyProcess.kill();
          }
        },
        result: {
          success: true,
          shell,
          label: shellLabel(shell, 'pty'),
          mode: 'pty',
          backend: attempt.backend
        }
      };
    } catch (error) {
      failures.push(`${attempt.backend}: ${normalizeShellError(error)}`);
    }
  }

  throw new Error(failures.join(' | '));
}

async function createStreamSession(mainWindow, { id, cwd }) {
  const shell = defaultShell();
  const resolvedCwd = cwd && cwd.length ? cwd : os.homedir();
  const primaryConfig = os.platform() === 'win32'
    ? { file: shell, args: ['-NoLogo', '-NoExit', '-Command', '-'] }
    : { file: shell, args: ['-i'] };
  const fallbackConfig = os.platform() === 'win32'
    ? { file: process.env.COMSPEC || 'cmd.exe', args: ['/Q', '/K'] }
    : primaryConfig;

  const launch = async ({ file, args }) => {
    const child = spawn(file, args, {
      cwd: resolvedCwd,
      env: process.env,
      stdio: 'pipe',
      windowsHide: true
    });

    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdin?.setDefaultEncoding('utf8');

    child.stdout?.on('data', (data) => {
      emitTerminalData(mainWindow, id, data);
    });

    child.stderr?.on('data', (data) => {
      emitTerminalData(mainWindow, id, data);
    });

    child.on('exit', (exitCode, signal) => {
      emitTerminalExit(mainWindow, id, exitCode, signal);
      sessions.delete(id);
    });

    return {
      session: {
        write(data) {
          child.stdin?.write(data);
        },
        resize() {
          // Plain stdio shells do not support terminal resizing.
        },
        kill() {
          if (!child.killed) {
            child.kill();
          }
        }
      },
      result: {
        success: true,
        shell: file,
        label: shellLabel(file, 'stream'),
        mode: 'stream',
        warning: 'VecoZip is using compatibility terminal mode. Some interactive keys, colors, and resize behavior may be limited.\r\n\r\n'
      }
    };
  };

  try {
    return await launch(primaryConfig);
  } catch (primaryError) {
    const sameFallback = fallbackConfig.file === primaryConfig.file
      && fallbackConfig.args.join('\0') === primaryConfig.args.join('\0');

    if (sameFallback) {
      throw primaryError;
    }

    try {
      return await launch(fallbackConfig);
    } catch (fallbackError) {
      throw new Error(
        `Compatibility shell failed: ${normalizeShellError(primaryError)} | ${normalizeShellError(fallbackError)}`
      );
    }
  }
}

function registerTerminalIpc(mainWindow) {
  ipcMain.handle('terminal-create', async (_e, payload) => {
    const { id } = payload;

    if (sessions.has(id)) {
      return { success: true, alreadyExists: true };
    }

    if (pty) {
      try {
        const { session, result } = createPtySession(mainWindow, payload);
        sessions.set(id, session);
        return result;
      } catch (ptyError) {
        console.error('[terminal] PTY create failed:', ptyError);

        try {
          const { session, result } = await createStreamSession(mainWindow, payload);
          sessions.set(id, session);
          return {
            ...result,
            warning: `${result.warning}[VecoZip] Native PTY startup failed, so the editor switched to compatibility mode.\r\n\r\n`
          };
        } catch (streamError) {
          console.error('[terminal] compatibility create failed:', streamError);
          return {
            success: false,
            error: `Could not start the terminal. PTY error: ${normalizeShellError(ptyError)}. Compatibility error: ${normalizeShellError(streamError)}.`
          };
        }
      }
    }

    try {
      const { session, result } = await createStreamSession(mainWindow, payload);
      sessions.set(id, session);
      return result;
    } catch (error) {
      return {
        success: false,
        error: `Terminal dependencies are unavailable, and compatibility mode also failed. ${normalizeShellError(error)}`
      };
    }
  });

  ipcMain.on('terminal-write', (_e, { id, data }) => {
    const session = sessions.get(id);
    if (session) {
      try { session.write(data); } catch (err) { console.error('[terminal] write failed:', err); }
    }
  });

  ipcMain.on('terminal-resize', (_e, { id, cols, rows }) => {
    const session = sessions.get(id);
    if (session) {
      try { session.resize(cols, rows); } catch (err) { console.error('[terminal] resize failed:', err); }
    }
  });

  ipcMain.handle('terminal-kill', async (_e, { id }) => {
    const session = sessions.get(id);
    if (session) {
      try { session.kill(); } catch (err) { /* already dead, ignore */ }
      sessions.delete(id);
    }
    return true;
  });

  ipcMain.handle('terminal-kill-all', async () => {
    sessions.forEach((session) => {
      try { session.kill(); } catch (err) { /* ignore */ }
    });
    sessions.clear();
    return true;
  });
}

function killAllSessions() {
  sessions.forEach((session) => {
    try { session.kill(); } catch (err) { /* ignore */ }
  });
  sessions.clear();
}

module.exports = { registerTerminalIpc, killAllSessions };
