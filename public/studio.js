// Studio: sprite generation + canvas animator + HTML preview.
(function () {
  const $ = (id) => document.getElementById(id);
  const proxied = (url) => `/api/proxy?url=${encodeURIComponent(url)}`;

  const modal = $('studioModal');
  const openBtn = $('studioBtn');
  const closeBtn = $('studioClose');

  // generated frames: { [anim]: [{ url, img }] }
  let frames = {};
  let spriteBusy = false;

  function openStudio(tab) {
    modal.hidden = false;
    if (tab) switchTab(tab);
  }
  function closeStudio() {
    if (spriteBusy) return;
    stopAnim();
    modal.hidden = true;
  }

  openBtn.addEventListener('click', () => openStudio());
  closeBtn.addEventListener('click', closeStudio);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeStudio(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeStudio(); });

  // --- tabs ------------------------------------------------------------------
  function switchTab(name) {
    document.querySelectorAll('#studioModal .tab').forEach((t) =>
      t.classList.toggle('is-active', t.dataset.tab === name));
    document.querySelectorAll('#studioModal .tab-panel').forEach((p) =>
      (p.hidden = p.dataset.panel !== name));
  }
  document.querySelectorAll('#studioModal .tab').forEach((t) =>
    t.addEventListener('click', () => switchTab(t.dataset.tab)));

  // --- sprite generation -----------------------------------------------------
  $('spFrames').addEventListener('input', (e) => { $('spFramesVal').textContent = e.target.value; });
  $('spFps').addEventListener('input', (e) => { $('spFpsVal').textContent = e.target.value; });

  $('spGenerate').addEventListener('click', generateSprites);

  async function generateSprites() {
    if (spriteBusy) return;
    const character = $('spChar').value.trim();
    if (!character) { $('spStatus').textContent = 'Enter a character description first.'; return; }
    const animations = [...document.querySelectorAll('#spAnims input:checked')].map((c) => c.value);
    if (!animations.length) { $('spStatus').textContent = 'Pick at least one animation.'; return; }
    const perAnim = Number($('spFrames').value);
    const resolution = $('spRes').value;

    spriteBusy = true;
    $('spGenerate').disabled = true;
    frames = {};
    $('spResults').innerHTML = '';
    $('spAnimator').hidden = true;
    stopAnim();
    $('spStatus').innerHTML = '<span class="spinner"></span>Starting…';

    // pre-build a group container per animation
    const groups = {};
    for (const anim of animations) {
      frames[anim] = [];
      const g = document.createElement('div');
      g.className = 'sprite-group';
      g.innerHTML = `<div class="sprite-group-title">${anim}</div><div class="sprite-frames"></div>`;
      $('spResults').appendChild(g);
      groups[anim] = g.querySelector('.sprite-frames');
      for (let i = 0; i < perAnim; i++) {
        const slot = document.createElement('div');
        slot.className = 'frame-slot pending';
        slot.dataset.anim = anim;
        slot.dataset.i = i;
        slot.innerHTML = '<span class="spinner"></span>';
        groups[anim].appendChild(slot);
      }
    }

    let done = 0;
    const total = animations.length * perAnim;
    try {
      const baseHeaders = { 'Content-Type': 'application/json' };
      const resp = await fetch('/api/sprites', {
        method: 'POST',
        headers: window.faAuthHeaders ? window.faAuthHeaders(baseHeaders) : baseHeaders,
        body: JSON.stringify({ character, animations, frames: perAnim, resolution }),
      });
      if (!resp.ok || !resp.body) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || `Request failed (${resp.status})`);
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { value, done: rdone } = await reader.read();
        if (rdone) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const evt = JSON.parse(trimmed.slice(5).trim());
          if (typeof evt.credits === 'number' && window.setCredits) window.setCredits(evt.credits);
          if (evt.type === 'progress') {
            $('spStatus').innerHTML = `<span class="spinner"></span>Generating ${evt.anim} ${evt.index + 1}/${evt.total}… (${done}/${total} done)`;
          } else if (evt.type === 'frame') {
            done++;
            const slot = $('spResults').querySelector(`.frame-slot[data-anim="${evt.anim}"][data-i="${evt.index}"]`);
            if (evt.error) {
              if (slot) { slot.classList.remove('pending'); slot.classList.add('error'); slot.innerHTML = '⚠️'; slot.title = evt.error; }
            } else {
              const img = new Image();
              img.src = proxied(evt.url);
              frames[evt.anim].push({ url: evt.url, img });
              if (slot) {
                slot.classList.remove('pending');
                slot.innerHTML = '';
                const thumb = new Image();
                thumb.src = proxied(evt.url);
                thumb.alt = `${evt.anim} ${evt.index + 1}`;
                slot.appendChild(thumb);
              }
            }
            $('spStatus').innerHTML = `<span class="spinner"></span>${done}/${total} frames`;
          } else if (evt.type === 'done') {
            $('spStatus').textContent = `Done — ${done}/${total} frames generated.`;
          } else if (evt.type === 'error') {
            throw new Error(evt.error);
          }
        }
      }
      setupAnimator();
    } catch (err) {
      $('spStatus').textContent = `⚠️ ${err.message}`;
    } finally {
      spriteBusy = false;
      $('spGenerate').disabled = false;
    }
  }

  // --- canvas animator -------------------------------------------------------
  let rafId = null;
  let playing = false;
  let lastTs = 0;
  let frameIdx = 0;

  const canvas = $('spCanvas');
  const ctx = canvas.getContext('2d');

  function animsWithFrames() {
    return Object.keys(frames).filter((a) => frames[a].length);
  }

  function setupAnimator() {
    const avail = animsWithFrames();
    if (!avail.length) return;
    const sel = $('spPlaySelect');
    sel.innerHTML = avail.map((a) => `<option value="${a}">${a} (${frames[a].length})</option>`).join('');
    $('spAnimator').hidden = false;
    frameIdx = 0;
    startAnim();
  }

  $('spPlaySelect').addEventListener('change', () => { frameIdx = 0; });
  $('spPlayPause').addEventListener('click', () => (playing ? stopAnim(true) : startAnim()));

  function startAnim() {
    playing = true;
    $('spPlayPause').textContent = '⏸ Pause';
    lastTs = 0;
    if (!rafId) rafId = requestAnimationFrame(loop);
  }
  function stopAnim(keepFrame) {
    playing = false;
    $('spPlayPause').textContent = '▶ Play';
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
  }

  function loop(ts) {
    rafId = requestAnimationFrame(loop);
    if (!playing) return;
    const anim = $('spPlaySelect').value;
    const list = frames[anim] || [];
    if (!list.length) return;
    const fps = Number($('spFps').value);
    if (ts - lastTs < 1000 / fps) return;
    lastTs = ts;
    frameIdx = frameIdx % list.length;
    drawFrame(list[frameIdx].img);
    frameIdx++;
  }

  function drawFrame(img) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // checkerboard so transparency is visible
    const s = 16;
    for (let y = 0; y < canvas.height; y += s) {
      for (let x = 0; x < canvas.width; x += s) {
        ctx.fillStyle = ((x / s + y / s) % 2) ? '#1b1b1e' : '#161618';
        ctx.fillRect(x, y, s, s);
      }
    }
    if (img && img.complete && img.naturalWidth) {
      const scale = Math.min(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    }
  }

  // --- downloads -------------------------------------------------------------
  $('spDlSheet').addEventListener('click', () => {
    const anim = $('spPlaySelect').value;
    const list = frames[anim] || [];
    if (!list.length) return;
    const loaded = list.filter((f) => f.img.complete && f.img.naturalWidth);
    if (!loaded.length) return;
    const fw = loaded[0].img.naturalWidth;
    const fh = loaded[0].img.naturalHeight;
    const sheet = document.createElement('canvas');
    sheet.width = fw * loaded.length;
    sheet.height = fh;
    const sctx = sheet.getContext('2d');
    sctx.imageSmoothingEnabled = false;
    loaded.forEach((f, i) => sctx.drawImage(f.img, i * fw, 0, fw, fh));
    sheet.toBlob((blob) => window.triggerDownload(blob, `${anim}-spritesheet.png`), 'image/png');
  });

  $('spDlZip').addEventListener('click', async () => {
    const btn = $('spDlZip');
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = 'Zipping…';
    try {
      const entries = [];
      for (const anim of animsWithFrames()) {
        const list = frames[anim];
        for (let i = 0; i < list.length; i++) {
          const r = await fetch(proxied(list[i].url));
          const buf = await r.arrayBuffer();
          entries.push({ name: `${anim}/frame_${String(i + 1).padStart(2, '0')}.png`, data: buf });
        }
      }
      if (entries.length) window.downloadZip('sprites.zip', entries);
    } catch (e) {
      $('spStatus').textContent = `⚠️ zip failed: ${e.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  // --- HTML preview ----------------------------------------------------------
  function runHtml() {
    const code = $('htmlInput').value;
    // Reset the frame, then inject — guarantees scripts re-run on each click.
    const frame = $('htmlFrame');
    frame.srcdoc = code;
  }
  $('htmlRun').addEventListener('click', runHtml);
  $('htmlReload').addEventListener('click', runHtml);
  $('htmlDownload').addEventListener('click', () =>
    window.downloadFile('game.html', $('htmlInput').value));

  // Global hook used by chat code-block "▶ Play" buttons.
  window.openHtmlPreview = function (code) {
    openStudio('preview');
    $('htmlInput').value = code;
    runHtml();
  };
})();
