import {
  decodeAscii, exceedsWholeByteLimit, flipBit, formatBytes, formatWhole,
  normalizeWhole, packBytes, parseByteSequence, parseWhole, unpackBytes, WHOLE_BYTE_LIMIT,
} from './radix-core.js';
import {
  evaluateExpression, formatMemorySummary, IncompleteExpressionError, pickBitWidth,
} from './radix-expr.js';

const shortcuts = [
  ['LF 0x0A', '\\n'], ['CR 0x0D', '\\r'], ['TAB 0x09', '\\t'],
  ['ESC 0x1B', '\\x1B'], ['NUL 0x00', '\\0'],
  ["'0' 0x30", '0'], ["'A' 0x41", 'A'], ["'a' 0x61", 'a'],
];
const historyKey = 'tools-workbench.radix.expression-history';
const historyLimit = 12;
const fieldBases = { hex: 16, dec: 10, bin: 2, oct: 8 };
const prefixes = { 16: '0x', 10: '', 2: '0b', 8: '0o' };

function readHistory() {
  try {
    const entries = JSON.parse(localStorage.getItem(historyKey));
    if (Array.isArray(entries)) {
      return entries.filter(entry => entry && typeof entry.expression === 'string'
        && typeof entry.hex === 'string' && typeof entry.ans === 'string' && /^-?\d+$/.test(entry.ans))
        .slice(0, historyLimit)
        .map(entry => ({ ...entry, base: Object.values(fieldBases).includes(entry.base) ? entry.base : 10 }));
    }
  } catch { /* The calculator still works when storage is unavailable. */ }
  return [];
}

