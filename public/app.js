const thread = document.getElementById('thread');
const form = document.getElementById('form');
const input = document.getElementById('input');
const sendBtn = document.getElementById('send');
const newChatBtn = document.getElementById('newChat');
const attachBtn = document.getElementById('attachBtn');
const fileInput = document.getElementById('fileInput');
const attachStrip = document.getElementById('attachStrip');

let messages = []; // {role, content}
let busy = false;
let mode = 'balanced';
let attachments = []; // {kind:'image'|'text', name, dataUrl?, text?, mime}

// [[IMAGE: ...]] = fresh text-to-image.  [[EDIT: ...]] = image-to-image edit of
// the most recent generated picture (so it's refined, not lost & recreated).
const IMAGE_MARKER = /\[\[IMAGE:\s*([\s\S]*?)\]\]/g;
const EDIT_MARKER = /\[\[EDIT:\s*([\s\S]*?)\]\]/g;
const ANY_IMAGE_MARKER = /\[\[(IMAGE|EDIT):\s*([\s\S]*?)\]\]/g;

// Raw (provider-hosted) URL of the last image we generated this chat. Fed back
// into the image API as the starting point for [[EDIT: ...]] markers.
let lastGeneratedImageUrl = null;

// --- credits ---------------------------------------------------------------
const creditsEl = document.getElementById('credits');
const creditsVal = document.getElementById('creditsVal');
window.setCredits = function (n) {
  if (typeof n !== 'number') return;
  creditsVal.textContent = n;
  creditsEl.classList.toggle('low', n < 200);
};
async function refreshCredits() {
  try {
    const r = await fetch('/api/credits');
    const j = await r.json();
    window.setCredits(j.credits);
  } catch { /* ignore */ }
}
refreshCredits();

// --- limited mode / site access key ----------------------------------------
// When the site is "limited", the chat & tools require a valid API key (sent as
// the x-fa-key header). The user pastes/generates one in the 🔑 API panel.
const limitedBanner = document.getElementById('limitedBanner');
let siteKey = localStorage.getItem('fa_site_key') || '';
let limited = false;
let keyValid = false;

// Attach the site key to outgoing requests so gated endpoints accept them.
function authHeaders(base = {}) { return siteKey ? { ...base, 'x-fa-key': siteKey } : base; }
window.faAuthHeaders = authHeaders; // used by studio.js too

async function checkKey(k) {
  if (!k) return false;
  try {
    const r = await fetch('/api/keys/check', { headers: { 'x-fa-key': k } });
    const j = await r.json();
    return !!j.valid;
  } catch { return false; }
}

function gateBlocked() { return limited && !keyValid; }

function updateGate() {
  const blocked = gateBlocked();
  if (limitedBanner) limitedBanner.hidden = !blocked;
  sendBtn.disabled = blocked || busy;
  input.disabled = blocked || busy;
  input.placeholder = blocked
    ? 'The website is having issues — enter an API key to chat (🔑 API)…'
    : 'Message GPT-5.6…';
}

// Called by the API panel when the user generates/pastes a key to use here.
window.applySiteKey = async function (k) {
  k = (k || '').trim();
  const ok = await checkKey(k);
  if (ok) { siteKey = k; localStorage.setItem('fa_site_key', k); keyValid = true; updateGate(); }
  return ok;
};

(async function initGate() {
  try { const r = await fetch('/api/status'); limited = !!(await r.json()).limited; } catch { /* ignore */ }
  if (siteKey) keyValid = await checkKey(siteKey);
  updateGate();
})();

