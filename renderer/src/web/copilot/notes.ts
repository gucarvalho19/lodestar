import type { NotesApi, NotesChange, NoteTarget } from '../../../../ipc/copilot';

export function noteLength(text: string) {
  return [...text.replace(/[\s\p{Cc}]+/gu, ' ').trim()].length;
}

export function inverse(api: NotesApi, change: NotesChange) {
  const target: NoteTarget = change.build_id
    ? { scope: 'build', build: change.build_id }
    : { scope: 'player' };
  if (change.action === 'add' && change.note) return api.remove({ ...target, id: change.note.id });
  if (change.previous) return api.restore({ ...target, note: change.previous });
  throw Error('Missing note');
}
