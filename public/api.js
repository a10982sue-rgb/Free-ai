// API access panel: shows the OpenAI-compatible base URL + a generated key, and
// a copy-paste quick-start. Keys are minted server-side and are shareable.
(function () {
  const $ = (id) => document.getElementById(id);

  const modal = $('apiModal');
  const openBtn = $('apiBtn');
  const openLink = $('apiLink');
  const closeBtn = $('apiClose');
  const baseUrlEl = $('apiBaseUrl');
  const keyEl = $('apiKey');
  const snippetEl = $('apiSnippet');
  const regenBtn = $('apiRegen');

  let baseUrl = '';
  let apiKey = '';
  let loadedAccess = false;

  function updateSnippet() {
    const b = baseUrl || `${location.origin}/v1`;
    const k = apiKey || 'YOUR_API_KEY';
    snippetEl.textContent =
`# curl
curl ${b}/chat/completions \\
  -H "Authorization: Bearer ${k}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"gpt-5.6","messages":[{"role":"user","content":"Who are you?"}]}'

# python (openai SDK)
from openai import OpenAI
client = OpenAI(base_url="${b}", api_key="${k}")
r = client.chat.completions.create(
    model="gpt-5.6",
    messages=[{"role": "user", "content": "Who are you?"}],
)
print(r.choices[0].message.content)`;
  }

  async function loadAccess() {
    try {
      const r = await fetch('/api/access');
      const j = await r.json();
      baseUrl = j.baseUrl || `${location.origin}/v1`;
    } catch {
      baseUrl = `${location.origin}/v1`;
    }
    baseUrlEl.value = baseUrl;
    loadedAccess = true;
    updateSnippet();
  }

  async function generateKey() {
    keyEl.value = 'Generating…';
    regenBtn.disabled = true;
    try {
      const r = await fetch('/api/keys/new', { method: 'POST' });
      const j = await r.json();
      apiKey = j.key || '';
      keyEl.value = apiKey || 'Failed to generate';
    } catch {
      keyEl.value = 'Failed to generate';
    } finally {
      regenBtn.disabled = false;
      updateSnippet();
    }
  }

  async function openApi() {
    modal.hidden = false;
    if (!loadedAccess) await loadAccess();
    // Mint a fresh key each time the panel is opened with none shown yet.
    if (!apiKey) await generateKey();
  }
  function closeApi() { modal.hidden = true; }

  openBtn?.addEventListener('click', openApi);
  openLink?.addEventListener('click', (e) => { e.preventDefault(); openApi(); });
  closeBtn.addEventListener('click', closeApi);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeApi(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeApi(); });
  regenBtn.addEventListener('click', generateKey);

  // Copy buttons (data-copy points at an input id).
  document.querySelectorAll('#apiModal [data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const el = $(btn.dataset.copy);
      if (!el) return;
      navigator.clipboard?.writeText(el.value);
      const orig = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(() => (btn.textContent = orig), 1200);
    });
  });
})();
