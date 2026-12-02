import {
  decodeAscii, exceedsWholeByteLimit, flipBit, formatBytes, formatWhole,
  normalizeWhole, packBytes, parseByteSequence, parseWhole, unpackBytes, WHOLE_BYTE_LIMIT,
} from './radix-core.js';

const shortcuts = [
  ['LF 0x0A', '\\n'], ['CR 0x0D', '\\r'], ['TAB 0x09', '\\t'],
  ['ESC 0x1B', '\\x1B'], ['NUL 0x00', '\\0'],
  ["'0' 0x30", '0'], ["'A' 0x41", 'A'], ["'a' 0x61", 'a'],
];

export function initRadix(view, { copy, toast }) {
  const get = id => view.querySelector('#' + id);
  const fields = Object.fromEntries(
    [...view.querySelectorAll('[data-radix-field]')].map(input => [input.dataset.radixField, input]),
  );
  const bitGrid = get('rxBitGrid');
  const modeButtons = [...get('radixModeSeg').querySelectorAll('button')];
  const widthButtons = [...get('radixBitsSeg').querySelectorAll('button')];
  const signButtons = [...get('radixSignSeg').querySelectorAll('button')];
  const prefixButton = get('radixPrefixBtn');
  const state = { mode: 'num', bits: 16, signed: false, prefix: true, value: 0x4142n, bytes: [], minimumBytes: 1 };

  function setPressed(buttons, selected) {
    for (const button of buttons) button.setAttribute('aria-pressed', String(selected(button)));
  }

  function setError(input, message = '') {
    const error = get(input.getAttribute('aria-describedby'));
    error.textContent = message;
    error.hidden = !message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function retainBytes(bytes) {
    const byteCount = state.bits ? Math.min(bytes.length, state.bits / 8) : bytes.length;
    state.minimumBytes = Math.max(1, byteCount);
    state.value = normalizeWhole(packBytes(bytes), state.bits, state.signed);
  }

  function renderBits() {
    const { value, bits, signed } = state;
    const magnitude = value < 0n ? -value : value;
    const autoWidth = Math.max(1, Math.ceil(magnitude.toString(2).length / 8)) * 8;
    const width = bits || Math.min(64, autoWidth);
    const summary = bits ? `${bits}-bit` : autoWidth > width ? '自动位宽 · 低 64 位' : '自动位宽';
    get('rxBitSummary').textContent = `${summary} · ${signed ? '有符号补码' : '无符号'}`;
    const nibbles = [];
    for (let hi = width - 1; hi >= 0; hi -= 4) {
      const buttons = [];
      for (let bit = hi; bit >= hi - 3; bit--) {
        const on = Boolean(magnitude & (1n << BigInt(bit)));
        buttons.push(`<button type="button" class="bit-btn" data-bit="${bit}" aria-label="Bit ${bit}" aria-pressed="${on}">${Number(on)}</button>`);
      }
      nibbles.push(`<div class="nibble"><div class="nibble-bits">${buttons.join('')}</div><div class="nibble-idx" aria-hidden="true"><span>${hi}</span><span>${hi - 3}</span></div></div>`);
    }
    bitGrid.innerHTML = nibbles.join('');
  }

  function render(source) {
    const { bits, signed, mode, prefix, value, bytes } = state;
    const isBytes = mode === 'bytes';
    get('radixBitsSeg').hidden = isBytes;
    get('radixSignSeg').hidden = isBytes;
    get('radixBytesHint').hidden = !isBytes;
    get('rxBitSection').hidden = isBytes;
    get('rxAsciiQuickSection').hidden = !isBytes;
    setPressed(modeButtons, button => button.dataset.rm === mode);
    setPressed(widthButtons, button => Number(button.dataset.bw) === bits);
    setPressed(signButtons, button => (button.dataset.sg === 's') === signed);
    prefixButton.textContent = prefix ? '0x 开' : '0x 关';
    prefixButton.setAttribute('aria-pressed', String(prefix));

    const formatted = isBytes ? formatBytes(bytes, prefix) : formatWhole(value, state);
    for (const [field, input] of Object.entries(fields)) {
      if (input !== source) input.value = formatted[field];
      setError(input);
    }
    if (!isBytes) renderBits();
    get('radixFootNote').textContent = isBytes
      ? '逐字节模式 · 五个输入框均可直接输入并双向联动'
      : '整值模式 · HEX / DEC / BIN / OCT / ASCII 实时双向联动';
    const byteCount = isBytes ? bytes.length : bits ? bits / 8 : unpackBytes(value, state.minimumBytes).length;
    get('radixFootMeta').textContent = `${byteCount} 字节`;
  }

  function applyInput(field, input) {
    try {
      if (field === 'ascii') {
        const bytes = decodeAscii(input.value);
        if (state.mode === 'num' && exceedsWholeByteLimit(bytes)) {
          state.mode = 'bytes';
          toast('超过 8 字节，已自动切换为「逐字节」模式');
        }
        if (state.mode === 'bytes') {
          state.bytes = bytes;
        } else {
          if (state.bits && bytes.length * 8 > state.bits) {
            state.bits = [16, 32, 64].find(width => width >= bytes.length * 8);
          }
          retainBytes(bytes);
        }
      } else if (state.mode === 'bytes') {
        state.bytes = parseByteSequence(input.value, field);
      } else {
        state.value = normalizeWhole(parseWhole(input.value, field), state.bits, state.signed);
        state.minimumBytes = 1;
      }
    } catch (error) {
      setError(input, error.message);
      return;
    }
    render(input);
  }

  for (const [field, input] of Object.entries(fields)) {
    input.addEventListener('input', event => {
      if (!event.isComposing) applyInput(field, input);
    });
    input.addEventListener('compositionend', () => applyInput(field, input));
  }

  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      const next = button.dataset.rm;
      if (next === state.mode) return;
      if (next === 'bytes') {
        state.bytes = unpackBytes(state.value, state.minimumBytes);
      } else {
        if (exceedsWholeByteLimit(state.bytes)) toast('整值模式仅保留前 8 字节');
        retainBytes(state.bytes.slice(0, WHOLE_BYTE_LIMIT));
      }
      state.mode = next;
      render();
    });
  }

  for (const button of widthButtons) {
    button.addEventListener('click', () => {
      state.bits = Number(button.dataset.bw);
      state.value = normalizeWhole(state.value, state.bits, state.signed);
      if (state.bits) state.minimumBytes = Math.min(state.minimumBytes, state.bits / 8);
      render();
    });
  }

  for (const button of signButtons) {
    button.addEventListener('click', () => {
      state.signed = button.dataset.sg === 's';
      state.value = normalizeWhole(state.value, state.bits, state.signed);
      render();
    });
  }

  bitGrid.addEventListener('click', event => {
    const button = event.target.closest('[data-bit]');
    if (!button) return;
    const bit = Number(button.dataset.bit);
    state.value = flipBit(state.value, bit, state.bits);
    render();
    bitGrid.querySelector(`[data-bit="${bit}"]`)?.focus({ preventScroll: true });
  });

  const ascii = fields.ascii;
  get('asciiQuickChips').replaceChildren(...shortcuts.map(([label, insert]) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'ascii-chip';
    chip.textContent = label;
    chip.addEventListener('pointerdown', event => {
      if (document.activeElement === ascii) event.preventDefault();
    });
    chip.addEventListener('click', () => {
      if (document.activeElement !== ascii) ascii.setSelectionRange(ascii.value.length, ascii.value.length);
      ascii.setRangeText(insert, ascii.selectionStart, ascii.selectionEnd, 'end');
      applyInput('ascii', ascii);
    });
    return chip;
  }));

  prefixButton.addEventListener('click', () => {
    state.prefix = !state.prefix;
    render();
  });
  get('radixClearBtn').addEventListener('click', () => {
    state.value = 0n;
    state.bytes = [];
    state.minimumBytes = 1;
    render();
  });
  for (const button of view.querySelectorAll('[data-copy-rx]')) {
    button.addEventListener('click', () => void copy(fields[button.dataset.copyRx].value));
  }
  render();
}
