export function initStatusBar() {
  document.querySelectorAll('.status-item').forEach(item => {
    item.style.cursor = 'default';
  });

  const actionBtn = document.getElementById('indexingStopBtn');
  if(actionBtn){
    actionBtn.addEventListener('click', () => {
      if(actionBtn.dataset.mode === 'resume'){
        window.dispatchEvent(new CustomEvent('codebase-indexing-resume-requested'));
      } else {
        window.dispatchEvent(new CustomEvent('codebase-indexing-stop-requested'));
      }
    });
  }
}

/* ---------- codebase indexing progress (bottom status bar) ---------- */
// A dedicated status-bar segment, hidden by default, with three states:
//  - running:  "Indexing X/Y (NN%) — file.js" + a stop (pause) button
//  - resumable: "Indexing paused — X/Y files done" + a resume (play) button
//  - hidden:   indexing finished, or nothing to show
// main.js drives which state is shown via the functions below.

export function showIndexingProgress(current, total, fileName){
  const container = document.getElementById('indexingStatus');
  const label = document.getElementById('indexingLabel');
  const icon = document.getElementById('indexingIcon');
  const actionBtn = document.getElementById('indexingStopBtn');
  if(!container || !label) return;

  const percent = total > 0 ? Math.round((current / total) * 100) : 0;
  label.textContent = `Indexing ${current}/${total} (${percent}%) — ${fileName}`;
  if(icon) icon.className = 'fa-solid fa-spinner fa-spin';
  if(actionBtn){
    actionBtn.dataset.mode = 'stop';
    actionBtn.title = 'Pause indexing';
    actionBtn.innerHTML = '<i class="fa-solid fa-pause"></i>';
  }
  container.style.display = 'flex';
}

// Shown when indexing is paused (mid-project) and can be picked back up
// — either right after the user clicks the pause button, or on app
// startup when a partial index is detected for the currently open project.
export function showIndexingResumable(completed, total){
  const container = document.getElementById('indexingStatus');
  const label = document.getElementById('indexingLabel');
  const icon = document.getElementById('indexingIcon');
  const actionBtn = document.getElementById('indexingStopBtn');
  if(!container || !label) return;

  label.textContent = `Indexing paused — ${completed}/${total} files done`;
  if(icon) icon.className = 'fa-solid fa-circle-pause';
  if(actionBtn){
    actionBtn.dataset.mode = 'resume';
    actionBtn.title = 'Resume indexing';
    actionBtn.innerHTML = '<i class="fa-solid fa-play"></i>';
  }
  container.style.display = 'flex';
}

export function hideIndexingProgress(){
  const container = document.getElementById('indexingStatus');
  if(container) container.style.display = 'none';
}