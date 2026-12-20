import { FileManager } from './core/file-manager.js';
import { ExplorerManager } from './features/explorer-manager.js';
import { CodebaseIndexer } from './features/codebase-indexer.js';
import { initTitlebar } from './ui/titlebar.js';
import { initActivityBar } from './ui/activity-bar.js';
import { initResizer } from './ui/resizer.js';
import { initStatusBar, showIndexingProgress, showIndexingResumable, hideIndexingProgress } from './ui/status-bar.js';
import { TerminalPanel } from './ui/terminal-panel.js';
import { AiPanel } from './ui/ai-panel.js';

document.addEventListener('DOMContentLoaded', () => {
  ExplorerManager.init();
  initTitlebar();
  initActivityBar();
  initResizer();
  initStatusBar();

  TerminalPanel.init(() => {
    const tree = FileManager.getTree();
    return (tree && FileManager.isRealProject()) ? tree.path : undefined;
  });

  AiPanel.init();

  /* ---------- codebase indexing wiring ---------- */
  // Runs automatically right after a project import (see the
  // 'project-imported' event dispatched by explorer-manager.js).
  // Blocks the AI chat input while it runs, shows live progress in the
  // status bar, and supports pause/resume: pausing saves everything
  // done so far as a 'partial' index, and a Resume button stays in the
  // status bar (even across app restarts, as long as the same project
  // is open) until every indexable file has been summarized.

  CodebaseIndexer.on({
    onProgress: ({ current, total, fileName }) => {
      showIndexingProgress(current, total, fileName);
    },
    onComplete: ({ summaries }) => {
      hideIndexingProgress();
      AiPanel.setIndexingLocked(false);
      ExplorerManager.setIndexedPaths(Object.keys(summaries));
    },
    onStopped: ({ summaries, completed, total }) => {
      // Paused, not finished — keep the resume affordance visible and
      // keep the chat input usable (the index just won't have every
      // file yet; get_codebase_summary still works with what's there).
      AiPanel.setIndexingLocked(false);
      ExplorerManager.setIndexedPaths(Object.keys(summaries));
      showIndexingResumable(completed, total);
    }
  });

  window.addEventListener('codebase-indexing-stop-requested', () => {
    CodebaseIndexer.stop();
  });

  window.addEventListener('codebase-indexing-resume-requested', () => {
    AiPanel.setIndexingLocked(true, 'Resuming codebase indexing...');
    CodebaseIndexer.runIndexing();
  });

  window.addEventListener('project-imported', () => {
    console.log('[main.js] project-imported event received — starting/resuming indexing.');
    startOrResumeIndexing();
  });

  // Also checked once on startup for whatever project happens to
  // already be open (e.g. the demo tree on first launch does nothing
  // here since isRealProject() is false; a real project reopened via
  // some future "recent projects" feature would pick up its partial
  // index automatically).
  console.log('[main.js] Initial startup indexing check (expected to no-op on the demo project).');
  startOrResumeIndexing();

  async function startOrResumeIndexing(){
    const tree = FileManager.getTree();
    console.log('[main.js] startOrResumeIndexing called. isRealProject:', FileManager.isRealProject(), 'tree.path:', tree?.path);

    // Defensive guard: never touch the AI lock or kick off indexing
    // for the built-in demo project. This is checked here (in addition
    // to the same check inside runIndexing itself) so the lock is never
    // engaged in the first place for a project indexing can't run on.
    if(!tree || !FileManager.isRealProject()){
      console.log('[main.js] No real project open — leaving AI panel unlocked.');
      AiPanel.setIndexingLocked(false);
      hideIndexingProgress();
      return;
    }

    const full = await CodebaseIndexer.loadExistingIndexFull();

    if(!full){
      // No index at all yet for this project — start a fresh pass.
      AiPanel.setIndexingLocked(true, 'Indexing project files, please wait...');
      CodebaseIndexer.runIndexing();
      return;
    }

    ExplorerManager.setIndexedPaths(Object.keys(full.summaries));

    if(full.status === 'partial'){
      // Don't auto-resume — show the Resume button and let the user
      // decide when to continue, per the requested behavior.
      const completed = Object.keys(full.summaries).length;
      showIndexingResumable(completed, full.totalFiles || completed);
      return;
    }

    // status === 'complete' — nothing to do, index is ready to use as-is.
    hideIndexingProgress();
  }

  const indexFile = FileManager.findByName('index.html');
  if (indexFile) {
    ExplorerManager.openFile(indexFile.id);
  }
});