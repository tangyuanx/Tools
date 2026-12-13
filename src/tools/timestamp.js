const relativeTime = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });
const intervals = [[31536000, 'year'], [2592000, 'month'], [86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];
const pad2 = number => String(number).padStart(2, '0');
const unix = (date, unit) => unit === 'ms' ? date.getTime() : Math.floor(date.getTime() / 1000);

function localDate(date, includeMilliseconds = false) {
  const year = date.getFullYear();
  const yyyy = year >= 0 && year <= 9999
    ? String(year).padStart(4, '0')
    : (year < 0 ? '-' : '+') + String(Math.abs(year)).padStart(6, '0');
  const day = [yyyy, pad2(date.getMonth() + 1), pad2(date.getDate())].join('-');
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad2).join(':');
  const fraction = includeMilliseconds && date.getMilliseconds()
    ? '.' + String(date.getMilliseconds()).padStart(3, '0')
    : '';
  return `${day} ${time}${fraction}`;
}

function parseTimestamp(value) {
  const text = value.trim();
  if (!/^[+-]?\d+$/.test(text)) return new Date(NaN);
  return new Date(Number(text) * (text.replace(/^[+-]/, '').length <= 10 ? 1000 : 1));
}

function parseLocalOrIso(value) {
  const match = value.trim().match(/^([+-]\d{6}|\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:\s*(Z|[+-]\d{2}:?\d{2}))?)?$/i);
  if (!match) return new Date(NaN);
  const [, year, month, day, time = '00:00:00', offset = ''] = match;
  const calendar = new Date(0);
  calendar.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  if (calendar.getUTCMonth() + 1 !== Number(month) || calendar.getUTCDate() !== Number(day)) return new Date(NaN);
  return new Date(`${year}-${month}-${day}T${time}${offset}`);
}

function formatOffset(date) {
  const minutes = -date.getTimezoneOffset();
  const absolute = Math.abs(minutes);
  return `UTC${minutes < 0 ? '-' : '+'}${pad2(Math.floor(absolute / 60))}:${pad2(absolute % 60)}`;
}

export function initTimestamp(view, { copy, toast }) {
  const get = id => view.querySelector('#' + id);
  const timestamp = get('tsInput');
  const datetime = get('dtInput');
  const clock = get('nowTsVal');
  const pause = get('togglePauseClock');
  const relative = get('resRelative');
  let unit = 's';
  let now = new Date();
  let paused = false;
  let active = false;
  let converted;
  let timer;

  function renderRelative() {
    const seconds = ((converted ?? now).getTime() - Date.now()) / 1000;
    const [size, name] = intervals.find(([step]) => Math.abs(seconds) >= step) ?? intervals.at(-1);
    relative.textContent = relativeTime.format(Math.trunc(seconds / size), name);
  }

  function renderClock() {
    if (!paused) now = new Date();
    clock.textContent = unix(now, unit);
    get('nowHumanVal').textContent = `${localDate(now)} · 本地时间`;
    get('tsZone').textContent = formatOffset(converted ?? now);
    if (!converted) renderResults(now);
    else renderRelative();
  }

  function syncTimer() {
    clearInterval(timer);
    if (!active) return;
    renderClock();
    timer = setInterval(paused ? renderRelative : renderClock, paused || unit === 's' ? 250 : 100);
  }

  function renderResults(date) {
    get('resLocal').textContent = localDate(date, true);
    get('resUtc').textContent = date.toISOString();
    get('resUnixSec').textContent = unix(date, 's');
    get('resUnixMs').textContent = unix(date, 'ms');
    renderRelative();
    for (const row of view.querySelectorAll('.conv-kv')) row.disabled = false;
  }

  function showConversion(date) {
    converted = date;
    get('tsPreviewHint').textContent = '换算结果';
    get('tsZone').textContent = formatOffset(date);
    renderResults(date);
  }

  function fromTimestamp() {
    const date = parseTimestamp(timestamp.value);
    if (Number.isNaN(date.getTime())) return toast('请输入有效的 Unix 时间戳');
    datetime.value = localDate(date, true);
    showConversion(date);
  }

  function fromDate() {
    const date = parseLocalOrIso(datetime.value);
    if (Number.isNaN(date.getTime())) return toast('格式示例：2026-12-02 20:48:00 或 2026-12-02T12:48:00Z');
    timestamp.value = unix(date, unit);
    showConversion(date);
  }

  const units = [...get('tsUnitSeg').querySelectorAll('button')];
  for (const button of units) {
    button.addEventListener('click', () => {
      unit = button.dataset.u;
      for (const choice of units) choice.setAttribute('aria-pressed', String(choice === button));
      syncTimer();
    });
  }
  pause.addEventListener('click', () => {
    paused = !paused;
    pause.setAttribute('aria-pressed', String(paused));
    pause.textContent = paused ? '恢复走时' : '暂停走时';
    syncTimer();
  });
  const copyClock = () => void copy(clock.textContent, get('copyNowBtn'));
  clock.addEventListener('click', copyClock);
  get('copyNowBtn').addEventListener('click', copyClock);
  get('fillNowBtn').addEventListener('click', () => {
    const date = now;
    timestamp.value = unix(date, unit);
    datetime.value = localDate(date, true);
    showConversion(date);
  });
  get('tsToDateBtn').addEventListener('click', fromTimestamp);
  get('dateToTsBtn').addEventListener('click', fromDate);
  for (const [input, convert] of [[timestamp, fromTimestamp], [datetime, fromDate]]) {
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) convert();
    });
  }
  for (const row of view.querySelectorAll('.conv-kv')) {
    row.addEventListener('click', () => void copy(row.querySelector('code').textContent, row));
  }

  return {
    setActive(next) {
      if (active === next) return;
      active = next;
      syncTimer();
    },
  };
}
