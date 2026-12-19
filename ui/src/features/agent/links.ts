import type { LabViewRef } from '@/features/lab/LabView';
import { bridge } from '@/lib/bridge';
import { externalUrl } from './summary';

/** Out to the system browser; the main process accepts https only and the app window never navigates. */
export function openExternal(url: string) {
  const safe = externalUrl(url);
  if (safe) void bridge.files.openExternal(safe);
}

/** Click handlers for an <a href> that must leave the app instead of navigating the window. */
export function externalLinkProps(url: string) {
  const go = (e: { preventDefault(): void }) => {
    e.preventDefault();
    openExternal(url);
  };
  return { href: url, rel: 'noreferrer', title: url, onClick: go, onAuxClick: go };
}

/** The lab area's address for a view: the contract with features/lab (`?view=…`). */
export function labHref(view: LabViewRef, build: string | null): string {
  const p = new URLSearchParams({ view: view.type });
  if (view.type === 'experiment' && view.experiment) p.set('experiment', view.experiment);
  if (view.type === 'comparison') {
    if (view.a) p.set('a', view.a);
    if (view.b) p.set('b', view.b);
  }
  const b = view.build || build;
  if (b) p.set('build', b);
  return `/copilot/lab?${p.toString()}`;
}