// --- helpers ---------------------------------------------------------------

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// Minimal, safe markdown: fenced code blocks, inline code, bold, paragraphs.
function renderMarkdown(text) {
  const parts = text.split(/```/);
  let html = '';
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const nl = part.indexOf('\n');
      const lang = (nl === -1 ? '' : part.slice(0, nl)).trim().toLowerCase();
      const body = nl === -1 ? part : part.slice(nl + 1);
      html += `<pre data-lang="${escapeHtml(lang)}"><code>${escapeHtml(body.replace(/\n$/, ''))}</code></pre>`;
    } else {
      let t = escapeHtml(part);
      t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
      t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      t = t
        .split(/\n{2,}/)
        .map((p) => p.trim() ? `<p>${p.replace(/\n/g, '<br>')}</p>` : '')
        .join('');
      html += t;
    }
  });
  return html;
}

function clearWelcome() {
  const w = thread.querySelector('.welcome');
  if (w) w.remove();
}

// --- code block tools ------------------------------------------------------

const EXT_MAP = {
  python: 'py', py: 'py', javascript: 'js', js: 'js', node: 'js',
  html: 'html', css: 'css', json: 'json', bash: 'sh', sh: 'sh', shell: 'sh',
  typescript: 'ts', ts: 'ts', c: 'c', 'c++': 'cpp', cpp: 'cpp',
  java: 'java', lua: 'lua', go: 'go', rust: 'rs', sql: 'sql', yaml: 'yml',
};

function detectExt(lang, code) {
  if (EXT_MAP[lang]) return EXT_MAP[lang];
  if (/<!DOCTYPE html|<html[\s>]/i.test(code)) return 'html';
  return 'txt';
}
function looksLikeHtml(lang, code) {
  return lang === 'html' || /<!DOCTYPE html|<html[\s>]|<body[\s>]|<canvas[\s>]|<svg[\s>]/i.test(code);
}

function fmtBytes(n) {
  if (!n && n !== 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// Render download buttons for files a run-block created (e.g. a .zip the AI built).
function renderRunFiles(container, files) {
  if (!Array.isArray(files) || !files.length) return;
  const wrap = document.createElement('div');
  wrap.className = 'run-files';
  wrap.innerHTML = '<div class="run-files-title">📦 Created files</div>';
  files.forEach((f) => {
    const a = document.createElement('a');
    a.className = 'run-file';
    a.href = `/api/files/get?name=${encodeURIComponent(f.name)}`;
    a.setAttribute('download', f.name.split('/').pop());
    a.innerHTML = `⬇ ${escapeHtml(f.name)} <span class="run-file-size">${fmtBytes(f.size)}</span>`;
    wrap.appendChild(a);
  });
  container.appendChild(wrap);
}

async function runPythonBlock(code, pre, btn) {
  let out = pre.nextElementSibling;
  if (!out || !out.classList.contains('run-output')) {
    out = document.createElement('div');
    out.className = 'run-output';
    pre.parentNode.insertBefore(out, pre.nextSibling);
  }
  out.textContent = 'Running…';
  btn.disabled = true;
  try {
    const r = await fetch('/api/run/python', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ code }),
    });
    const j = await r.json();
    if (j.error) {
      out.textContent = `⚠️ ${j.error}`;
    } else {
      const parts = [];
      if (j.stdout) parts.push(j.stdout.replace(/\s+$/, ''));
      if (j.stderr) parts.push(`[stderr]\n${j.stderr.replace(/\s+$/, '')}`);
      parts.push(`[exit ${j.exitCode}]`);
      out.textContent = parts.join('\n') || '(no output)';
      renderRunFiles(out.parentNode, j.files);
    }
  } catch (e) {
    out.textContent = `⚠️ ${e.message}`;
  } finally {
    btn.disabled = false;
  }
}

function enhanceCodeBlocks(contentEl) {
  const pres = contentEl.querySelectorAll('pre:not([data-enhanced])');
  const files = [];
  pres.forEach((pre, idx) => {
    pre.dataset.enhanced = '1';
    const codeEl = pre.querySelector('code');
    const code = codeEl ? codeEl.textContent : pre.textContent;
    const lang = (pre.dataset.lang || '').toLowerCase();
    const ext = detectExt(lang, code);
    files.push({ name: `snippet-${idx + 1}.${ext}`, data: code });

    const bar = document.createElement('div');
    bar.className = 'code-bar';
    bar.innerHTML = `<span class="code-lang">${lang || ext}</span><span class="code-actions"></span>`;
    const actions = bar.querySelector('.code-actions');
    const add = (label, fn) => {
      const b = document.createElement('button');
      b.className = 'code-btn';
      b.textContent = label;
      b.addEventListener('click', fn);
      actions.appendChild(b);
      return b;
    };
    add('Copy', (e) => {
      navigator.clipboard?.writeText(code);
      e.target.textContent = 'Copied';
      setTimeout(() => (e.target.textContent = 'Copy'), 1200);
    });
    add('Download', () => window.downloadFile(`snippet-${idx + 1}.${ext}`, code));
    if (looksLikeHtml(lang, code)) add('▶ Play', () => window.openHtmlPreview(code));
    if (ext === 'py') add('▶ Run', (e) => runPythonBlock(code, pre, e.target));

    pre.parentNode.insertBefore(bar, pre);
  });

  if (files.length > 1) {
    const z = document.createElement('button');
    z.className = 'code-btn zip-all';
    z.textContent = `⬇ Download all ${files.length} files (.zip)`;
    z.addEventListener('click', () => window.downloadZip('files.zip', files));
    contentEl.appendChild(z);
  }
}

function addMessage(role, content = '') {
  clearWelcome();
  const wrap = document.createElement('div');
  wrap.className = `msg ${role}`;
  wrap.innerHTML = `
    <div class="avatar">${role === 'user' ? 'You' : '◆'}</div>
    <div class="bubble">
      <div class="role">${role === 'user' ? 'You' : 'GPT-5.6'}</div>
      <div class="content"></div>
    </div>`;
  const contentEl = wrap.querySelector('.content');
  contentEl.innerHTML = role === 'assistant' ? '' : renderMarkdown(content);
  thread.appendChild(wrap);
  scrollToBottom();
  return contentEl;
}

function scrollToBottom() {
  thread.scrollTop = thread.scrollHeight;
}

function autoGrow() {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 200) + 'px';
}

function setBusy(state) {
  busy = state;
  const blocked = state || gateBlocked();
  sendBtn.disabled = blocked;
  input.disabled = blocked;
}

// --- attachments -----------------------------------------------------------

// Downscale an image file to <= maxDim and return a data URL (keeps payload sane).
function readImageScaled(file, maxDim = 1024) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width: w, height: h } = img;
        if (Math.max(w, h) > maxDim) {
          const r = maxDim / Math.max(w, h);
          w = Math.round(w * r);
          h = Math.round(h * r);
        }
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        const isPng = /png/i.test(file.type);
        resolve(c.toDataURL(isPng ? 'image/png' : 'image/jpeg', 0.9));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function readText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsText(file);
  });
}

async function addFiles(fileList) {
  for (const file of fileList) {
    try {
      if (file.type.startsWith('image/')) {
        const dataUrl = await readImageScaled(file);
        attachments.push({ kind: 'image', name: file.name, dataUrl, mime: file.type });
      } else {
        const text = (await readText(file)).slice(0, 100000);
        attachments.push({ kind: 'text', name: file.name, text });
      }
    } catch { /* skip unreadable file */ }
  }
  renderAttachStrip();
}

function renderAttachStrip() {
  if (!attachments.length) { attachStrip.hidden = true; attachStrip.innerHTML = ''; return; }
  attachStrip.hidden = false;
  attachStrip.innerHTML = '';
  attachments.forEach((a, i) => {
    const chip = document.createElement('div');
    chip.className = 'attach-chip';
    chip.innerHTML = a.kind === 'image'
      ? `<img src="${a.dataUrl}" alt=""><span>${escapeHtml(a.name)}</span><button aria-label="Remove">✕</button>`
      : `<span class="file-ico">📄</span><span>${escapeHtml(a.name)}</span><button aria-label="Remove">✕</button>`;
    chip.querySelector('button').addEventListener('click', () => {
      attachments.splice(i, 1);
      renderAttachStrip();
    });
    attachStrip.appendChild(chip);
  });
}

// Build the API content (string or multimodal array) from text + attachments.
function buildApiContent(text, atts) {
  if (!atts.length) return text;
  let combined = text;
  for (const a of atts.filter((x) => x.kind === 'text')) {
    combined += `\n\n--- attached file: ${a.name} ---\n${a.text}`;
  }
  const parts = [{ type: 'text', text: combined || '(see attached)' }];
  for (const a of atts.filter((x) => x.kind === 'image')) {
    parts.push({ type: 'image_url', image_url: { url: a.dataUrl } });
  }
  return parts;
}

// Render a user bubble that may include image thumbnails + file chips.
function renderUserMessage(text, atts) {
  clearWelcome();
  const wrap = document.createElement('div');
  wrap.className = 'msg user';
  wrap.innerHTML = `
    <div class="avatar">You</div>
    <div class="bubble">
      <div class="role">You</div>
      <div class="content"></div>
    </div>`;
  const contentEl = wrap.querySelector('.content');
  if (atts.some((a) => a.kind === 'image')) {
    const gal = document.createElement('div');
    gal.className = 'msg-attachments';
    atts.filter((a) => a.kind === 'image').forEach((a) => {
      const im = new Image();
      im.src = a.dataUrl;
      gal.appendChild(im);
    });
    contentEl.appendChild(gal);
  }
  const fileChips = atts.filter((a) => a.kind === 'text');
  if (fileChips.length) {
    const fc = document.createElement('div');
    fc.className = 'msg-files';
    fc.innerHTML = fileChips.map((a) => `<span class="msg-file">📄 ${escapeHtml(a.name)}</span>`).join('');
    contentEl.appendChild(fc);
  }
  if (text.trim()) {
    const t = document.createElement('div');
    t.innerHTML = renderMarkdown(text);
    contentEl.appendChild(t);
  }
  thread.appendChild(wrap);
  scrollToBottom();
}

// --- inline image generation ([[IMAGE: ...]] markers) ----------------------

function displayWithMarkers(text) {
  // Replace completed markers with a friendly italic placeholder for streaming.
  return renderMarkdown(text.replace(ANY_IMAGE_MARKER, (_m, kind, p) =>
    `\n_🖼 ${kind === 'EDIT' ? 'editing image' : 'generating'}: ${p.trim()}_\n`));
}

async function processImageMarkers(contentEl, text) {
  // Collect IMAGE / EDIT markers in the order they appear so edits chain off
  // the freshest result.
  const items = [];
  text.replace(ANY_IMAGE_MARKER, (_m, kind, p) => {
    items.push({ edit: kind === 'EDIT', prompt: p.trim() });
    return _m;
  });
  for (const { edit, prompt } of items) {
    // An edit only works if we actually have a previous image to edit.
    const doEdit = edit && !!lastGeneratedImageUrl;
    const fig = document.createElement('div');
    fig.className = 'chat-image';
    const label = doEdit ? 'Editing image…' : 'Generating image…';
    const capIcon = doEdit ? '✏️' : '🖼';
    fig.innerHTML = `<div class="chat-image-loading"><span class="spinner"></span>${label}</div><div class="chat-image-cap">${capIcon} ${escapeHtml(prompt)}</div>`;
    contentEl.appendChild(fig);
    scrollToBottom();
    try {
      const r = await fetch('/api/image', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          prompt,
          aspect_ratio: '1:1',
          resolution: '1K',
          ...(doEdit ? { image_input: lastGeneratedImageUrl } : {}),
        }),
      });
      const j = await r.json();
      if (typeof j.credits === 'number') window.setCredits(j.credits);
      if (j.error) throw new Error(j.error);
      // Remember the freshest image so the next [[EDIT: ...]] builds on it.
      lastGeneratedImageUrl = j.url;
      const proxied = `/api/proxy?url=${encodeURIComponent(j.url)}`;
      const img = new Image();
      img.src = proxied;
      img.alt = prompt;
      img.className = 'chat-image-img';
      fig.querySelector('.chat-image-loading').replaceWith(img);
      const dl = document.createElement('button');
      dl.className = 'code-btn';
      dl.textContent = '⬇ Download';
      dl.addEventListener('click', async () => {
        const rr = await fetch(proxied);
        window.triggerDownload(await rr.blob(), 'image.png');
      });
      fig.appendChild(dl);
    } catch (e) {
      const load = fig.querySelector('.chat-image-loading');
      if (load) load.textContent = `⚠️ ${e.message}`;
    }
    scrollToBottom();
  }
}

// --- tool execution (agentic run- blocks) ----------------------------------

const RUN_BLOCK = /```run-([a-z0-9]+)\s*\n([\s\S]*?)```/gi;

function extractRunBlocks(text) {
  const blocks = [];
  let m;
  RUN_BLOCK.lastIndex = 0;
  while ((m = RUN_BLOCK.exec(text)) !== null) {
    blocks.push({ lang: m[1].toLowerCase(), code: m[2].replace(/\n$/, '') });
  }
  return blocks;
}

async function runToolBlock(block, contentEl) {
  const box = document.createElement('div');
  box.className = 'tool-run';
  box.innerHTML = `<div class="tool-run-head">⚙️ run-${escapeHtml(block.lang)}</div>
    <pre class="tool-run-code"><code>${escapeHtml(block.code)}</code></pre>
    <div class="run-output"><span class="spinner"></span>Running…</div>`;
  contentEl.appendChild(box);
  scrollToBottom();
  const out = box.querySelector('.run-output');
  try {
    const r = await fetch('/api/run', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ language: block.lang, code: block.code }),
    });
    const j = await r.json();
    if (j.error) throw new Error(j.error);
    const parts = [];
    if (j.stdout) parts.push(j.stdout.replace(/\s+$/, ''));
    if (j.stderr) parts.push(`[stderr]\n${j.stderr.replace(/\s+$/, '')}`);
    parts.push(`[exit ${j.exitCode}]`);
    const textOut = parts.join('\n') || '(no output)';
    out.textContent = textOut;
    renderRunFiles(box, j.files);
    scrollToBottom();
    const fileNote = Array.isArray(j.files) && j.files.length
      ? `\n[created files: ${j.files.map((f) => f.name).join(', ')}]`
      : '';
    return { lang: block.lang, text: textOut + fileNote, exitCode: j.exitCode };
  } catch (e) {
    out.textContent = `⚠️ ${e.message}`;
    return { lang: block.lang, text: `error: ${e.message}`, exitCode: -1 };
  }
}

// --- core: send + stream ---------------------------------------------------

async function send(text) {
  if (busy || (!text.trim() && !attachments.length)) return;
  setBusy(true);

  const atts = attachments;
  attachments = [];
  renderAttachStrip();

  const apiContent = buildApiContent(text, atts);
  messages.push({ role: 'user', content: apiContent });
  renderUserMessage(text, atts);
  input.value = '';
  autoGrow();

  try {
    await runTurn(0);
  } finally {
    setBusy(false);
    input.focus();
  }
}

// One assistant turn: stream a reply, render images, run any tool blocks, and
// if tools ran, feed their output back and recurse (bounded) so the AI reacts.
async function runTurn(round) {
  const contentEl = addMessage('assistant', '');
  contentEl.classList.add('cursor');
  let answer = '';

  try {
    const resp = await fetch('/api/chat', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ messages, mode }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      if (err.limited) { keyValid = false; updateGate(); }
      throw new Error(err.error || `Request failed (${resp.status})`);
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const json = JSON.parse(data);
          if (json.error) throw new Error(json.error);
          const delta = json.choices?.[0]?.delta?.content;
          if (delta) {
            answer += delta;
            contentEl.innerHTML = displayWithMarkers(answer);
            scrollToBottom();
          }
        } catch (e) {
          if (e.message && !/JSON/.test(e.message)) throw e;
        }
      }
    }
    if (!answer) answer = '(No response received.)';
  } catch (err) {
    answer = `⚠️ ${err.message}`;
    contentEl.innerHTML = renderMarkdown(answer);
    contentEl.classList.remove('cursor');
    messages.push({ role: 'assistant', content: answer });
    return;
  }

  contentEl.classList.remove('cursor');

  // Render visible text with image markers AND run- blocks stripped out
  // (run blocks are rendered by runToolBlock below, with their output).
  ANY_IMAGE_MARKER.lastIndex = 0;
  const hasImg = ANY_IMAGE_MARKER.test(answer);
  const tools = extractRunBlocks(answer);
  const visible = answer.replace(ANY_IMAGE_MARKER, '').replace(RUN_BLOCK, '').trim();
  contentEl.innerHTML = renderMarkdown(visible || '_…_');
  enhanceCodeBlocks(contentEl);
  if (hasImg) await processImageMarkers(contentEl, answer);

  messages.push({ role: 'assistant', content: answer });

  // Execute any tool blocks, then feed results back for the AI to continue.
  if (tools.length && round < 4) {
    const results = [];
    for (const t of tools) {
      const r = await runToolBlock(t, contentEl);
      results.push(`### run-${r.lang} → exit ${r.exitCode}\n${r.text}`);
    }
    messages.push({
      role: 'user',
      content: `Tool execution results (round ${round + 1}):\n\n${results.join('\n\n')}\n\nUse these results to continue. If everything is done, give your final answer without another run- block.`,
    });
    await runTurn(round + 1);
  }
}

