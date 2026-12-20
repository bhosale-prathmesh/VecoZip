/* js/features/codebase-indexer.js
   Walks the currently open project, sends each code file to the local
   model for a short 1-2 line summary, and persists the result (via
   ai-index-storage) so the AI assistant can get a fast, free overview
   of the whole codebase without re-reading every file on every
   request. Runs once automatically right after a project is imported.

   This is intentionally a SEPARATE, simpler request path from the
   agent loop in ai-panel.js — no tools, no multi-step reasoning, just
   "summarize this file" one file at a time. That keeps indexing fast
   and avoids burning agent-loop steps on something mechanical.
*/
import { FileManager } from '../core/file-manager.js';

export const CodebaseIndexer = (() => {

  // Only these extensions get sent to the model — binary/image/font/
  // lockfile-type content wastes tokens and tells the AI nothing useful.
  const INDEXABLE_EXTENSIONS = new Set([
    'js', 'jsx', 'ts', 'tsx', 'py', 'html', 'htm', 'css', 'scss',
    'json', 'md', 'java', 'c', 'cpp', 'h', 'hpp', 'cs', 'go', 'rs',
    'php', 'rb', 'sh', 'yml', 'yaml', 'sql'
  ]);

  const MAX_FILE_CHARS_FOR_SUMMARY = 4000; // long files get truncated before summarizing — we just need the gist

  let listeners = { onProgress: null, onComplete: null, onStopped: null };
  let stopRequested = false;
  let isRunning = false;

  function on(events){
    listeners = { ...listeners, ...events };
  }

  function isIndexable(fileName){
    const ext = fileName.split('.').pop().toLowerCase();
    return INDEXABLE_EXTENSIONS.has(ext);
  }

  // Flattens the FileManager tree into a list of {id, name, path} for
  // every indexable file, skipping folders and unsupported extensions.
  function collectIndexableFiles(node, out = []){
    if(!node) return out;
    if(node.type === 'file'){
      if(isIndexable(node.name)) out.push({ id: node.id, name: node.name, path: node.path });
      return out;
    }
    if(node.children){
      node.children.forEach(child => collectIndexableFiles(child, out));
    }
    return out;
  }

  function isStopRequested(){
    return stopRequested;
  }

  function stop(){
    stopRequested = true;
  }

  // One plain (non-streaming UI, non-tool) request to Ollama, just
  // asking for a short description of a single file's contents. Uses
  // the same IPC channel as the chat panel but with its own one-off
  // requestId and no tool schema, so it can't accidentally trigger a
  // tool call or interfere with an in-progress chat conversation.
  function summarizeFile(content, fileName){
    return new Promise((resolve) => {
      const requestId = 'index-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
      let collected = '';
      let settled = false;

      function settle(value){
        if(settled) return;
        settled = true;
        clearTimeout(safetyTimer);
        resolve(value);
      }

      const onChunk = (payload) => {
        if(payload.requestId !== requestId) return;
        collected += payload.content;
      };
      const onDone = (payload) => {
        if(payload.requestId !== requestId) return;
        settle(collected.trim() || '(no summary)');
      };
      const onError = (payload) => {
        if(payload.requestId !== requestId) return;
        settle('(summary unavailable)');
      };

      // Note: the preload API only supports adding listeners, not
      // removing them individually. These plain index requests are
      // short-lived and filtered by requestId, so the small amount of
      // listener buildup across one indexing pass is harmless and is
      // fully cleared on the next app restart.
      window.vecozip.ai.onChunk(onChunk);
      window.vecozip.ai.onDone(onDone);
      window.vecozip.ai.onError(onError);

      // Safety net: if 'ai-chat-done'/'ai-chat-error' never fire for
      // some reason (e.g. Ollama hangs, or a listener race), don't let
      // the whole indexing pass hang forever on one file — move on
      // after 45s with whatever was collected so far.
      const safetyTimer = setTimeout(() => {
        settle(collected.trim() || '(summary timed out)');
      }, 45000);

      const truncated = content.length > MAX_FILE_CHARS_FOR_SUMMARY
        ? content.slice(0, MAX_FILE_CHARS_FOR_SUMMARY) + '\n...(truncated)'
        : content;

      const messages = [
        {
          role: 'system',
          content: 'You summarize source code files in exactly one short sentence (under 25 words) describing what the file does. No code, no markdown, no preamble like "This file" — just the plain sentence.'
        },
        {
          role: 'user',
          content: `File: ${fileName}\n\n${truncated}`
        }
      ];

      // Also await the IPC call's own promise (resolves when the main
      // process's streaming loop finishes) as a second safety net — if
      // it resolves but our event-based settle() somehow never fired,
      // this catches it instead of relying on events alone.
      window.vecozip.ai.send(requestId, messages, undefined, undefined)
        .then(() => {
          // Give onDone a brief moment to fire normally (it should have
          // already), then settle from whatever was collected if it didn't.
          setTimeout(() => settle(collected.trim() || '(no summary)'), 500);
        })
        .catch(() => settle('(summary unavailable)'));
    });
  }

  // Kicks off indexing the whole project. Safe to call even if an
  // index already exists — it always does a fresh pass (callers decide
  // whether to skip this based on a previously loaded index).
  async function runIndexing(){
    if(isRunning){
      console.log('[codebase-indexer] runIndexing called while already running — ignored.');
      return;
    }

    const tree = FileManager.getTree();
    if(!tree || !FileManager.isRealProject()){
      console.log('[codebase-indexer] No real project open — skipping indexing.');
      // Still fire onComplete (with an empty result) rather than just
      // returning silently — callers (main.js) use onComplete/onStopped
      // to unlock the AI chat input, so a silent return here would
      // leave the UI permanently locked if this was reached via a path
      // that had already set the locked state.
      listeners.onComplete?.({ summaries: {}, total: 0, skipped: true });
      return;
    }

    const projectRoot = tree.path;
    const files = collectIndexableFiles(tree);
    const total = files.length;
    console.log(`[codebase-indexer] Found ${total} indexable file(s) under ${projectRoot}`);

    if(total === 0){
      listeners.onComplete?.({ summaries: {}, total: 0 });
      return;
    }

    // Resume support: if a partial index already exists for this exact
    // project, pick up where it left off instead of starting over —
    // files already summarized are skipped entirely (no re-reading,
    // no new model calls for them).
    const existing = await window.vecozip.ai.loadIndex(projectRoot);
    const summaries = (existing.exists && existing.status === 'partial')
      ? { ...existing.summaries }
      : {};

    const remainingFiles = files.filter(f => !(f.path in summaries));
    const alreadyDone = total - remainingFiles.length;

    if(remainingFiles.length === 0){
      // Nothing left to do — the partial index already covered every
      // indexable file (e.g. paused right at the very end).
      await window.vecozip.ai.saveIndex(projectRoot, summaries, 'complete', total);
      listeners.onComplete?.({ summaries, total });
      return;
    }

    isRunning = true;
    stopRequested = false;

    for(let i = 0; i < remainingFiles.length; i++){
      const overallIndex = alreadyDone + i;

      if(stopRequested){
        await window.vecozip.ai.saveIndex(projectRoot, summaries, 'partial', total);
        isRunning = false;
        listeners.onStopped?.({ summaries, completed: overallIndex, total });
        return;
      }

      const file = remainingFiles[i];
      console.log(`[codebase-indexer] Summarizing ${overallIndex + 1}/${total}: ${file.path}`);
      listeners.onProgress?.({ current: overallIndex + 1, total, fileName: file.name, fileId: file.id });

      try{
        const content = await window.vecozip.readFile(file.path);
        const summary = await summarizeFile(content, file.name);
        summaries[file.path] = { name: file.name, summary };
      }catch(err){
        summaries[file.path] = { name: file.name, summary: '(could not read file)' };
      }

      // Save progress after every file (not just at the end/on pause) so
      // an unexpected app close mid-run still leaves a resumable partial
      // index rather than losing the whole pass.
      await window.vecozip.ai.saveIndex(projectRoot, summaries, 'partial', total);
    }

    await window.vecozip.ai.saveIndex(projectRoot, summaries, 'complete', total);
    isRunning = false;
    listeners.onComplete?.({ summaries, total });
  }

  // Loads a previously saved index for the current project, if any —
  // used at startup so we don't re-index a project every single time
  // it's opened. Returns null if no index exists at all. The caller
  // can inspect result.status ('complete' | 'partial') to decide
  // whether to show a Resume button.
  async function loadExistingIndex(){
    const tree = FileManager.getTree();
    if(!tree || !FileManager.isRealProject()) return null;

    const result = await window.vecozip.ai.loadIndex(tree.path);
    if(!result.exists) return null;
    return result.summaries;
  }

  // Like loadExistingIndex, but returns the full record (including
  // status/totalFiles) rather than just the summaries map — used by
  // main.js to decide whether to show a Resume button on startup.
  async function loadExistingIndexFull(){
    const tree = FileManager.getTree();
    if(!tree || !FileManager.isRealProject()) return null;

    const result = await window.vecozip.ai.loadIndex(tree.path);
    if(!result.exists) return null;
    return result;
  }

  function formatSummariesForPrompt(summaries){
    const entries = Object.entries(summaries || {});
    if(entries.length === 0) return 'No codebase index is available yet.';

    return entries
      .map(([filePath, info]) => `- ${filePath}: ${info.summary}`)
      .join('\n');
  }

  return {
    on,
    runIndexing,
    stop,
    isStopRequested,
    loadExistingIndex,
    loadExistingIndexFull,
    formatSummariesForPrompt,
    collectIndexableFiles
  };
})();