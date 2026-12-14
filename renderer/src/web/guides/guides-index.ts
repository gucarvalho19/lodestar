// Content lives in content/guides/<id>/; npm run content writes guides.generated.ts.
import type { Guide } from './guide-types';
import { GUIDES, GUIDES_EN } from './guides.generated';

export const guidesFor = (lang: string): Guide[] => (lang === 'en' ? GUIDES_EN : GUIDES);