// --- events ----------------------------------------------------------------

form.addEventListener('submit', (e) => {
  e.preventDefault();
  send(input.value);
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    send(input.value);
  }
});

input.addEventListener('input', autoGrow);

attachBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  if (fileInput.files.length) await addFiles(fileInput.files);
  fileInput.value = '';
});
// Paste an image straight into the composer.
input.addEventListener('paste', (e) => {
  const imgs = [...(e.clipboardData?.items || [])]
    .filter((it) => it.type.startsWith('image/'))
    .map((it) => it.getAsFile())
    .filter(Boolean);
  if (imgs.length) { e.preventDefault(); addFiles(imgs); }
});

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    mode = btn.dataset.mode;
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
  });
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    input.value = chip.textContent;
    autoGrow();
    input.focus();
  });
});

newChatBtn.addEventListener('click', () => {
  if (busy) return;
  messages = [];
  attachments = [];
  lastGeneratedImageUrl = null;
  renderAttachStrip();
  thread.innerHTML = `
    <div class="welcome">
      <h1>Free AI</h1>
      <p>GPT-5.6 — tuned for sharper thinking, fewer mistakes, and honest answers.</p>
      <div class="suggestions">
        <button class="chip">Explain a concept simply</button>
        <button class="chip">Help me debug some code</button>
        <button class="chip">Plan a project step by step</button>
        <button class="chip">Brainstorm ideas with me</button>
      </div>
    </div>`;
  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      input.value = chip.textContent;
      autoGrow();
      input.focus();
    });
  });
  input.focus();
});

