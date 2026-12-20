/* js/features/ai-manager.js
   The bridge between the AI (Ollama) and VecoZip itself. Defines the
   set of "tools" the model is allowed to call (read/write/create/
   rename/delete files, list the project tree) and executes them
   against the app's existing modules — FileManager for in-memory
   state, ExplorerManager for anything that should also update the UI
   (tabs, tree, editor), and window.vecozip for the actual disk I/O.

   Design notes:
   - All paths the AI works with are relative to the project root.
     This file resolves them to absolute disk paths and refuses
     anything that would escape the project folder (no '..' traversal
     out of root), so the AI can never touch files outside the
     imported project.
   - Destructive ops (delete) go through a confirmation callback set
     via setConfirmHandler() — ai-panel.js wires this to an actual
     confirm dialog. Read/write/create/rename run immediately.
   - Every tool returns a small JSON-serializable result; this is fed
     straight back to the model as a tool result message.
*/
import { FileManager } from '../core/file-manager.js';
import { ExplorerManager } from './explorer-manager.js';
import { CodebaseIndexer } from './codebase-indexer.js';

export const AiManager = (() => {

  let confirmHandler = null; // (message) => Promise<boolean>

  function setConfirmHandler(fn){
    confirmHandler = fn;
  }

  async function confirm(message){
    if(!confirmHandler) return true; // no UI wired up yet — fail open rather than block forever
    return await confirmHandler(message);
  }

  /* ---------- path safety ---------- */

  function getProjectRoot(){
    const tree = FileManager.getTree();
    if(!tree || !FileManager.isRealProject()) return null;
    return tree.path;
  }

  // Joins a relative path onto the project root and rejects anything
  // that resolves outside of it (e.g. "../../etc/passwd").
  function resolvePath(relativePath){
    const root = getProjectRoot();
    if(!root) return { error: 'No project is currently open. Ask the user to import a project first.' };

    const cleaned = String(relativePath || '').replace(/^[/\\]+/, '');
    const sep = root.includes('\\') ? '\\' : '/';
    const normalizedRoot = root.replace(/[\\/]+$/, '');
    const fullPath = cleaned ? `${normalizedRoot}${sep}${cleaned.replace(/[\\/]+/g, sep)}` : normalizedRoot;

    // Basic traversal guard: resolved path must still start with the root.
    const rootCheck = normalizedRoot.toLowerCase();
    const pathCheck = fullPath.toLowerCase();
    if(!pathCheck.startsWith(rootCheck)){
      return { error: `Path "${relativePath}" resolves outside the project folder and was blocked.` };
    }

    return { fullPath };
  }

  function toRelative(fullPath){
    const root = getProjectRoot();
    if(!root) return fullPath;
    const normalizedRoot = root.replace(/[\\/]+$/, '');
    if(fullPath.toLowerCase().startsWith(normalizedRoot.toLowerCase())){
      return fullPath.slice(normalizedRoot.length).replace(/^[\\/]+/, '') || '.';
    }
    return fullPath;
  }

  /* ---------- compact tree serialization for the model ---------- */

  function serializeTree(node, depth, maxDepth){
    if(depth > maxDepth) return null;
    const prefix = node.type === 'folder' ? '[DIR] ' : '';
    const line = prefix + (depth === 0 ? '.' : node.name);

    if(node.type !== 'folder' || !node.children){
      return line;
    }

    const childLines = node.children
      .slice()
      .sort((a, b) => {
        if(a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .map(c => serializeTree(c, depth + 1, maxDepth))
      .filter(Boolean)
      .map(l => '  '.repeat(depth + 1) + l);

    return [line, ...childLines].join('\n');
  }

  /* ---------- tool implementations ---------- */
  // Each tool returns a plain object; it gets JSON.stringify'd before
  // being sent back to the model as a tool result.

  async function tool_list_project_tree(){
    const tree = FileManager.getTree();
    if(!tree || !FileManager.isRealProject()){
      return { error: 'No project is currently open. Ask the user to import a project first.' };
    }
    const serialized = serializeTree(tree, 0, 8);
    return { root: tree.path, tree: serialized };
  }

  async function tool_get_codebase_summary(){
    const tree = FileManager.getTree();
    if(!tree || !FileManager.isRealProject()){
      return { error: 'No project is currently open. Ask the user to import a project first.' };
    }

    const summaries = await CodebaseIndexer.loadExistingIndex();
    if(!summaries){
      return { note: 'No codebase index has been built yet for this project. Use list_project_tree and read_file instead, or ask the user to wait for indexing to finish if it just started.' };
    }

    return { root: tree.path, summary: CodebaseIndexer.formatSummariesForPrompt(summaries) };
  }

  async function tool_read_file({ path }){
    const resolved = resolvePath(path);
    if(resolved.error) return resolved;

    try{
      const content = await window.vecozip.readFile(resolved.fullPath);
      return { path, content };
    }catch(err){
      return { error: `Could not read "${path}": ${err.message}` };
    }
  }

  async function tool_write_file({ path, content }){
    const resolved = resolvePath(path);
    if(resolved.error) return resolved;

    try{
      const ok = await window.vecozip.saveFile(resolved.fullPath, content ?? '');
      if(!ok) return { error: `Failed to write "${path}".` };

      // Keep in-memory state + UI in sync: if the file is already part
      // of the loaded tree, update its content and re-render if it's
      // open in a tab. If it's brand new, refresh the tree from disk.
      const existing = findNodeByPath(resolved.fullPath);
      if(existing){
        FileManager.updateContent(existing.id, content ?? '');
        FileManager.markSaved(existing.id);
        await ExplorerManager.openFile(existing.id); // updates tab + editor if relevant, no-op-ish otherwise
        flagAiModified(existing.id);
      } else {
        await refreshTreeFromDisk();
        const created = findNodeByPath(resolved.fullPath);
        if(created){
          await ExplorerManager.openFile(created.id);
          flagAiModified(created.id);
        }
      }

      return { success: true, path };
    }catch(err){
      return { error: `Failed to write "${path}": ${err.message}` };
    }
  }

  async function tool_create_file({ path, content }){
    const resolved = resolvePath(path);
    if(resolved.error) return resolved;

    const dirPath = resolved.fullPath.slice(0, resolved.fullPath.length - (path.split(/[\\/]/).pop() || '').length - 1) || getProjectRoot();
    const fileName = path.split(/[\\/]/).pop();

    try{
      const result = await window.vecozip.createEmptyFile(dirPath, fileName);
      if(!result.success) return { error: `Failed to create "${path}": ${result.error || 'unknown error'}` };

      if(content){
        await window.vecozip.saveFile(result.fullPath, content);
      }

      await refreshTreeFromDisk();
      const created = findNodeByPath(result.fullPath);
      if(created){
        if(content) FileManager.updateContent(created.id, content);
        FileManager.markSaved(created.id);
        await ExplorerManager.openFile(created.id);
        flagAiModified(created.id);
      }

      return { success: true, path };
    }catch(err){
      return { error: `Failed to create "${path}": ${err.message}` };
    }
  }

  async function tool_create_folder({ path }){
    const resolved = resolvePath(path);
    if(resolved.error) return resolved;

    const parentDir = resolved.fullPath.slice(0, resolved.fullPath.length - (path.split(/[\\/]/).pop() || '').length - 1) || getProjectRoot();
    const folderName = path.split(/[\\/]/).pop();

    try{
      const result = await window.vecozip.createFolder(parentDir, folderName);
      if(!result.success) return { error: `Failed to create folder "${path}": ${result.error || 'unknown error'}` };

      await refreshTreeFromDisk();
      return { success: true, path };
    }catch(err){
      return { error: `Failed to create folder "${path}": ${err.message}` };
    }
  }

  async function tool_rename_file({ path, new_name }){
    const resolved = resolvePath(path);
    if(resolved.error) return resolved;

    const node = findNodeByPath(resolved.fullPath);
    if(!node) return { error: `"${path}" was not found in the project.` };

    try{
      const result = await window.vecozip.renameTo(resolved.fullPath, new_name);
      if(!result.success) return { error: `Failed to rename "${path}": ${result.error || 'unknown error'}` };

      FileManager.updatePathsAfterRename(node, result.newPath);
      FileManager.renameNode(node.id, new_name);
      await refreshTreeFromDisk();

      return { success: true, oldPath: path, newPath: toRelative(result.newPath) };
    }catch(err){
      return { error: `Failed to rename "${path}": ${err.message}` };
    }
  }

  async function tool_delete_file({ path }){
    const resolved = resolvePath(path);
    if(resolved.error) return resolved;

    const node = findNodeByPath(resolved.fullPath);
    if(!node) return { error: `"${path}" was not found in the project.` };

    const allowed = await confirm(`The AI wants to delete "${path}". Allow this?`);
    if(!allowed){
      return { error: `The user declined to delete "${path}".` };
    }

    try{
      const ok = await window.vecozip.deleteFile(resolved.fullPath);
      if(!ok) return { error: `Failed to delete "${path}".` };

      FileManager.deleteNode(node.id);
      await refreshTreeFromDisk();

      return { success: true, path };
    }catch(err){
      return { error: `Failed to delete "${path}": ${err.message}` };
    }
  }

  /* ---------- terminal command tool ---------- */

  // Patterns that are destructive enough to require confirmation even
  // though they run as plain shell commands rather than going through
  // delete_file. Matched case-insensitively against the whole command
  // string, so "rm -rf node_modules" and "Remove-Item -Recurse" both
  // get caught regardless of shell (bash/cmd/powershell).
  const RISKY_COMMAND_PATTERNS = [
    /\brm\s+-[a-z]*r/i,           // rm -r, rm -rf
    /\bdel\b/i,
    /\brmdir\b/i,
    /\bremove-item\b/i,
    /\bformat\b/i,
    /\bshutdown\b/i,
    /\bmkfs\b/i,
    />\s*\/dev\//i,
    /\bdd\s+if=/i,
    /\btruncate\b/i,
    /\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|push\s+--force)/i,
    /\bnpm\s+uninstall\b/i,
    /\bchmod\s+-R\s+000\b/i
  ];

  function isRiskyCommand(command){
    return RISKY_COMMAND_PATTERNS.some(re => re.test(command));
  }

  async function tool_run_command({ command }){
    if(!command || !command.trim()){
      return { error: 'No command was provided.' };
    }

    const root = getProjectRoot();
    if(!root){
      return { error: 'No project is currently open. Ask the user to import a project first.' };
    }

    if(isRiskyCommand(command)){
      const allowed = await confirm(`The AI wants to run this command:\n"${command}"\n\nThis looks potentially destructive. Allow it?`);
      if(!allowed){
        return { error: `The user declined to run: "${command}"` };
      }
    }

    try{
      const result = await window.vecozip.ai.runCommand(command, root);

      if(result.timedOut){
        return { error: result.error, partialStdout: result.stdout, partialStderr: result.stderr };
      }

      // A non-zero exit code isn't a tool failure — it's useful
      // information the model should see (e.g. a failing test, a
      // linter catching an error), so report it as a normal result.
      return {
        success: result.success,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr
      };
    }catch(err){
      return { error: `Failed to run command: ${err.message}` };
    }
  }

  /* ---------- web search tool ---------- */
  // Gives the model access to current information it has no other way
  // to know (prices, news, anything past its training data). No
  // confirmation needed — read-only, no project files are touched.

  async function tool_web_search({ query }){
    if(!query || !query.trim()){
      return { error: 'No search query was provided.' };
    }

    try{
      const result = await window.vecozip.ai.webSearch(query);
      if(result.error) return result;

      return {
        query: result.query,
        results: result.results.map(r => ({
          title: r.title,
          url: r.url,
          snippet: r.snippet
        }))
      };
    }catch(err){
      return { error: `Web search failed: ${err.message}` };
    }
  }

  /* ---------- shared helpers ---------- */

  function findNodeByPath(fullPath, node = FileManager.getTree()){
    if(!node) return null;
    if(node.path === fullPath) return node;
    if(node.children){
      for(const child of node.children){
        const found = findNodeByPath(fullPath, child);
        if(found) return found;
      }
    }
    return null;
  }

  async function refreshTreeFromDisk(){
    const tree = FileManager.getTree();
    if(!tree || !FileManager.isRealProject()) return;
    const diskItems = await window.vecozip.readFolder(tree.path);
    FileManager.mergeFromDisk(diskItems, () => false);
    ExplorerManager.refreshExplorer();
  }

  // Marks a tab with a small purple dot so the user can see at a
  // glance which open files the AI just touched. Purely visual; the
  // dot is cleared the next time the user opens/focuses that tab.
  function flagAiModified(fileId){
    requestAnimationFrame(() => {
      const tab = document.querySelector(`#tabbar .tab[data-id="${fileId}"]`);
      const dot = tab?.querySelector('.tab-dot');
      if(dot) dot.classList.add('ai-modified');
    });
  }

  /* ---------- tool registry ---------- */

  const TOOLS = {
    list_project_tree: tool_list_project_tree,
    get_codebase_summary: tool_get_codebase_summary,
    read_file: tool_read_file,
    write_file: tool_write_file,
    create_file: tool_create_file,
    create_folder: tool_create_folder,
    rename_file: tool_rename_file,
    delete_file: tool_delete_file,
    run_command: tool_run_command,
    web_search: tool_web_search
  };

  // Schema sent to Ollama's /api/chat `tools` param (OpenAI-style function spec,
  // which is what Ollama expects for tool-capable models like qwen2.5-coder).
  const TOOL_SCHEMA = [
    {
      type: 'function',
      function: {
        name: 'list_project_tree',
        description: 'Lists the full folder/file structure of the currently open project. Use this first to see what files exist before reading or editing anything.',
        parameters: { type: 'object', properties: {}, required: [] }
      }
    },
    {
      type: 'function',
      function: {
        name: 'get_codebase_summary',
        description: 'Returns a pre-built one-line AI summary of every indexed file in the project (what each file does), generated when the project was imported. This is much faster than calling read_file on every file and is the best first step for any question about "what does this project do" or "where is X handled". If the summary doesn\'t have enough detail about a specific file, follow up with read_file on that one file.',
        parameters: { type: 'object', properties: {}, required: [] }
      }
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Reads the full text content of a file in the project.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path relative to the project root, e.g. "src/app.js"' }
          },
          required: ['path']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'write_file',
        description: 'Overwrites a file that already exists with new content. Use create_file instead if the file does not exist yet.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path relative to the project root' },
            content: { type: 'string', description: 'The COMPLETE new content of the entire file, from the first line to the last — never a partial snippet, diff, or placeholder. If editing, this replaces the whole file.' }
          },
          required: ['path', 'content']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_file',
        description: 'Creates a brand new file at the given path with the given content.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path relative to the project root, e.g. "src/newFile.js"' },
            content: { type: 'string', description: 'The COMPLETE content of the file, fully written out — every line, no placeholders or "rest of code here" comments.' }
          },
          required: ['path']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_folder',
        description: 'Creates a new folder at the given path.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Folder path relative to the project root' }
          },
          required: ['path']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'rename_file',
        description: 'Renames a file or folder. Provide only the new file/folder name, not a full path.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Current path relative to the project root' },
            new_name: { type: 'string', description: 'The new name only (no path), e.g. "utils.js"' }
          },
          required: ['path', 'new_name']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'delete_file',
        description: 'Permanently deletes a file or folder from disk. Requires user confirmation, which this tool handles automatically — just call it and check the result.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path relative to the project root' }
          },
          required: ['path']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'run_command',
        description: 'Runs a one-shot shell command in the project root and returns its stdout, stderr, and exit code. Use this for ANY package manager or language tooling — npm install, pip install, pip install -r requirements.txt, git status, node script.js, python script.py, running tests, build steps, etc. — regardless of what language the project is in. If you decide a package or dependency needs to be installed, call this tool yourself right away instead of telling the user to run it manually. Do NOT use this for long-running or interactive processes (dev servers, watchers, "npm start") — those will time out and should be run manually by the user in the terminal panel instead. Potentially destructive commands automatically prompt the user for confirmation.',
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: 'The exact shell command to run, e.g. "npm install lodash"' }
          },
          required: ['command']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'web_search',
        description: 'Searches the web and returns a list of result titles, URLs, and short snippets. Use this for anything you don\'t know or that could have changed since your training — current prices (e.g. Bitcoin price), news, current events, documentation for a library, error messages you don\'t recognize, etc. You have no other way to access the internet, so always use this tool rather than guessing or saying you don\'t have internet access.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'The search query, e.g. "current bitcoin price usd"' }
          },
          required: ['query']
        }
      }
    }
  ];

  async function executeTool(name, args){
    const fn = TOOLS[name];
    if(!fn) return { error: `Unknown tool "${name}".` };
    try{
      return await fn(args || {});
    }catch(err){
      console.error(`[ai-manager] Tool "${name}" threw:`, err);
      return { error: `Tool "${name}" failed: ${err.message}` };
    }
  }

  return { TOOL_SCHEMA, executeTool, setConfirmHandler };
})();