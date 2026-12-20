/* electron/ipc/ai-index-storage.js
   Persists the AI's per-project codebase index (file path -> short
   AI-generated summary) outside the project folder itself, in
   Electron's userData directory — so importing/cloning the project
   elsewhere doesn't carry around an app-specific cache file, and the
   project tree stays clean.

   One JSON file per project, named by a hash of the project's
   absolute path, e.g.:
     <userData>/codebase-index/3f9a1c2e....json
*/

const { app, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function indexDir(){
  const dir = path.join(app.getPath('userData'), 'codebase-index');
  if(!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function indexFilePath(projectRoot){
  const hash = crypto.createHash('sha256').update(projectRoot).digest('hex').slice(0, 24);
  return path.join(indexDir(), `${hash}.json`);
}

function registerAiIndexStorageIpc(){

  ipcMain.handle('ai-index-load', async (_event, { projectRoot }) => {
    try{
      const filePath = indexFilePath(projectRoot);
      if(!fs.existsSync(filePath)) return { exists: false, summaries: {}, status: null };

      const raw = fs.readFileSync(filePath, 'utf8');
      const data = JSON.parse(raw);
      return {
        exists: true,
        summaries: data.summaries || {},
        indexedAt: data.indexedAt,
        status: data.status || 'complete', // older index files predate this field — treat as complete
        totalFiles: data.totalFiles
      };
    }catch(err){
      console.error('[ai-index-storage] load failed:', err);
      return { exists: false, summaries: {}, status: null, error: err.message };
    }
  });

  ipcMain.handle('ai-index-save', async (_event, { projectRoot, summaries, status, totalFiles }) => {
    try{
      const filePath = indexFilePath(projectRoot);
      const data = {
        projectRoot,
        indexedAt: new Date().toISOString(),
        status: status || 'complete', // 'complete' | 'partial' — partial means paused mid-way, resumable
        totalFiles,
        summaries
      };
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
      return { success: true };
    }catch(err){
      console.error('[ai-index-storage] save failed:', err);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('ai-index-clear', async (_event, { projectRoot }) => {
    try{
      const filePath = indexFilePath(projectRoot);
      if(fs.existsSync(filePath)) fs.unlinkSync(filePath);
      return { success: true };
    }catch(err){
      return { success: false, error: err.message };
    }
  });
}

module.exports = { registerAiIndexStorageIpc };