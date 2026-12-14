const LAST_CHAT = 'gde.copilot.lastChat';

type Row = { id: string; title: string };

export function chatHistory(rows: Row[], overlayPrompts: string[]) {
  // Antes do prefixo, a janela usava UUID e sempre enviava a mesma pergunta.
  // O IPC omite context.mode e o agente limita o título a 80 caracteres.
  const titles = overlayPrompts.map((text) => (text.length > 80 ? text.slice(0, 79) + '…' : text));
  return rows.filter(
    ({ id, title }) => !id.startsWith('overlay_') && (id.startsWith('chat_') || !titles.includes(title)),
  );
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
