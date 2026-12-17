const SYMBOLS: Record<string, string> = {
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  '=': '+',
  plus: '+',
  '-': '−',
  minus: '−',
  numadd: 'Num +',
  numsub: 'Num −',
};

export function keyLabel(key: string | undefined): string {
  const k = String(key ?? '').trim();
  if (!k) return '—';
  const num = /^num([0-9])$/i.exec(k);
  if (num) return `Num ${num[1]}`;
  return SYMBOLS[k.toLowerCase()] ?? k;
}

// Must match vkOf in main/src/app/win32.cjs: letters and +/- come from ev.key (layout-dependent, e.g. AZERTY), digits, numpad, arrows and Space from ev.code. '' = unusable.
export function singleKeyName(ev: KeyboardEvent): string {
  const code = ev.code;
  const numpad = /^Numpad([0-9])$/.exec(code);
  if (numpad) return `num${numpad[1]}`;
  if (code === 'NumpadAdd') return 'numadd';
  if (code === 'NumpadSubtract') return 'numsub';
  const arrow = /^Arrow(Up|Down|Left|Right)$/.exec(code);
  if (arrow) return arrow[1];
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1];
  if (code === 'Space') return 'Space';
  const key = ev.key ?? '';
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  if (key === '-') return '-';
  if (key === '=' || key === '+') return '=';
  // A letter key typing no Latin letter (e.g. Cyrillic): Windows still names it by the Latin letter.
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1];
  // F-keys, PageUp/Down, Home, End and Insert are left out: they can be global hotkeys without a modifier.
  return '';
}

// Windows registers a symbol key by its place on a US keyboard, so on other layouts (ABNT2: ' is elsewhere) it never fires.
// Only = and - sit in the same place.
export function isLayoutKey(accel: string | undefined): boolean {
  const s = String(accel || '');
  const key = s === '+' || s.endsWith('++') ? '+' : s.split('+').pop() || '';
  return key.length === 1 && !/^[A-Za-z0-9=-]$/.test(key);
}
