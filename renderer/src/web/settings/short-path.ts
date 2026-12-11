export function shortPath(file: string | null | undefined): string {
  if (!file) return '';
  const parts = file.split(/[\\/]/);
  return parts.length > 3 ? '…\\' + parts.slice(-3).join('\\') : file;
}
