/* electron/ipc/ai-terminal.js
   A SEPARATE, silent command runner for the AI — deliberately not the
   same interactive PTY session that powers the visible terminal panel
   (terminal-runtime.js). The AI's use case is "run one command, get
   clean stdout/stderr/exit code back", which child_process.exec gives
   us directly. A PTY session has no such clean "done" signal and would
   be unreliable for an agent loop to parse.

   This intentionally does NOT support long-running/interactive
   processes (dev servers, watchers, anything waiting on stdin) — those
   will simply hit the timeout below and get killed. That's by design:
   the AI shouldn't be the one starting a server it can't see the live
   output of. The user's own terminal panel is still there for that.
*/

const { ipcMain } = require('electron');
const { exec } = require('child_process');
const path = require('path');

const COMMAND_TIMEOUT_MS = 25000;
const MAX_OUTPUT_CHARS = 8000; // keep tool results small enough for a 7B model's context

function truncateOutput(text){
  if(!text) return '';
  if(text.length <= MAX_OUTPUT_CHARS) return text;
  const head = text.slice(0, 2000);
  const tail = text.slice(-5000);
  return `${head}\n\n... [output truncated, ${text.length - 7000} characters omitted] ...\n\n${tail}`;
}

function registerAiTerminalIpc(){

  ipcMain.handle('ai-run-command', async (_event, { command, cwd }) => {

    return new Promise((resolve) => {
      const child = exec(command, {
        cwd: cwd || process.cwd(),
        timeout: COMMAND_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 1024 * 1024 * 10 // 10MB raw cap before our own truncation kicks in
      }, (error, stdout, stderr) => {

        if(error && error.killed){
          resolve({
            success: false,
            timedOut: true,
            error: `Command timed out after ${COMMAND_TIMEOUT_MS / 1000}s. It may be an interactive or long-running process (like a dev server) — those can't be run by the AI. Ask the user to run it manually in the terminal panel.`,
            stdout: truncateOutput(stdout),
            stderr: truncateOutput(stderr)
          });
          return;
        }

        resolve({
          success: !error,
          exitCode: error?.code ?? 0,
          stdout: truncateOutput(stdout),
          stderr: truncateOutput(stderr),
          error: error ? error.message : undefined
        });
      });

      // Just in case the process tries to read stdin and blocks —
      // close it immediately so it fails fast instead of hanging.
      child.stdin?.end();
    });
  });
}

module.exports = { registerAiTerminalIpc };