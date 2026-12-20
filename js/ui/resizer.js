export function initResizer(){
  const resizer = document.getElementById('sidebarResizer');
  const sidebar = document.getElementById('sidebar');
  let resizing = false;

  resizer.addEventListener('mousedown', (e) => {
    resizing = true;
    document.body.style.cursor = 'col-resize';
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if(!resizing) return;
    const activityBarWidth = 48;
    let newWidth = e.clientX - activityBarWidth;
    newWidth = Math.max(170, Math.min(500, newWidth));
    sidebar.style.width = newWidth + 'px';
  });

  document.addEventListener('mouseup', () => {
    if(resizing){
      resizing = false;
      document.body.style.cursor = '';
    }
  });

  initTerminalPanelResizer();
  initAiPanelResizer();
}

/* Independent vertical resizer for the bottom terminal panel.
   Dragging up/down changes the panel's height (not its width, and not
   tied to the sidebar resizer above). Dispatches a 'terminal-panel-resized'
   event afterwards so the terminal UI (xterm) can re-fit itself. */
function initTerminalPanelResizer(){
  const resizer = document.getElementById('terminalPanelResizer');
  const panel = document.getElementById('terminalPanel');
  if(!resizer || !panel) return;

  let resizing = false;

  resizer.addEventListener('mousedown', (e) => {
    resizing = true;
    document.body.style.cursor = 'row-resize';
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if(!resizing) return;
    const editorArea = panel.parentElement; // .editor-area
    const editorAreaRect = editorArea.getBoundingClientRect();
    let newHeight = editorAreaRect.bottom - e.clientY;
    newHeight = Math.max(120, Math.min(editorAreaRect.height - 120, newHeight));
    panel.style.height = newHeight + 'px';
    window.dispatchEvent(new CustomEvent('terminal-panel-resized'));
  });

  document.addEventListener('mouseup', () => {
    if(resizing){
      resizing = false;
      document.body.style.cursor = '';
    }
  });
}

/* Independent horizontal resizer for the right-side AI panel. Dragging
   left/right changes the panel's width — same idea as the left sidebar
   resizer above, just measuring from the opposite edge of the window. */
function initAiPanelResizer(){
  const resizer = document.getElementById('aiPanelResizer');
  const panel = document.getElementById('aiPanel');
  if(!resizer || !panel) return;

  let resizing = false;

  resizer.addEventListener('mousedown', (e) => {
    resizing = true;
    document.body.style.cursor = 'col-resize';
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if(!resizing) return;
    let newWidth = window.innerWidth - e.clientX;
    newWidth = Math.max(240, Math.min(560, newWidth));
    panel.style.width = newWidth + 'px';
  });

  document.addEventListener('mouseup', () => {
    if(resizing){
      resizing = false;
      document.body.style.cursor = '';
    }
  });
}