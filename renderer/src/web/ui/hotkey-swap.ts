// Pure (scripts/test-hotkey-swap.mjs).
export type HotkeyMap = Readonly<Record<string, string>>;

// Keys read inside an open overlay only clash with keys of the same overlay; the rest clash with each other.
export function hotkeyGroup(name: string): string {
  if (name.startsWith('gemSet')) return 'gem';
  if (/^tree[A-Z]/.test(name)) return 'tree';
  return 'global';
}

// Giving a key that another action of the group already has swaps them: that action takes the old key of this one.
export function assignHotkey(hotkeys: HotkeyMap, name: string, key: string): Record<string, string> {
  const group = hotkeyGroup(name);
  const old = hotkeys[name] ?? '';
  const same = (v: string) => !!key && v.toLowerCase() === key.toLowerCase();
  const swapped = Object.entries(hotkeys)
    .filter(([k, v]) => k !== name && hotkeyGroup(k) === group && same(v))
    // Old configs may already repeat a key: only the first holder takes the old one, so no new repeat is made.
    .map(([k], i) => [k, i === 0 && !same(old) ? old : '']);
  return { ...Object.fromEntries(swapped), [name]: key };
}