// --- benchmark -------------------------------------------------------------

const benchBtn = document.getElementById('benchBtn');
const benchModal = document.getElementById('benchModal');
const benchClose = document.getElementById('benchClose');
const benchRun = document.getElementById('benchRun');
const benchStatus = document.getElementById('benchStatus');
const benchScore = document.getElementById('benchScore');
const benchResults = document.getElementById('benchResults');
const scoreNormal = document.getElementById('scoreNormal');
const scoreOver = document.getElementById('scoreOver');
const metaNormal = document.getElementById('metaNormal');
const metaOver = document.getElementById('metaOver');

let benchBusy = false;

function openBench() { benchModal.hidden = false; }
function closeBench() { if (!benchBusy) benchModal.hidden = true; }

benchBtn.addEventListener('click', openBench);
benchClose.addEventListener('click', closeBench);
benchModal.addEventListener('click', (e) => { if (e.target === benchModal) closeBench(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBench(); });

function verdict(side) {
  if (side.error) return '<span class="verdict err">ERROR</span>';
  return side.pass
    ? '<span class="verdict pass">✓ PASS</span>'
    : '<span class="verdict fail">✗ FAIL</span>';
}

function rating(side) {
  if (typeof side.score !== 'number') return '';
  const cls = side.score >= 8 ? 'good' : side.score >= 5 ? 'mid' : 'low';
  const note = side.note ? ` title="${escapeHtml(side.note)}"` : '';
  return `<span class="rating ${cls}"${note}>${side.score}/10</span>`;
}

function col(name, side) {
  const body = side.error
    ? `<div class="bench-answer empty">${escapeHtml(side.error)}</div>`
    : `<div class="bench-answer">${escapeHtml(side.text || '(empty)')}</div>`;
  const latency = side.ms ? `<span class="bench-latency">${(side.ms / 1000).toFixed(1)}s</span>` : '';
  const noteLine = side.note && !side.error
    ? `<div class="bench-note-line">🧑‍⚖️ ${escapeHtml(side.note)}</div>` : '';
  return `
    <div class="bench-col">
      <div class="bench-col-head">
        <span class="bench-col-name">${name}</span>
        <span>${rating(side)}${verdict(side)}${latency}</span>
      </div>
      ${body}
      ${noteLine}
    </div>`;
}

function addBenchRow(row) {
  const el = document.createElement('div');
  el.className = 'bench-row';
  el.innerHTML = `
    <div class="bench-row-head">
      <span class="bench-cat">${escapeHtml(row.category)}</span>
      <span class="bench-prompt">${escapeHtml(row.prompt)}</span>
    </div>
    <div class="bench-cols">
      ${col('GPT-5.5', row.baseline)}
      ${col('GPT-5.6', row.overclocked)}
    </div>`;
  benchResults.appendChild(el);
}

async function runBenchmark() {
  if (benchBusy) return;
  benchBusy = true;
  benchRun.disabled = true;
  benchResults.innerHTML = '';
  benchScore.hidden = true;
  benchStatus.innerHTML = '<span class="spinner"></span>Starting…';

  try {
    const resp = await fetch('/api/benchmark', { method: 'POST' });
    if (!resp.ok || !resp.body) throw new Error(`Request failed (${resp.status})`);

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let total = 0;
    let completed = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const evt = JSON.parse(trimmed.slice(5).trim());

        if (evt.type === 'start') {
          total = evt.total;
          benchStatus.innerHTML = `<span class="spinner"></span>Running ${total} tasks…`;
        } else if (evt.type === 'progress') {
          benchStatus.innerHTML = `<span class="spinner"></span>Testing: ${escapeHtml(evt.category)} (${completed}/${total})`;
        } else if (evt.type === 'task') {
          completed++;
          addBenchRow(evt.row);
          benchStatus.innerHTML = `<span class="spinner"></span>${completed}/${total} done`;
        } else if (evt.type === 'done') {
          const s = evt.summary;
          const fmt = (x) => (x == null ? '–' : `${x.toFixed(1)}/10`);
          scoreNormal.textContent = fmt(s.baseline.avgScore);
          scoreOver.textContent = fmt(s.overclocked.avgScore);
          metaNormal.textContent = `${s.baseline.passed}/${evt.total} correct · avg ${(s.baseline.avgMs / 1000).toFixed(1)}s`;
          metaOver.textContent = `${s.overclocked.passed}/${evt.total} correct · avg ${(s.overclocked.avgMs / 1000).toFixed(1)}s`;
          benchScore.hidden = false;
          benchStatus.textContent = 'Done.';
        } else if (evt.type === 'error') {
          throw new Error(evt.error);
        }
      }
    }
  } catch (err) {
    benchStatus.textContent = `⚠️ ${err.message}`;
  } finally {
    benchBusy = false;
    benchRun.disabled = false;
  }
}

benchRun.addEventListener('click', runBenchmark);

input.focus();
