// What of an answer is read aloud. Pure (no Angular): the node tests import this file directly.
//
// Short answers are read whole, without markdown. Long ones: only the summary (a "Resumo:"/"TL;DR"/"Summary:"
// line or section), else the first paragraph, else as many whole sentences as fit. URLs, code blocks and tables are
// never read.

export type SpeechSource = 'full' | 'summary' | 'paragraph' | 'sentences' | 'empty';

export interface SpeechCut {
  text: string;
  source: SpeechSource;
  truncated: boolean;
}

const SUMMARY_LINE = /^\s*(?:#{1,6}\s*)?(?:[*_]{1,2})?\s*(resumo|em resumo|tl;?\s?dr|summary|in short)\s*(?:[*_]{1,2})?\s*(?:[:\-–—]\s*(?:[*_]{1,2})?)?\s*(.*)$/i;

/** Markdown and other unreadable bits out; one paragraph per blank-line block. */
export function plainForSpeech(input: string): string {
  let s = String(input ?? '').replace(/\r\n?/g, '\n');
  s = s.replace(/```[\s\S]*?(```|$)/g, '\n'); // fenced code
  s = s.replace(/<[^>]+>/g, ' '); // html tags
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' '); // images
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'); // links -> their text
  s = s.replace(/\bhttps?:\/\/\S+/gi, ' '); // bare urls
  s = s.replace(/`([^`]*)`/g, '$1'); // inline code
  const lines = s.split('\n').map((line) => {
    if (/^\s*\|.*\|\s*$/.test(line) || /^\s*[-:| ]{3,}\s*$/.test(line)) return ''; // tables and rules
    let l = line.replace(/^\s*#{1,6}\s+/, ''); // headings
    l = l.replace(/^\s*>\s?/, ''); // quotes
    const bullet = /^\s*(?:[-*+•]|\d+[.)])\s+/.test(l);
    l = l.replace(/^\s*(?:[-*+•]|\d+[.)])\s+/, '');
    l = l.replace(/(\*\*|__)(.*?)\1/g, '$2').replace(/(\*|_)(\S(?:.*?\S)?)\1/g, '$2');
    l = l.replace(/\s+/g, ' ').trim();
    // List items become sentences, so the voice pauses between them.
    if (bullet && l && !/[.!?:;…]$/.test(l)) l += '.';
    return l;
  });
  return lines
    .join('\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

function findSummary(input: string): string | null {
  const lines = String(input ?? '').replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = SUMMARY_LINE.exec(lines[i]);
    if (!m) continue;
    const rest = m[2].trim();
    if (rest) return rest;
    // Heading or label alone on its line: the summary is the next block.
    const block: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].trim()) {
        if (block.length) break;
        continue;
      }
      if (/^\s*#{1,6}\s/.test(lines[j]) && block.length) break;
      block.push(lines[j]);
    }
    if (block.length) return block.join('\n');
  }
  return null;
}

/** Whole sentences that fit in `max` characters; a single long sentence is cut at a word and ends with "…". */
function fitSentences(text: string, max: number): string {
  const sentences = text.match(/[^.!?…]+(?:[.!?…]+["')\]]*|$)\s*/g) ?? [text];
  let out = '';
  for (const s of sentences) {
    if ((out + s).trim().length > max) break;
    out += s;
  }
  out = out.trim();
  if (out) return out;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,;:–—-]+$/, '') + '…';
}

/** The text to speak for an answer, at most `maxChars` characters. */
export function speechText(input: string, maxChars = 400): SpeechCut {
  const max = Math.max(40, Math.floor(maxChars));
  const full = plainForSpeech(input);
  if (!full) return { text: '', source: 'empty', truncated: false };
  if (full.length <= max) return { text: full.replace(/\n\n/g, ' '), source: 'full', truncated: false };
  const summaryRaw = findSummary(input);
  if (summaryRaw) {
    const summary = plainForSpeech(summaryRaw).replace(/\n\n/g, ' ');
    if (summary) return { text: summary.length <= max ? summary : fitSentences(summary, max), source: 'summary', truncated: true };
  }
  const first = full.split('\n\n')[0];
  if (first.length <= max) return { text: first, source: 'paragraph', truncated: true };
  return { text: fitSentences(first, max), source: 'sentences', truncated: true };
}
