/* js/ui/ai-panel.js
   Right-side AI chat panel — talks to a local Ollama instance through
   the main process (window.vecozip.ai.*), streaming tokens into the
   active assistant message as they arrive. Now also runs a basic
   "agent loop": when the model calls a tool (read/write/create/rename/
   delete a file, list the project tree), this module executes it via
   AiManager and feeds the result back to the model, repeating until
   the model gives a final plain-text answer.

   Conversation shape sent to Ollama is the standard chat-with-tools
   format:
     { role: 'user' | 'assistant' | 'tool', content, tool_calls?, ... }
*/
import { showToast } from './toast.js';
import { AiManager } from '../features/ai-manager.js';

export const AiPanel = (() => {
  const panelEl = document.getElementById('aiPanel');
  const resizerEl = document.getElementById('aiPanelResizer');
  const messagesEl = document.getElementById('aiMessages');
  const emptyStateEl = document.getElementById('aiEmptyState');
  const inputEl = document.getElementById('aiInput');
  const sendBtn = document.getElementById('aiSendBtn');
  const stopBtn = document.getElementById('aiStopBtn');
  const clearBtn = document.getElementById('aiClearBtn');
  const closeBtn = document.getElementById('aiCloseBtn');
  const modelSelect = document.getElementById('aiModelSelect');
  const voiceSelect = document.getElementById('aiVoiceSelect');
  const aiActivityIcon = document.getElementById('aiActivityIcon');

  // Conversation sent to Ollama on every request — { role, content, tool_calls? }[]
  let history = [];
  let isOpen = false;
  let isGenerating = false;
  let currentRequestId = null;
  let activeAssistantBubble = null; // DOM node currently receiving stream chunks
  let activeAssistantContent = '';
  let pendingToolCalls = null;      // tool_calls received in the current turn, if any

  // Safety cap so a confused model can't loop tool calls forever.
  const MAX_AGENT_STEPS = 8;
  let agentStep = 0;
  let lastToolSignature = null; // "name:JSON(args)" of the previous step's call, for repeat detection

  function genRequestId(){
    return 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  }

  /* ---------- rendering ---------- */

  function clearEmptyState(){
    if(emptyStateEl) emptyStateEl.remove();
  }

  function scrollToBottom(){
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  // Minimal, safe-ish markdown: escapes HTML first, then turns ```code```
  // fences and `inline code` into <pre>/<code>. Good enough for a coding
  // assistant panel without pulling in a full markdown dependency.
  function renderContent(raw){
    const escape = (s) => s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    let text = escape(raw);

    text = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_m, _lang, code) => {
      return `<pre><code>${code.replace(/\n$/, '')}</code></pre>`;
    });

    text = text.replace(/`([^`]+)`/g, '<code>$1</code>');

    return text;
  }

  // Updates a message bubble's rendered HTML and keeps its raw-text
  // dataset (used for text-to-speech) in sync — every place that writes
  // to a bubble's innerHTML during streaming should go through this
  // instead of setting innerHTML directly, so the speak button always
  // reads the latest text.
  function setBubbleContent(contentEl, rawText, html){
    contentEl.innerHTML = html;
    contentEl.dataset.rawText = rawText;
  }

  function addMessageBubble(role, content){
    clearEmptyState();
    const bubble = document.createElement('div');
    bubble.className = `ai-message role-${role}`;
    bubble.innerHTML = `
      <span class="ai-message-role">${role === 'user' ? 'You' : 'Assistant'}</span>
      <div class="ai-message-content">${renderContent(content)}</div>
    `;

    if(role === 'assistant'){
      const speakBtn = document.createElement('button');
      speakBtn.className = 'ai-speak-btn';
      speakBtn.title = 'Read aloud';
      speakBtn.innerHTML = '<i class="fa-solid fa-volume-high"></i>';
      speakBtn.addEventListener('click', () => {
        const contentEl = bubble.querySelector('.ai-message-content');
        toggleSpeak(speakBtn, contentEl.dataset.rawText ?? '');
      });
      bubble.appendChild(speakBtn);
    }

    messagesEl.appendChild(bubble);
    scrollToBottom();

    const contentEl = bubble.querySelector('.ai-message-content');
    contentEl.dataset.rawText = content; // kept in sync by updates below; used for TTS
    return contentEl;
  }

  /* ---------- text-to-speech ---------- */
  // Uses the browser's built-in speechSynthesis — no API key, no
  // internet needed, works offline same as the rest of this app.
  // Strips code blocks/inline code/markdown noise first so the voice
  // only reads the actual prose, not raw syntax or symbols.

  let currentUtterance = null;
  let currentSpeakBtn = null;
  let availableVoices = [];

  // The voice list is only populated asynchronously on most platforms
  // (it fires 'voiceschanged' once the OS has handed them over), and
  // only shows voices/languages actually installed on this machine —
  // e.g. Hindi only appears here if a Hindi TTS voice pack is installed
  // in Windows Settings > Time & Language > Speech.
  function loadVoices(){
    availableVoices = window.speechSynthesis.getVoices();
    if(availableVoices.length) populateVoiceSelect();
  }

  function populateVoiceSelect(){
    if(!voiceSelect) return;
    const previousValue = voiceSelect.value;
    voiceSelect.innerHTML = '';

    availableVoices.forEach((voice, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `${voice.name} (${voice.lang})`;
      voiceSelect.appendChild(opt);
    });

    // Try to restore the user's previous choice across a voice-list
    // refresh; otherwise just leave the browser's default selected.
    if(previousValue && Number(previousValue) < availableVoices.length){
      voiceSelect.value = previousValue;
    }
  }

  function getSelectedVoice(){
    if(!voiceSelect || voiceSelect.value === '') return null;
    return availableVoices[Number(voiceSelect.value)] || null;
  }

  function stripForSpeech(raw){
    let text = raw || '';
    text = text.replace(/```[\s\S]*?```/g, ' '); // fenced code blocks — gone entirely
    text = text.replace(/`[^`]+`/g, ' ');        // inline code — gone entirely
    text = text.replace(/[*_#>~-]/g, ' ');        // leftover markdown punctuation
    text = text.replace(/\s+/g, ' ').trim();
    return text;
  }

  function stopSpeaking(){
    window.speechSynthesis.cancel();
    if(currentSpeakBtn){
      currentSpeakBtn.classList.remove('speaking');
      currentSpeakBtn.innerHTML = '<i class="fa-solid fa-volume-high"></i>';
    }
    currentUtterance = null;
    currentSpeakBtn = null;
  }

  function toggleSpeak(btn, rawText){
    // Clicking the same button that's currently speaking stops it.
    if(currentSpeakBtn === btn){
      stopSpeaking();
      return;
    }

    stopSpeaking(); // only one message speaks at a time

    const text = stripForSpeech(rawText);
    if(!text){
      showToast('Nothing to read aloud — this message has no plain text.', 'fa-solid fa-volume-xmark');
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    const voice = getSelectedVoice();
    if(voice){
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    utterance.onend = stopSpeaking;
    utterance.onerror = stopSpeaking;

    currentUtterance = utterance;
    currentSpeakBtn = btn;
    btn.classList.add('speaking');
    btn.innerHTML = '<i class="fa-solid fa-stop"></i>';

    window.speechSynthesis.speak(utterance);
  }

  function addErrorBubble(message){
    clearEmptyState();
    const el = document.createElement('div');
    el.className = 'ai-error-message';
    el.textContent = message;
    messagesEl.appendChild(el);
    scrollToBottom();
  }

  // Small inline status row shown while a tool is running, e.g.
  // "Running write_file(src/app.js)..." — removed once the result lands.
  function addToolStatusRow(label){
    clearEmptyState();
    const row = document.createElement('div');
    row.className = 'ai-tool-status';
    row.innerHTML = `<i class="fa-solid fa-gear fa-spin"></i><span>${label}</span>`;
    messagesEl.appendChild(row);
    scrollToBottom();
    return row;
  }

  function setGenerating(state){
    isGenerating = state;
    sendBtn.classList.toggle('disabled', state);
    stopBtn.style.display = state ? 'flex' : 'none';
    sendBtn.style.display = state ? 'none' : 'flex';
  }

  /* ---------- confirmation dialog for destructive tools ---------- */
  // Wired into AiManager so delete_file pauses for user approval.
  // Simple inline confirm row with Allow/Deny buttons — avoids pulling
  // in a separate modal component for a single yes/no prompt.
  function confirmDialog(message){
    return new Promise((resolve) => {
      clearEmptyState();
      const row = document.createElement('div');
      row.className = 'ai-confirm-row';
      row.innerHTML = `
        <span class="ai-confirm-text">${renderContent(message)}</span>
        <div class="ai-confirm-actions">
          <button class="ai-confirm-btn ai-confirm-allow">Allow</button>
          <button class="ai-confirm-btn ai-confirm-deny">Deny</button>
        </div>
      `;
      messagesEl.appendChild(row);
      scrollToBottom();

      row.querySelector('.ai-confirm-allow').addEventListener('click', () => {
        row.remove();
        resolve(true);
      });
      row.querySelector('.ai-confirm-deny').addEventListener('click', () => {
        row.remove();
        resolve(false);
      });
    });
  }

  /* ---------- sending / agent loop ---------- */

  async function sendMessage(){
    const text = inputEl.value.trim();
    if(!text || isGenerating) return;

    if(history.length === 0){
      history.push({ role: 'system', content: buildSystemPrompt() });
    }

    history.push({ role: 'user', content: text });
    addMessageBubble('user', text);

    inputEl.value = '';
    autoGrowInput();

    setGenerating(true);
    agentStep = 0;
    lastToolSignature = null;
    await runAgentStep();
  }

  function buildSystemPrompt(){
    return [
      'You are an AI coding assistant embedded inside the VecoZip code editor.',
      'You can use tools to read, write, create, rename, and delete files in the user\'s currently open project, and to list the project\'s folder structure.',
      'When you need to use a tool, call it using the tool-calling mechanism.',
      'If your runtime does not support that, respond with ONLY a single raw JSON object and nothing else — no explanation, no markdown fence — in this exact shape: {"name": "tool_name", "arguments": {...}}.',
      'Never describe a tool call in prose and never mix prose with a JSON tool call in the same message.',

      'CRITICAL WORKFLOW RULE: if the user asks you to write, create, add, fix, update, or save any code to a file (e.g. "write a login function in auth.js", "add this to app.js", "create a script that..."), you MUST call create_file or write_file directly with the COMPLETE code as the content argument. Do NOT show the code as a chat message first and wait for the user to ask you to save it — generate the code once and put it straight into the tool call.',
      'Only show code as plain chat text (without calling a tool) when the user is explicitly asking a question about code, asking for an example/explanation, or has NOT mentioned a file, project, or saving anything.',
      'When you do write code into a file via a tool, the content argument must be the ENTIRE file from start to finish — every import, every function, every closing brace. Never write a partial file, a snippet, or a placeholder like "// rest of code here". If you are editing an existing file, read_file first, then send back the full file with your changes merged in, not just the changed lines.',
      'If the user says something like "put that in the file" or "save it" referring to code you already wrote earlier in this conversation, reuse that exact code in the tool call — do not regenerate a new, different, or shorter version.',

      'Always call get_codebase_summary first for any general question about the project (what it does, where something is handled, what files exist) — it\'s a pre-built overview and much faster than reading every file. Fall back to list_project_tree and read_file only when the summary doesn\'t have what you need. Note the summary was built when the project was first opened and may be slightly out of date if files changed since — always read_file before editing anything, never trust the summary alone for exact current content.',
      'Use read_file before write_file when editing an existing file, so you don\'t overwrite content you haven\'t seen.',
      'You can run one-shot terminal commands with run_command (e.g. npm install, npm test, git status, node script.js). Never use run_command for long-running or interactive processes like dev servers or "npm start" — they will time out; tell the user to run those manually in the terminal panel instead.',
      'You have a web_search tool for anything current or outside your training data — live prices (like Bitcoin), news, current events, documentation, error messages you don\'t recognize, etc. You have no internet access on your own, so when asked about something current, call web_search instead of saying you can\'t access the internet or guessing an outdated answer.',
      'CRITICAL: if the user asks you to install a package, set up dependencies, or run/execute a script or command (e.g. "install pygame", "run game.py", "execute this script", "and install anything needed"), you MUST call run_command yourself right then and actually do it. Do NOT reply with instructions telling the user to open a terminal and type the command themselves — that defeats the purpose of having this tool, and is the WRONG answer even if it feels safer or more honest. Only tell the user to run something manually if it is a long-running/interactive process (a dev server, a GUI app that waits for input, a watcher) that run_command cannot handle because it would time out.',
      'You DO have the ability to run terminal commands via the run_command tool — never say "I don\'t have the capability to run commands" or "I can\'t execute commands directly", because that is false. If you are unsure whether a command will work, call run_command and find out rather than assuming you can\'t.',
      'Exception: a script that opens its own GUI window (e.g. a Python script using tkinter/pygame that stays open waiting for the user) will time out if run through run_command, because run_command expects the process to finish and exit. For those, still try run_command first if asked — but if it times out, explain that this particular script needs a visible window and ask the user to run it from the terminal panel so they can see and interact with it, since the AI\'s own command runner is hidden/headless and not meant for interactive GUI apps.',
      'All file paths are relative to the project root.',
      'If no project is open, tools will return an error telling you so — relay that to the user instead of guessing file contents.',
      'For simple greetings or casual conversation that has nothing to do with code, files, or current information, just reply naturally and briefly — do not call any tool.',
      'Never invent facts, statistics, company names, or events you are not certain about. If you do not actually know something and it is not something a tool can look up, say so plainly instead of guessing or making up a plausible-sounding answer.',
      'Never output template placeholders like [your name] or [insert X] in your replies — if you don\'t have a real value, rephrase the sentence so none is needed.',
      'Keep your final answers concise and focused on what changed.'
    ].join(' ');
  }

  // One round-trip to Ollama. If the model responds with tool_calls,
  // executes them and recurses; otherwise the streamed text is the
  // final answer and the loop ends.
  async function runAgentStep(){
    if(agentStep >= MAX_AGENT_STEPS){
      addErrorBubble('Stopped after too many tool-call steps — the AI may be stuck in a loop. Try rephrasing your request.');
      setGenerating(false);
      return;
    }
    agentStep++;

    const requestId = genRequestId();
    currentRequestId = requestId;
    activeAssistantContent = '';
    pendingToolCalls = null;
    activeAssistantBubble = addMessageBubble('assistant', '');
    setBubbleContent(activeAssistantBubble, '', '<span class="ai-streaming-cursor"></span>');

    const selectedModel = modelSelect.value || undefined;

    await window.vecozip.ai.send(requestId, history, selectedModel, AiManager.TOOL_SCHEMA);
    // Resolution happens in handleDone()/handleError(), which call
    // back into continueAfterStep() to keep the agent loop going.
  }

  async function continueAfterStep(){
    // Smaller models (like qwen2.5-coder:7b) don't always use Ollama's
    // structured tool_calls field reliably — sometimes they just print
    // {"name": "...", "arguments": {...}} as plain text instead. If we
    // got no real tool_calls but the content looks exactly like that,
    // treat it as one rather than showing raw JSON to the user.
    if(!pendingToolCalls || !pendingToolCalls.length){
      const fallback = tryParseFallbackToolCall(activeAssistantContent);
      if(fallback) pendingToolCalls = [fallback];
    }

    if(pendingToolCalls && pendingToolCalls.length){
      // Loop guard: if the model calls the exact same tool with the
      // exact same arguments as last time, it's stuck — stop here
      // instead of burning through MAX_AGENT_STEPS doing nothing new.
      const signature = pendingToolCalls
        .map(c => `${c.function?.name}:${JSON.stringify(c.function?.arguments)}`)
        .join('|');

      if(signature === lastToolSignature){
        if(activeAssistantBubble) activeAssistantBubble.closest('.ai-message')?.remove();
        addErrorBubble('The AI tried to repeat the same action again, so I stopped it here. The previous result is above — try asking a follow-up question instead.');
        activeAssistantBubble = null;
        currentRequestId = null;
        setGenerating(false);
        return;
      }
      lastToolSignature = signature;

      // Record the assistant's tool-call turn in history (content may be empty).
      history.push({
        role: 'assistant',
        content: activeAssistantContent || '',
        tool_calls: pendingToolCalls
      });

      // Assistant bubble for a pure tool-call turn is just noise if empty — drop it.
      if(!activeAssistantContent.trim() && activeAssistantBubble){
        activeAssistantBubble.closest('.ai-message')?.remove();
      } else if(activeAssistantBubble){
        setBubbleContent(activeAssistantBubble, activeAssistantContent, renderContent(activeAssistantContent));
      }

      for(const call of pendingToolCalls){
        const name = call.function?.name;
        let args = call.function?.arguments;
        if(typeof args === 'string'){
          try{ args = JSON.parse(args); }catch(e){ args = {}; }
        }

        const statusRow = addToolStatusRow(`Running ${name}(${summarizeArgs(args)})...`);
        const result = await AiManager.executeTool(name, args);
        statusRow.remove();

        // qwen2.5-coder:7b (and other small models) tend to ignore or
        // misread Ollama's structured `role: 'tool'` messages and just
        // repeat the same call forever. Feeding the result back as an
        // explicit, instruction-bearing user message is far more
        // reliable: it's unambiguous plain text the model actually reads.
        history.push({
          role: 'user',
          content: `Tool result for ${name}: ${JSON.stringify(result)}\n\nThis tool has already run — do not call it again with the same arguments. Use this result to either call a different tool you still need, or give your final answer in plain text now.`
        });
      }

      activeAssistantBubble = null;
      currentRequestId = null;
      await runAgentStep(); // let the model see the tool results and respond
      return;
    }

    // No tool calls — this was the final answer.
    if(activeAssistantContent){
      history.push({ role: 'assistant', content: activeAssistantContent });
    }
    activeAssistantBubble = null;
    currentRequestId = null;
    setGenerating(false);
  }

  function summarizeArgs(args){
    if(!args) return '';
    if(args.path) return args.path;
    if(args.command) return args.command;
    return Object.values(args).slice(0, 1).join(', ');
  }

  // Detects a tool-call shaped JSON object anywhere in the model's
  // text content (optionally wrapped in a ```json fence, or with extra
  // chatter before/after it) and converts it into the same shape
  // Ollama's real tool_calls field uses. Returns null if nothing in
  // the content looks like a tool call — i.e. it's a normal answer
  // and should be left alone.
  function tryParseFallbackToolCall(content){
    if(!content) return null;
    let trimmed = content.trim();

    // Strip a single ```json ... ``` or ``` ... ``` fence if the whole
    // message is just that.
    const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
    if(fenceMatch) trimmed = fenceMatch[1].trim();

    // Find a JSON object anywhere in the text (model sometimes adds
    // chatter before/after it) by locating the first { and matching
    // brace depth to find its matching close.
    const start = trimmed.indexOf('{');
    if(start === -1) return null;

    let depth = 0;
    let end = -1;
    for(let i = start; i < trimmed.length; i++){
      if(trimmed[i] === '{') depth++;
      if(trimmed[i] === '}'){
        depth--;
        if(depth === 0){ end = i; break; }
      }
    }
    if(end === -1) return null;

    let parsed;
    try{
      parsed = JSON.parse(trimmed.slice(start, end + 1));
    }catch(e){
      return null;
    }

    const name = parsed.name || parsed.tool || parsed.function?.name;
    const args = parsed.arguments || parsed.parameters || parsed.function?.arguments || {};

    if(!name || !AiManager.TOOL_SCHEMA.some(t => t.function.name === name)) return null;

    return {
      function: { name, arguments: args }
    };
  }

  function stopGenerating(){
    if(currentRequestId){
      window.vecozip.ai.stop(currentRequestId);
    }
  }

  function handleChunk({ requestId, content }){
    if(requestId !== currentRequestId || !activeAssistantBubble) return;
    activeAssistantContent += content;
    setBubbleContent(
      activeAssistantBubble,
      activeAssistantContent,
      renderContent(activeAssistantContent) + '<span class="ai-streaming-cursor"></span>'
    );
    scrollToBottom();
  }

  function handleToolCalls({ requestId, toolCalls }){
    if(requestId !== currentRequestId) return;
    pendingToolCalls = toolCalls;
  }

  function handleDone({ requestId }){
    if(requestId !== currentRequestId) return;
    continueAfterStep();
  }

  function handleError({ requestId, message, aborted }){
    if(requestId !== currentRequestId) return;

    if(activeAssistantBubble && activeAssistantContent){
      setBubbleContent(activeAssistantBubble, activeAssistantContent, renderContent(activeAssistantContent));
      history.push({ role: 'assistant', content: activeAssistantContent });
    } else if(activeAssistantBubble){
      activeAssistantBubble.closest('.ai-message')?.remove();
    }

    if(!aborted){
      addErrorBubble(message);
      showToast(message, 'fa-solid fa-triangle-exclamation');
    }

    activeAssistantBubble = null;
    currentRequestId = null;
    setGenerating(false);
  }

  /* ---------- input box ---------- */

  function autoGrowInput(){
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 140) + 'px';
  }

  /* ---------- panel visibility ---------- */

  function show(){
    isOpen = true;
    panelEl.classList.add('visible');
    if(resizerEl) resizerEl.style.display = 'block';
    aiActivityIcon?.classList.add('active');
    inputEl.focus();
  }

  function hide(){
    isOpen = false;
    panelEl.classList.remove('visible');
    if(resizerEl) resizerEl.style.display = 'none';
    aiActivityIcon?.classList.remove('active');
  }

  function toggle(){
    isOpen ? hide() : show();
  }

  function clearChat(){
    if(isGenerating) stopGenerating();
    stopSpeaking();
    history = [];
    messagesEl.innerHTML = '';
    const empty = document.createElement('div');
    empty.className = 'ai-empty-state';
    empty.id = 'aiEmptyState';
    empty.innerHTML = `
      <i class="fa-solid fa-robot"></i>
      <p>Ask the local model anything about your code.</p>
      <span class="ai-empty-hint">Powered by Ollama — runs fully offline.</span>
    `;
    messagesEl.appendChild(empty);
  }

  async function loadModels(){
    const { success, models } = await window.vecozip.ai.listModels();
    modelSelect.innerHTML = '';

    if(!success || models.length === 0){
      const opt = document.createElement('option');
      opt.textContent = 'qwen2.5-coder:7b';
      modelSelect.appendChild(opt);
      return;
    }

    models.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      modelSelect.appendChild(opt);
    });

    const preferred = models.find(m => m.includes('qwen2.5-coder'));
    if(preferred) modelSelect.value = preferred;
  }

  /* ---------- indexing lock ---------- */
  // While CodebaseIndexer is running for a freshly-imported project,
  // the chat input is disabled so the user can't start asking
  // questions about a codebase the AI doesn't have an overview of yet
  // (and so indexing's own one-off model requests don't collide with
  // a live chat generation). main.js calls this when indexing starts/stops.

  function setIndexingLocked(locked, message){
    inputEl.disabled = locked;
    sendBtn.classList.toggle('disabled', locked);
    inputEl.placeholder = locked
      ? (message || 'Indexing project files, please wait...')
      : 'Ask Qwen Coder...';
  }

  /* ---------- init ---------- */

  function init(){
    if(resizerEl) resizerEl.style.display = 'none'; // hidden until panel opens

    AiManager.setConfirmHandler(confirmDialog);

    sendBtn.addEventListener('click', sendMessage);
    stopBtn.addEventListener('click', stopGenerating);
    closeBtn.addEventListener('click', hide);
    clearBtn.addEventListener('click', clearChat);
    aiActivityIcon?.addEventListener('click', toggle);

    inputEl.addEventListener('input', autoGrowInput);
    inputEl.addEventListener('keydown', (e) => {
      if(e.key === 'Enter' && !e.shiftKey){
        e.preventDefault();
        sendMessage();
      }
    });

    window.vecozip.ai.onChunk(handleChunk);
    window.vecozip.ai.onToolCalls(handleToolCalls);
    window.vecozip.ai.onDone(handleDone);
    window.vecozip.ai.onError(handleError);

    loadModels();

    // Voices often aren't available the instant the page loads — most
    // platforms fire 'voiceschanged' once the OS has handed them over.
    // Call loadVoices() now too in case they're already there.
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
  }

  return { init, show, hide, toggle, clearChat, setIndexingLocked };
})();