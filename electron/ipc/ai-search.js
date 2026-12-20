/* electron/ipc/ai-search.js
   Gives the AI a way to search the web for current information (prices,
   news, anything past its training data / outside the project) — the
   local Ollama model has no internet access on its own, so this is the
   bridge.

   Uses DuckDuckGo's HTML results page (html.duckduckgo.com) rather than
   a paid search API: no API key, no signup, works immediately. This is
   NOT an official/documented API — it's lightly parsing their public
   HTML results page, the same content you'd see visiting the site
   directly without JS. That makes it a reasonable fit for a local,
   personal tool like this, but it does mean parsing could break if
   DuckDuckGo changes their markup; the regex below targets the result
   snippet/link/title containers specifically rather than depending on
   page layout, to be somewhat resilient to small markup tweaks.
*/

const { ipcMain } = require('electron');

const MAX_RESULTS = 5;

function stripHtmlTags(html){
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

// DuckDuckGo's lite HTML results wrap each result in a block containing
// DuckDuckGo's HTML results wrap each result in a block containing a
// result__a (title+link) and result__snippet. We match those two pieces
// per result rather than parsing the whole DOM, and split on the more
// generic 'class="result' marker (rather than the full results_links
// class string) since DDG sometimes adds extra modifier classes
// (result results_links_deep, result--ad, etc) that a stricter match
// would miss entirely.
function parseResults(html){
  const results = [];

  const resultBlocks = html.split(/<div[^>]*class="result\b/).slice(1);

  for(const block of resultBlocks){
    if(results.length >= MAX_RESULTS) break;

    const titleMatch =
      block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/) ||
      block.match(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);

    const snippetMatch =
      block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/) ||
      block.match(/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/);

    if(!titleMatch) continue;

    let url = titleMatch[1];
    // DDG wraps result URLs in a redirect like //duckduckgo.com/l/?uddg=<encoded>
    const uddgMatch = url.match(/uddg=([^&]+)/);
    if(uddgMatch){
      try{ url = decodeURIComponent(uddgMatch[1]); }catch(e){ /* keep as-is */ }
    }

    const title = stripHtmlTags(titleMatch[2]);
    if(!title) continue; // skip ad/empty blocks that happen to match loosely

    results.push({
      title,
      url,
      snippet: snippetMatch ? stripHtmlTags(snippetMatch[1]) : ''
    });
  }

  return results;
}

function registerAiSearchIpc(){

  ipcMain.handle('ai-web-search', async (_event, { query }) => {
    if(!query || !query.trim()){
      return { error: 'No search query provided.' };
    }

    try{
      const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const response = await fetch(url, {
        headers: {
          // A plain Node/Electron UA gets blocked more often than a
          // normal browser UA on some search endpoints.
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
        }
      });

      if(!response.ok){
        return { error: `Search request failed with status ${response.status}.` };
      }

      const html = await response.text();
      const results = parseResults(html);

      if(results.length === 0){
        return { query, results: [], note: 'No results parsed — the query may have returned nothing, or DuckDuckGo\'s page layout may have changed.' };
      }

      return { query, results };

    }catch(err){
      return { error: `Web search failed: ${err.message}. Check your internet connection.` };
    }
  });
}

module.exports = { registerAiSearchIpc };