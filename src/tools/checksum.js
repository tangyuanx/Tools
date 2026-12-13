const encoder = new TextEncoder();
const hex = (bytes, separator = '') => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(separator);

function base64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function initChecksum(view, { copy }) {
  const get = id => view.querySelector('#' + id);
  const input = get('hashInput');
  let revision = 0;

  function show(id, value, copyable = Boolean(value)) {
    const output = get(id);
    output.textContent = value || '—';
    output.closest('button').disabled = !copyable;
  }

  async function compute() {
    const current = ++revision;
    const value = input.value;
    const bytes = encoder.encode(value);
    let characters = 0;
    for (const character of value) characters++;
    get('hashStats').textContent = `${characters} 字符 · ${bytes.length} 字节 (UTF-8)`;
    show('outB64', base64(bytes));
    show('outHex', hex(bytes, ' '));
    show('outSha256', '');
    show('outSha1', '');
    try {
      const [sha256, sha1] = await Promise.all([
        crypto.subtle.digest('SHA-256', bytes),
        crypto.subtle.digest('SHA-1', bytes),
      ]);
      if (current !== revision) return;
      show('outSha256', hex(new Uint8Array(sha256)));
      show('outSha1', hex(new Uint8Array(sha1)));
    } catch {
      if (current !== revision) return;
      show('outSha256', '摘要计算不可用', false);
      show('outSha1', '摘要计算不可用', false);
    }
  }

  function setText(value) {
    input.value = value;
    void compute();
  }

  input.addEventListener('input', () => void compute());
  get('hashClearBtn').addEventListener('click', () => setText(''));
  get('hashSampleBtn').addEventListener('click', () => setText('ifconfig eth0 192.168.1.100'));
  for (const row of view.querySelectorAll('.conv-kv')) {
    row.addEventListener('click', () => void copy(row.querySelector('code').textContent, row));
  }
  void compute();
}
