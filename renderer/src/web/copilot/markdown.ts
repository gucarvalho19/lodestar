// Model output is data. No raw HTML, attribute syntax or arbitrary element names.
export type Token = { kind: 'text' | 'bold' | 'code' | 'link'; text: string; url?: string };
type Block =
  | { kind: 'paragraph' | 'heading'; tokens: Token[] }
  | { kind: 'pre'; text: string }
  | { kind: 'ol' | 'ul'; items: Token[][] }
  | { kind: 'table'; head: Token[][]; rows: Token[][][] };
// Only https: links become clickable; anything else (http: included) stays as text.
export function externalUrl(value: string) {
  if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return '';
  try {
    const u = new URL(value);
    return u.username || u.password ? '' : u.href;
  } catch {
    return '';
  }
}
// A bare address ends before the punctuation of the sentence around it: "(see https://example.org/a)." keeps "/a".
function bareUrl(raw: string) {
  const count = (s: string, c: string) => s.split(c).length - 1;
  let url = raw;
  while (
    /[.,;:!?*_'"]$/.test(url) ||
    (url.endsWith(')') && count(url, ')') > count(url, '(')) ||
    (url.endsWith(']') && count(url, ']') > count(url, '['))
  )
    url = url.slice(0, -1);
  return url;
}
export function inline(s: string): Token[] {
  const out: Token[] = [];
  let start = 0;
  // Bold, code, [text](url) (the url may hold one level of parentheses, as wiki titles do), <url> and a bare https url.
  for (const match of s.matchAll(
    /\*\*([^*\n]+)\*\*|__([^_\n]+)__|\x60([^\x60\n]+)\x60|\[([^\[\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|<(https:\/\/[^\s<>]+)>|https:\/\/[^\s<>"\x60]+/gi,
  )) {
    if (match.index > start) out.push({ kind: 'text', text: s.slice(start, match.index) });
    start = match.index + match[0].length;
    const marked = match[1] || match[2] || match[3] || match[4] || match[6];
    const address = marked ? match[5] || match[6] : bareUrl(match[0]);
    const url = address && externalUrl(address);
    if (match[1] || match[2]) out.push({ kind: 'bold', text: match[1] || match[2] });
    else if (match[3]) out.push({ kind: 'code', text: match[3] });
    else if (url && marked) out.push({ kind: 'link', text: match[4] || match[6], url });
    else if (url) {
      out.push({ kind: 'link', text: address, url });
      start = match.index + address.length;
    } else out.push({ kind: 'text', text: match[0] });
  }
  if (start < s.length) out.push({ kind: 'text', text: s.slice(start) });
  return out;
}
const cells = (s: string) =>
  s
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((x) => x.trim());
export function markdown(text: string) {
  const lines = text.split(/\r?\n/),
    blocks: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (/^\x60{3}/.test(line)) {
      const from = ++i;
      while (i < lines.length && !/^\s*\x60{3}/.test(lines[i])) i++;
      blocks.push({ kind: 'pre', text: lines.slice(from, i).join('\n') });
      continue;
    }
    if (
      line.includes('|') &&
      lines[i + 1]?.includes('|') &&
      cells(lines[i + 1]).every((c) => /^:?-+:?$/.test(c))
    ) {
      const head = cells(line).map(inline),
        rows: Token[][][] = [];
      i++;
      while (lines[i + 1]?.includes('|')) rows.push(cells(lines[++i]).map(inline));
      blocks.push({ kind: 'table', head, rows });
      continue;
    }
    const bullet = line.match(/^([-*+]|\d+[.)])\s+(.+)/);
    if (bullet) {
      const kind = /^\d/.test(bullet[1]) ? 'ol' : 'ul';
      const prev = blocks.at(-1);
      if (prev?.kind === kind) prev.items.push(inline(bullet[2]));
      else blocks.push({ kind, items: [inline(bullet[2])] });
    } else if (/^#{1,6}\s/.test(line))
      blocks.push({ kind: 'heading', tokens: inline(line.replace(/^#+\s+/, '')) });
    else blocks.push({ kind: 'paragraph', tokens: inline(line) });
  }
  return blocks;
}
