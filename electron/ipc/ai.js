/* electron/ipc/ai.js
   Talks to a locally running Ollama instance (http://localhost:11434)
   from the MAIN process — keeps the renderer's CSP clean (no need to
   allow connect-src to localhost in index.html) and avoids any CORS
   weirdness. Streams tokens back to the renderer as they arrive via
   'ai-chat-chunk' / 'ai-chat-done' / 'ai-chat-error' events, keyed by
   a requestId so multiple in-flight requests never get mixed up.

   Ollama chat streaming API:
     POST http://localhost:11434/api/chat
     body: { model, messages: [{role, content}, ...], stream: true }
   Response is newline-delimited JSON objects, one per chunk:
     { message: { role: 'assistant', content: '...' }, done: false }
     ...
     { done: true, ... }
*/

const { ipcMain } = require('electron');

const OLLAMA_BASE_URL = 'http://localhost:11434';
const DEFAULT_MODEL = 'qwen2.5-coder:7b';

// requestId -> AbortController, so the renderer can cancel a generation
const activeRequests = new Map();

function delay(ms){
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Ollama can take 10-30s to load a model into memory right after
// "ollama serve" starts (or right after a system reboot). A bare fetch
// during that window gets a hard "connection refused" even though
// Ollama will be ready moments later. Retry a few times with backoff
// before giving up, so the user doesn't see a false failure.
async function fetchWithRetry(url, options, maxRetries = 3){
  let lastError;
  for(let attempt = 0; attempt <= maxRetries; attempt++){
    try{
      return await fetch(url, options);
    }catch(err){
      lastError = err;
      if(options.signal?.aborted) throw err; // user/AI cancelled — don't retry
      if(attempt < maxRetries){
        await delay(1000 * (attempt + 1)); // 1s, 2s, 3s
      }
    }
  }
  throw lastError;
}

function registerAiIpc(mainWindow) {

  ipcMain.handle('ai-chat-send', async (_event, { requestId, messages, model, tools }) => {

    const controller = new AbortController();
    activeRequests.set(requestId, controller);

    try {
      const response = await fetchWithRetry(`${OLLAMA_BASE_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model || DEFAULT_MODEL,
          messages,
          stream: true,
          ...(tools && tools.length ? { tools } : {})
        }),
        signal: controller.signal
      });

      if (!response.ok || !response.body) {
        throw new Error(`Ollama returned status ${response.status}`);
      }

      // response.body is a Web Streams ReadableStream here (Electron's
      // main-process fetch is Chromium's, not Node's) — use the standard
      // reader API rather than `for await`, which isn't reliable across
      // Electron versions for this exact stream type.
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done: readerDone, value } = await reader.read();
        if (readerDone) break;

        buffer += decoder.decode(value, { stream: true });

        // Ollama sends newline-delimited JSON; split and process complete lines,
        // keep any trailing partial line in the buffer for the next chunk.
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
          if (!line.trim()) continue;

          let parsed;
          try {
            parsed = JSON.parse(line);
          } catch (e) {
            continue; // skip malformed line, don't kill the whole stream
          }

          if (parsed.message?.content) {
            mainWindow.webContents.send('ai-chat-chunk', {
              requestId,
              content: parsed.message.content
            });
          }

          if (parsed.message?.tool_calls?.length) {
            mainWindow.webContents.send('ai-chat-tool-calls', {
              requestId,
              toolCalls: parsed.message.tool_calls
            });
          }

          if (parsed.done) {
            mainWindow.webContents.send('ai-chat-done', { requestId });
          }
        }
      }

      mainWindow.webContents.send('ai-chat-done', { requestId });
      return { success: true };

    } catch (err) {
      console.error('[ai.js] Ollama request failed:', err);
      const aborted = err.name === 'AbortError';
      mainWindow.webContents.send('ai-chat-error', {
        requestId,
        message: aborted
          ? 'Generation stopped.'
          : `Could not reach Ollama at ${OLLAMA_BASE_URL} after retrying. Make sure "ollama serve" (or "ollama run ${DEFAULT_MODEL}") is running, then try again. (${err.message})`,
        aborted
      });
      return { success: false, error: err.message };

    } finally {
      activeRequests.delete(requestId);
    }
  });

  ipcMain.handle('ai-chat-stop', async (_event, { requestId }) => {
    const controller = activeRequests.get(requestId);
    if (controller) {
      controller.abort();
      return true;
    }
    return false;
  });

  ipcMain.handle('ai-list-models', async () => {
    try {
      const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`);
      if (!response.ok) throw new Error(`status ${response.status}`);
      const data = await response.json();
      return { success: true, models: (data.models || []).map(m => m.name) };
    } catch (err) {
      return { success: false, error: err.message, models: [] };
    }
  });
}

module.exports = { registerAiIpc };