const trailingOperator = /\s*(?:<<|>>|[+\-*/%&|^×÷−])\s*$/;
const awaitingOperand = /[(,~+\-*/%&|^<>×÷−]$/;
const addressOperations = {
  '+4K': value => `${value} + 4KB`,
  '-4K': value => `${value} - 4KB`,
  up4K: value => `align(${value}, 4K)`,
  down4K: value => `align_down(${value}, 4K)`,
  not: value => `~${value}`,
};

function formatToken(value, base) {
  const magnitude = value < 0n ? -value : value;
  return (value < 0n ? '-' : '') + prefixes[base] + magnitude.toString(base).toUpperCase();
}

function scaleOperand(expression, unit, base) {
  if (!expression) return '1' + unit;
  if (awaitingOperand.test(expression)) return expression + ' 1' + unit;
  const literal = expression.match(/\b(?:\d[\da-z_]*|[a-f][\da-f_]*)$/i);
  if (!literal) return expression + ' * 1' + unit;
  const [token] = literal;
  // Preserve the radix of bare digits when a capacity suffix is added.
  const bareDigits = /^[\da-f]+(?:_[\da-f]+)*$/i.test(token) && !/^0b./i.test(token);
  const marker = bareDigits && (base === 16 || !/^0b$/i.test(token)) ? prefixes[base] : '';
  const operand = marker + token;
  const suffix = /^0x/i.test(operand) ? /[kmgt](?:i?b)?$/i : /(?:[kmgt](?:i?b)?|b)$/i;
  return expression.slice(0, literal.index) + operand.replace(suffix, '') + unit;
}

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
  const stage = view.querySelector('.radix-stage');
  const calcSection = get('rxCalcSection');
  const expr = get('calcExprInput');
  const baseButtons = [...stage.querySelectorAll('[data-cb]')];
  const digitButtons = [...get('calcGrid').querySelectorAll('[data-cdig]')];
  const historyButtons = [get('calcHistBtn')];
  const historyPop = get('calcHistPop');
  const clearHistory = get('calcHistClear');
  const footMeta = get('radixFootMeta');
  const state = { mode: 'num', bits: 16, signed: false, prefix: true, value: 0n, bytes: [], minimumBytes: 1, calcBase: 16 };
  let history = readHistory();
  let historyIndex = -1;
  let draft;
  let expressionBase;
  let showingValue = true;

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

  function currentValue() {
    return state.bits && state.signed ? BigInt.asIntN(state.bits, state.value) : state.value;
  }

  function showResult() {
    expr.value = formatToken(currentValue(), state.calcBase);
    expressionBase = undefined;
    historyIndex = -1;
    draft = undefined;
    showingValue = true;
    setError(expr);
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
    stage.dataset.mode = mode;
    get('rxAsciiQuickSection').hidden = !isBytes;
    get('rxBitSection').hidden = isBytes;
    setPressed(modeButtons, button => button.dataset.rm === mode);
    setPressed(widthButtons, button => Number(button.dataset.bw) === bits);
    setPressed(signButtons, button => (button.dataset.sg === 's') === signed);
    prefixButton.setAttribute('aria-pressed', String(prefix));

    const formatted = isBytes ? formatBytes(bytes, prefix) : formatWhole(value, { ...state, signed: signed || value < 0n });
    for (const [field, input] of Object.entries(fields)) {
      if (input !== source) input.value = formatted[field];
      setError(input);
    }
    renderBase();
    if (!isBytes) renderBits();
    const byteCount = isBytes ? bytes.length : bits ? bits / 8 : unpackBytes(value, state.minimumBytes).length;
    const summary = isBytes ? '' : formatMemorySummary(currentValue(), { pageCount: false });
    const meta = summary ? `${byteCount} 字节 · ${summary}` : `${byteCount} 字节`;
    footMeta.textContent = meta;
    footMeta.disabled = isBytes;
    footMeta.title = isBytes ? '' : `复制容量摘要 · ${meta}`;
  }

  function renderBase() {
    const { calcBase: base } = state;
    get('calcSubExpr').textContent = `${({16:'HEX',10:'DEC',2:'BIN',8:'OCT'})[base]} · ${state.bits?state.bits+'-bit':'自动位宽'}`;
    setPressed(baseButtons, button => Number(button.dataset.cb) === base);
    for (const [field, radix] of Object.entries(fieldBases)) {
      fields[field].closest('.radix-row').classList.toggle('active-base', state.mode === 'num' && radix === base);
    }
    for (const button of digitButtons) {
      button.disabled = Number.parseInt(button.dataset.cdig, 16) >= base;
    }
  }

  function setWidth(bits) {
    if (state.bits === bits) return;
    toast(`结果超出 ${state.bits}位，已自动切换为${bits ? ` ${bits}位` : '自动位宽'}`);
    state.bits = bits;
  }

  function setWholeValue(value, bits) {
    setWidth(bits);
    state.value = bits ? BigInt.asUintN(bits, value) : value;
    state.minimumBytes = 1;
  }

  function calculate({ commit = false } = {}) {
    if (showingValue) return;
    setError(expr);
    const expression = expr.value.trim();
    if (!expression && !commit) return;
    // Keep ans fixed while live evaluation updates the five conversion fields.
    expressionBase ??= currentValue();
    let result;
    try {
      result = evaluateExpression(expression, {
        ans: expressionBase, bits: state.bits, signed: state.signed, base: state.calcBase,
      });
    } catch (error) {
      if (commit || !(error instanceof IncompleteExpressionError)) setError(expr, error.message);
      return;
    }
    setWholeValue(result.value, result.bits);
    if (commit) {
      const entry = { expression, hex: formatToken(result.value, 16), ans: String(expressionBase), base: state.calcBase };
      history = [entry, ...history.filter(item => item.expression !== expression || item.base !== entry.base)].slice(0, historyLimit);
      saveHistory();
      showResult();
    }
    render();
  }

  function toggleHistory(open) {
    historyPop.hidden = !open;
    if (open) {
      const { top, bottom } = stage.getBoundingClientRect();
      const { top: anchor } = historyPop.parentElement.getBoundingClientRect();
      const gap = 6;
      const above = anchor - top - gap;
      const below = bottom - anchor - gap;
      historyPop.style.removeProperty('--calc-hist-space');
      const opensDown = historyPop.offsetHeight > above && below > above;
      historyPop.classList.toggle('opens-down', opensDown);
      historyPop.style.setProperty('--calc-hist-space', `${opensDown ? below : above}px`);
    }
    for (const button of historyButtons) button.setAttribute('aria-expanded', String(open));
  }

  function restoreEntry(entry) {
    state.calcBase = entry.base;
    renderBase();
    expr.value = entry.expression;
    expressionBase = BigInt(entry.ans);
    showingValue = false;
    calculate();
  }

  function renderHistory() {
    clearHistory.disabled = history.length === 0;
    for (const count of stage.querySelectorAll('[data-hist-cnt]')) count.textContent = history.length;
    const list = get('calcHistList');
    if (!history.length) {
      const empty = document.createElement('div');
      empty.className = 'calc-hist-empty';
      empty.textContent = '暂无计算记录';
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(...history.map(entry => {
      const button = document.createElement('button');
      const expression = document.createElement('span');
      const hex = document.createElement('span');
      button.type = 'button';
      button.className = 'calc-hist-row';
      button.title = `${entry.expression} = ${entry.hex}`;
      expression.textContent = entry.expression;
      hex.textContent = entry.hex;
      button.append(expression, hex);
      button.addEventListener('click', () => {
        historyIndex = -1;
        draft = undefined;
        toggleHistory(false);
        restoreEntry(entry);
        expr.focus({ preventScroll: true });
      });
      return button;
    }));
  }

  function saveHistory() {
    historyIndex = -1;
    draft = undefined;
    try { localStorage.setItem(historyKey, JSON.stringify(history)); } catch { /* Keep this session's history. */ }
    renderHistory();
  }

  function editExpression() {
    historyIndex = -1;
    draft = undefined;
    if (!expr.value.trim()) expressionBase = undefined;
    showingValue = false;
    calculate();
  }

  expr.addEventListener('input', event => {
    if (!event.isComposing) editExpression();
  });
  expr.addEventListener('compositionend', editExpression);
  expr.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      calculate({ commit: true });
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (!history.length || (historyIndex === -1 && event.key === 'ArrowDown')) return;
      event.preventDefault();
      if (historyIndex === -1) {
        const { value, bits, minimumBytes, calcBase } = state;
        draft = { expression: expr.value, ans: expressionBase, showingValue, value, bits, minimumBytes, calcBase };
      }
      historyIndex = Math.min(history.length - 1, historyIndex + (event.key === 'ArrowUp' ? 1 : -1));
      if (historyIndex === -1) {
        const { expression, ans, showingValue: wasShowingValue, value, bits, minimumBytes, calcBase } = draft;
        expr.value = expression;
        expressionBase = ans;
        showingValue = wasShowingValue;
        Object.assign(state, { value, bits, minimumBytes, calcBase });
        draft = undefined;
        setError(expr);
        render();
        calculate();
      } else {
        restoreEntry(history[historyIndex]);
      }
    }
  });

  for (const button of baseButtons) {
    button.addEventListener('click', () => selectBase(Number(button.dataset.cb)));
  }

  function selectBase(next) {
    if (state.calcBase === next) return;
    state.calcBase = next;
    renderBase();
    if (showingValue) {
      showResult();
    } else {
      historyIndex = -1;
      draft = undefined;
      calculate();
    }
  }

  for (const button of historyButtons) button.addEventListener('click', () => toggleHistory(historyPop.hidden));
  document.addEventListener('click', event => {
    if (!historyPop.hidden && !historyPop.contains(event.target)
      && !historyButtons.some(button => button.contains(event.target))) toggleHistory(false);
  });
  view.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !historyPop.hidden) {
      event.stopPropagation();
      toggleHistory(false);
      historyButtons.find(button => button.getClientRects().length)?.focus({ preventScroll: true });
    }
  });
  clearHistory.addEventListener('click', () => {
    history = [];
    saveHistory();
    historyButtons.find(button => button.getClientRects().length)?.focus({ preventScroll: true });
  });

  function clearValue() {
    state.value = 0n;
    state.bytes = [];
    state.minimumBytes = 1;
    showResult();
    render();
  }

  calcSection.addEventListener('click', event => {
    const button = event.target.closest('[data-cdig], [data-cop], [data-cmem], [data-calign], [data-cact]');
    if (!button || button.disabled) return;
    const { cdig: digit, cop: operator, cmem: unit, calign: alignment, cact: action } = button.dataset;
    if (action === 'AC') {
      clearValue();
      return;
    }
    if (action === '=') {
      calculate({ commit: true });
      return;
    }
    const value = currentValue();
    const { calcBase: base } = state;
    get('calcSubExpr').textContent = `${({16:'HEX',10:'DEC',2:'BIN',8:'OCT'})[base]} · ${state.bits?state.bits+'-bit':'自动位宽'}`;
    const current = formatToken(value, base);
    let expression = expr.value.trimEnd();
    historyIndex = -1;
    draft = undefined;
    if (alignment) {
      expression = addressOperations[alignment](current);
      expressionBase = value;
    } else if (digit) {
      if (showingValue) expression = '';
      const needsPrefix = !expression || awaitingOperand.test(expression);
      const separator = needsPrefix && trailingOperator.test(expression) ? ' ' : '';
      expression += separator + (needsPrefix ? prefixes[base] : '') + digit;
    } else if (operator) {
      const operand = expression.replace(trailingOperator, '') || current;
      expression = `${operand} ${operator} `;
    } else if (unit) {
      expression = scaleOperand(expression, unit, base);
    } else if (action === 'BS') {
      expression = trailingOperator.test(expression) ? expression.replace(trailingOperator, '') : expression.slice(0, -1);
      if (!expression.trim()) {
        clearValue();
        return;
      }
    } else {
      if (showingValue && action === '(') expression = '';
      expression += action;
    }
    showingValue = false;
    expr.value = expression;
    calculate({ commit: Boolean(alignment) });
    if (operator) expr.focus({ preventScroll: true });
  });

  footMeta.addEventListener('click', () => void copy(footMeta.textContent, footMeta));
  renderHistory();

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
            setWidth([16, 32, 64].find(width => width >= bytes.length * 8));
          }
          retainBytes(bytes);
        }
      } else if (state.mode === 'bytes') {
        state.bytes = parseByteSequence(input.value, field);
      } else {
        const value = parseWhole(input.value, field);
        setWholeValue(value, pickBitWidth(value, state.bits, state.signed));
      }
    } catch (error) {
      setError(input, error.message);
      return;
    }
    showResult();
    render(input);
  }

  for (const [field, input] of Object.entries(fields)) {
    if (fieldBases[field]) input.addEventListener('focus', () => {
      if (state.mode === 'num') selectBase(fieldBases[field]);
    });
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
        const previous = state.value;
        retainBytes(state.bytes.slice(0, WHOLE_BYTE_LIMIT));
        if (state.value !== previous) showResult();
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
      showResult();
      render();
    });
  }

  for (const button of signButtons) {
    button.addEventListener('click', () => {
      state.signed = button.dataset.sg === 's';
      state.value = normalizeWhole(state.value, state.bits, state.signed);
      showResult();
      render();
    });
  }

  bitGrid.addEventListener('click', event => {
    const button = event.target.closest('[data-bit]');
    if (!button) return;
    const bit = Number(button.dataset.bit);
    state.value = flipBit(state.value, bit, state.bits);
    showResult();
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
  get('radixClearBtn').addEventListener('click', clearValue);
  for (const button of view.querySelectorAll('[data-copy-rx]')) {
    button.addEventListener('click', () => void copy(fields[button.dataset.copyRx].value, button));
  }
  showResult();
  render();

  return { importBytes(bytes, littleEndian) {
    const hex = fields.hex;
    const selected = Array.from(bytes);
    state.mode = exceedsWholeByteLimit(bytes) ? 'bytes' : 'num';
    if (state.mode === 'num') {
      state.signed = false;
      state.bits = [8, 16, 32, 64].find(bits => bits >= bytes.length * 8);
      if (littleEndian) selected.reverse();
      hex.value = '0x' + packBytes(selected).toString(16);
    } else {
      hex.value = formatBytes(selected, false).hex;
    }
    state.calcBase = 16;
    applyInput('hex', hex);
    render();
    hex.focus({ preventScroll: true });
  } };
}
