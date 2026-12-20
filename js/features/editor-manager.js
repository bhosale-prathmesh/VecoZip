export const EditorManager = (() => {
  const welcomeEl = document.getElementById('welcomeScreen');
  const codeEditorEl = document.getElementById('codeEditor');
  const gutterEl = document.getElementById('gutter');
  const gutterInnerEl = document.getElementById('gutterInner');
  const codeAreaEl = document.getElementById('codeArea');
  const codeInputEl = document.getElementById('codeInput');
  const currentLineBarEl = document.getElementById('currentLineBar');
  const langModeStatus = document.getElementById('langModeStatus');
  const lineColStatus = document.getElementById('lineColStatus');

  let currentFileId = null;
  let currentLanguage = 'plaintext';
  let onChangeCallback = null;
  let highlightTimer = null;

  function escapeHtml(str){
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /* Tokenizes a single line of HTML into {type, text} chunks by
     scanning the RAW source once. This avoids the classic bug of
     chaining regex .replace() calls, where each later replace can
     accidentally match text that an earlier replace already inserted
     (e.g. matching the word `class` inside a <span class="tok-tag">
     wrapper that the highlighter itself just generated). */
  function tokenizeHtml(line){
    const tokens = [];
    let i = 0;
    const n = line.length;

    while(i < n){
      // Comment: <!-- ... -->
      if(line.startsWith('<!--', i)){
        let end = line.indexOf('-->', i + 4);
        end = end === -1 ? n : end + 3;
        tokens.push({type:'comment', text:line.slice(i, end)});
        i = end;
        continue;
      }

      // Tag open/close: < or </ followed by a tag name, then attributes until >
      if(line[i] === '<'){
        let j = i + 1;
        if(line[j] === '/') j++;
        const tagStart = j;
        while(j < n && /[a-zA-Z0-9-]/.test(line[j])) j++;
        if(j > tagStart){
          // emit the leading < or </
          tokens.push({type:'punct', text:line.slice(i, tagStart)});
          // emit the tag name
          tokens.push({type:'tag', text:line.slice(tagStart, j)});
          i = j;

          // now consume attributes up to (not including) the closing > or />
          while(i < n && line[i] !== '>'){
            // attribute name
            if(/[a-zA-Z-]/.test(line[i])){
              let k = i;
              while(k < n && /[a-zA-Z0-9-]/.test(line[k])) k++;
              const attrName = line.slice(i, k);
              // is this followed (allowing spaces) by = " ... " ?
              let m = k;
              while(m < n && line[m] === ' ') m++;
              if(line[m] === '='){
                tokens.push({type:'attr', text:attrName});
                tokens.push({type:'punct', text:line.slice(k, m+1)});
                i = m + 1;
                // skip optional spaces before quote
                let q = i;
                while(q < n && line[q] === ' ') q++;
                const quoteChar = line[q];
                if(quoteChar === '"' || quoteChar === "'"){
                  let end = line.indexOf(quoteChar, q + 1);
                  end = end === -1 ? n : end + 1;
                  tokens.push({type:'punct', text:line.slice(i, q)});
                  tokens.push({type:'string', text:line.slice(q, end)});
                  i = end;
                } else {
                  i = q;
                }
              } else {
                tokens.push({type:'plain', text:attrName});
                i = k;
              }
            } else {
              tokens.push({type:'plain', text:line[i]});
              i++;
            }
          }
          if(line[i] === '>'){
            tokens.push({type:'punct', text:'>'});
            i++;
          }
          continue;
        }
      }

      // default: consume a run of plain text up to the next '<'
      let j = i;
      while(j < n && line[j] !== '<') j++;
      if(j === i) j++; // safety: always advance
      tokens.push({type:'plain', text:line.slice(i, j)});
      i = j;
    }

    return tokens;
  }

  function tokenizeCss(line){
    const tokens = [];
    let i = 0;
    const n = line.length;

    while(i < n){
      if(line.startsWith('/*', i)){
        let end = line.indexOf('*/', i + 2);
        end = end === -1 ? n : end + 2;
        tokens.push({type:'comment', text:line.slice(i, end)});
        i = end;
        continue;
      }
      if(line[i] === '"' || line[i] === "'"){
        const q = line[i];
        let end = line.indexOf(q, i + 1);
        end = end === -1 ? n : end + 1;
        tokens.push({type:'string', text:line.slice(i, end)});
        i = end;
        continue;
      }
      if(/[.#]?[a-zA-Z0-9_-]/.test(line[i])){
        let j = i;
        while(j < n && /[.#a-zA-Z0-9_-]/.test(line[j])) j++;
        const word = line.slice(i, j);
        // peek ahead (skipping spaces) to see if this is a selector (-> {) or a property (-> :)
        let k = j;
        while(k < n && line[k] === ' ') k++;
        if(line[k] === '{'){
          tokens.push({type:'selector', text:word});
        } else if(line[k] === ':'){
          tokens.push({type:'prop', text:word});
        } else {
          tokens.push({type:'plain', text:word});
        }
        i = j;
        continue;
      }
      tokens.push({type:'plain', text:line[i]});
      i++;
    }

    return tokens;
  }

  const JS_KEYWORDS = new Set(['const','let','var','function','return','if','else','for','while','new','document','console','true','false','null','undefined','class','extends','import','export','default','this','typeof','of','in','async','await','try','catch']);

  function tokenizeJs(line){
    const tokens = [];
    let i = 0;
    const n = line.length;

    while(i < n){
      if(line.startsWith('//', i)){
        tokens.push({type:'comment', text:line.slice(i)});
        i = n;
        continue;
      }
      if(line[i] === '"' || line[i] === "'"){
        const q = line[i];
        let end = i + 1;
        while(end < n && line[end] !== q){
          if(line[end] === '\\') end++;
          end++;
        }
        end = Math.min(end + 1, n);
        tokens.push({type:'string', text:line.slice(i, end)});
        i = end;
        continue;
      }
      if(/[0-9]/.test(line[i])){
        let j = i;
        while(j < n && /[0-9.]/.test(line[j])) j++;
        tokens.push({type:'number', text:line.slice(i, j)});
        i = j;
        continue;
      }
      if(/[a-zA-Z_$]/.test(line[i])){
        let j = i;
        while(j < n && /[a-zA-Z0-9_$]/.test(line[j])) j++;
        const word = line.slice(i, j);
        if(JS_KEYWORDS.has(word)){
          tokens.push({type:'keyword', text:word});
        } else if(line[j] === '('){
          tokens.push({type:'func', text:word});
        } else {
          tokens.push({type:'plain', text:word});
        }
        i = j;
        continue;
      }
      tokens.push({type:'plain', text:line[i]});
      i++;
    }

    return tokens;
  }

  const TOKEN_CLASS = {
    comment:'tok-comment', tag:'tok-tag', attr:'tok-attr', string:'tok-string',
    selector:'tok-selector', prop:'tok-prop', value:'tok-value',
    keyword:'tok-keyword', number:'tok-number', func:'tok-func'
  };

  function tokensToHtml(tokens){
    let html = '';
    for(const tok of tokens){
      const escaped = escapeHtml(tok.text);
      const cls = TOKEN_CLASS[tok.type];
      html += cls ? `<span class="${cls}">${escaped}</span>` : escaped;
    }
    return html;
  }

  function highlightLine(line, language){
    let tokens;
    if(language === 'html') tokens = tokenizeHtml(line);
    else if(language === 'css') tokens = tokenizeCss(line);
    else if(language === 'javascript') tokens = tokenizeJs(line);
    else tokens = [{type:'plain', text:line}];

    const html = tokensToHtml(tokens);
    return html.length ? html : '\u00A0';
  }

  function renderHighlight(content, language){
    const lines = content.split('\n');

    let gutterHtml = '';
    for(let i = 0; i < lines.length; i++){
      gutterHtml += `<div class="line-no" data-line="${i+1}">${i+1}</div>`;
    }
    gutterInnerEl.innerHTML = gutterHtml;

    let codeHtml = '';
    for(let i = 0; i < lines.length; i++){
      codeHtml += `<div class="code-line" data-line="${i+1}">${highlightLine(lines[i], language)}</div>`;
    }
    codeAreaEl.innerHTML = codeHtml;
  }

  function render(fileNode, onChange){
    currentFileId = fileNode.id;
    currentLanguage = fileNode.language;
    onChangeCallback = onChange || null;

    codeInputEl.value = fileNode.content;
    renderHighlight(fileNode.content, currentLanguage);

    langModeStatus.innerHTML = `<span>${labelForLanguage(currentLanguage)}</span>`;

    showEditor();
    codeInputEl.scrollTop = 0;
    codeInputEl.scrollLeft = 0;
    syncScroll();
    updateCursorInfo();
    codeInputEl.focus();
  }

  function labelForLanguage(lang){
    const map = {html:'HTML', css:'CSS', javascript:'JavaScript', json:'JSON', markdown:'Markdown', plaintext:'Plain Text'};
    return map[lang] || 'Plain Text';
  }

  function syncScroll(){
    const st = codeInputEl.scrollTop;
    const sl = codeInputEl.scrollLeft;
    codeAreaEl.style.top = (-st) + 'px';
    codeAreaEl.style.left = (-sl) + 'px';
    gutterInnerEl.style.top = (10 - st) + 'px';
  }

  function getCursorLineCol(){
    const pos = codeInputEl.selectionStart;
    const textBefore = codeInputEl.value.slice(0, pos);
    const linesBefore = textBefore.split('\n');
    const line = linesBefore.length;
    const col = linesBefore[linesBefore.length - 1].length + 1;
    return {line, col};
  }

  function updateCursorInfo(){
    const {line, col} = getCursorLineCol();
    updateLineCol(line, col);
    positionCurrentLineBar(line);
  }

  function positionCurrentLineBar(line){
    const top = 10 + (line - 1) * 21 - codeInputEl.scrollTop;
    currentLineBarEl.style.top = top + 'px';
    currentLineBarEl.style.display = (top < 0) ? 'none' : 'block';
  }

  function updateLineCol(line, col){
    lineColStatus.innerHTML = `<span>Ln ${line}, Col ${col}</span>`;
  }

  function scheduleHighlight(){
    if(highlightTimer) clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => {
      renderHighlight(codeInputEl.value, currentLanguage);
      syncScroll();
    }, 150);
  }

  function handleInput(){
    if(!currentFileId) return;
    const content = codeInputEl.value;
    if(onChangeCallback) onChangeCallback(currentFileId, content);
    scheduleHighlight();
    updateCursorInfo();
  }

  function showEditor(){
    welcomeEl.classList.remove('visible');
    codeEditorEl.classList.add('visible');
  }

  function showWelcome(){
    currentFileId = null;
    onChangeCallback = null;
    welcomeEl.classList.add('visible');
    codeEditorEl.classList.remove('visible');
    langModeStatus.innerHTML = `<span>Plain Text</span>`;
    updateLineCol(1, 1);
  }

  function getCurrentFileId(){ return currentFileId; }

  // wire up textarea events once
  codeInputEl.addEventListener('input', handleInput);
  codeInputEl.addEventListener('scroll', syncScroll);
  codeInputEl.addEventListener('click', updateCursorInfo);
  codeInputEl.addEventListener('keyup', updateCursorInfo);
  gutterEl.addEventListener('mousedown', (e) => {
    e.preventDefault();
    codeInputEl.focus();
  });
  codeInputEl.addEventListener('keydown', (e) => {
    if(e.key === 'Tab'){
      e.preventDefault();
      const start = codeInputEl.selectionStart;
      const end = codeInputEl.selectionEnd;
      const val = codeInputEl.value;
      codeInputEl.value = val.slice(0, start) + '  ' + val.slice(end);
      codeInputEl.selectionStart = codeInputEl.selectionEnd = start + 2;
      handleInput();
    }
  });

  return { render, showWelcome, showEditor, getCurrentFileId };
})();