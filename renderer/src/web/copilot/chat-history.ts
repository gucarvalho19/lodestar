const LAST_CHAT = 'gde.copilot.lastChat';

type Row = { id: string; mode?: string };

// A lista traz o modo da conversa; as avaliações da janela de item (overlay)
// ficam fora do histórico do chat. O prefixo cobre uma lista sem o campo.
export function chatHistory<T extends Row>(rows: T[]): T[] {
  return rows.filter(({ id, mode }) => (mode ?? 'chat') === 'chat' && !id.startsWith('overlay_'));
}

export function lastChat(rows: Row[]): string {
  try {
    const saved = localStorage.getItem(LAST_CHAT);
    if (saved && rows.some(({ id }) => id === saved)) return saved;
  } catch {
    // Sem preferências, a lista já vem em ordem de atualização.
  }
  return rows[0]?.id ?? '';
}

export function rememberChat(id: string) {
  if (!id) return;
  try {
    localStorage.setItem(LAST_CHAT, id);
  } catch {
    // O chat também funciona sem armazenamento local.
  }
}
