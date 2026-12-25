/* Runs inside Gemini's own page (world: MAIN) and gives content.js the original text of an answer.
 *
 * Gemini draws diagrams and other special content in cards that a script cannot always read, and that
 * change without notice. The text they are made from is in the page's own data and behind its Copy buttons.
 *   "requests": the texts in the latest answers the page received.
 *   "copy":     while on, a Copy button that content.js presses hands its text over here, and the PC's
 *               real clipboard is left alone.
 * Nothing is sent anywhere, and nothing about the page's requests is changed.
 */
(() => {
  if (window.__MARGINMD_PAGE_SOURCE__) return;
  window.__MARGINMD_PAGE_SOURCE__ = true;

  // The older page, the newer page, and a third way that is in Google's code but was not seen in use.
  const ANSWER_URL = /StreamGenerate|\/graphql\/|:streamGenerate/;
  const KEEP = 6;
  const MAX_CHARS = 6_000_000;
  /** Functions that give what each of the latest requests has received so far. */
  const received = [];
  const keep = (read) => {
    received.push(read);
    if (received.length > KEEP) received.shift();
  };

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      if (ANSWER_URL.test(String(url))) {
        keep(() => (this.responseType === '' || this.responseType === 'text' ? this.responseText : ''));
      }
    } catch { /* Never disturb the page. */ }
    return open.call(this, method, url, ...rest);
  };

  const fetchPage = window.fetch;
  window.fetch = function (...args) {
    const answer = fetchPage.apply(this, args);
    try {
      if (ANSWER_URL.test(String(args[0]?.url || args[0]))) {
        let text = '';
        keep(() => text);
        answer.then(async (response) => {
          const reader = response.clone().body.getReader();
          const decoder = new TextDecoder();
          for (let part = await reader.read(); !part.done && text.length < MAX_CHARS; part = await reader.read()) {
            text += decoder.decode(part.value, { stream: true });
          }
        }).catch(() => {});
      }
    } catch { /* Never disturb the page. */ }
    return answer;
  };

  /** Every longer text in Google's nested lists. Lists are often stored as text inside other lists. */
  function collect(value, found, depth = 0) {
    if (depth > 40) return;
    if (typeof value === 'string') {
      if (/^\s*[[{]/.test(value)) {
        try {
          collect(JSON.parse(value), found, depth + 1);
          return;
        } catch { /* Ordinary text that begins with a bracket. */ }
      }
      if (value.length >= 20 && /\s/.test(value)) found.add(value);
    } else if (value && typeof value === 'object') {
      for (const item of Object.values(value)) collect(item, found, depth + 1);
    }
  }

  function textsOfRequests() {
    const found = new Set();
    for (const read of received) {
      let body = '';
      try { body = read() || ''; } catch { continue; }
      if (!body || body.length > MAX_CHARS) continue;
      // Every text in the reply, whichever way it is laid out and even while it is still arriving.
      for (const [literal] of body.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
        if (literal.length < 22) continue;
        try { collect(JSON.parse(literal), found); } catch { /* Not a complete text. */ }
      }
    }
    // An answer is sent again and again as it grows, so the longest texts are the complete ones.
    return [...found].sort((a, b) => b.length - a.length).slice(0, 60);
  }

  let copied = null;
  const take = (text) => {
    if (copied && typeof text === 'string' && text.trim()) copied.push(text);
  };
  const clipboard = window.Clipboard?.prototype;
  if (clipboard) {
    const { write, writeText } = clipboard;
    clipboard.writeText = function (text) {
      if (!copied) return writeText.call(this, text);
      take(String(text));
      return Promise.resolve();
    };
    clipboard.write = async function (items) {
      if (!copied) return write.call(this, items);
      for (const item of items) {
        if (item.types.includes('text/plain')) take(await (await item.getType('text/plain')).text());
      }
    };
  }
  const execCommand = Document.prototype.execCommand;
  Document.prototype.execCommand = function (command, ...rest) {
    if (!copied || String(command).toLowerCase() !== 'copy') return execCommand.call(this, command, ...rest);
    const field = this.activeElement;
    take(typeof field?.value === 'string' ? field.value : String(this.getSelection() || ''));
    return true;
  };

  document.addEventListener('marginmd-source-ask', (event) => {
    let detail = [];
    if (event.detail === 'requests') detail = textsOfRequests();
    else if (event.detail === 'copy-start') copied = [];
    else if (event.detail === 'copy-read') detail = copied || [];
    else if (event.detail === 'copy-end') copied = null;
    document.dispatchEvent(new CustomEvent('marginmd-source-answer', { detail: JSON.stringify(detail) }));
  });
})();
