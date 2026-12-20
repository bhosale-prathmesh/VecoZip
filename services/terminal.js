/* js/services/terminal.js
   Thin renderer-side wrapper around the terminal IPC bridge
   (window.vecozip.terminal, exposed by electron/preload.js).
   No DOM here — this is pure data/IPC plumbing. UI rendering lives in
   js/ui/terminal-panel.js, and user-facing actions live in
   js/commands/terminal.js.
*/

export const TerminalService = (() => {
  let nextSessionId = 1;
  const dataListeners = new Map(); // id -> Set<fn>
  const exitListeners = new Map(); // id -> Set<fn>
  let wired = false;

  function wireGlobalListeners(){
    if(wired) return;
    wired = true;

    window.vecozip.terminal.onData(({ id, data }) => {
      const listeners = dataListeners.get(id);
      if(listeners) listeners.forEach(fn => fn(data));
    });

    window.vecozip.terminal.onExit(({ id, exitCode, signal }) => {
      const listeners = exitListeners.get(id);
      if(listeners) listeners.forEach(fn => fn({ exitCode, signal }));
      dataListeners.delete(id);
      exitListeners.delete(id);
    });
  }

  function generateId(){
    return 'term' + (nextSessionId++);
  }

  async function createSession(cwd, cols, rows){
    wireGlobalListeners();
    const id = generateId();
    const result = await window.vecozip.terminal.create(id, cwd, cols, rows);
    if(!result || !result.success){
      return { id: null, error: result ? result.error : 'Unknown error creating terminal' };
    }
    dataListeners.set(id, new Set());
    exitListeners.set(id, new Set());
    return {
      id,
      shell: result.shell,
      label: result.label,
      mode: result.mode,
      warning: result.warning
    };
  }

  function write(id, data){
    window.vecozip.terminal.write(id, data);
  }

  function resize(id, cols, rows){
    window.vecozip.terminal.resize(id, cols, rows);
  }

  async function kill(id){
    dataListeners.delete(id);
    exitListeners.delete(id);
    return window.vecozip.terminal.kill(id);
  }

  async function killAll(){
    dataListeners.clear();
    exitListeners.clear();
    return window.vecozip.terminal.killAll();
  }

  function onData(id, fn){
    if(!dataListeners.has(id)) dataListeners.set(id, new Set());
    dataListeners.get(id).add(fn);
    return () => dataListeners.get(id)?.delete(fn);
  }

  function onExit(id, fn){
    if(!exitListeners.has(id)) exitListeners.set(id, new Set());
    exitListeners.get(id).add(fn);
    return () => exitListeners.get(id)?.delete(fn);
  }

  return { createSession, write, resize, kill, killAll, onData, onExit };
})();
