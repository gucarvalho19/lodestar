function itemSlug(name: string): string {
  return name
    .replace(/['’]/g, '')
    .replace(/[^A-Za-z0-9-]+/g, '_')
    .replace(/^_|_$/g, '');
}

export function itemIconPath(name: string): string {
  return `icons/quest/${itemSlug(name)}.webp`;
}

// Shorter names are too generic to spot in free text ("Gold").
export const MIN_TEXT_NAME = 5;
