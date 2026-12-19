import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { useTool } from './query';
import type { BuildRow, ListBuilds } from './tool-types';

// One empty array for every render while loading: a new [] each time would re-register palette commands forever.
const NO_BUILDS: BuildRow[] = [];

/**
 * The build the canvas shows: `?build=<id>` in the address, else the backend's active build. Every area reads it
 * from here so the selection survives switching areas and the command palette can change it.
 */
export function useSelectedBuild() {
  const [params, setParams] = useSearchParams();
  const list = useTool<ListBuilds>('list_builds');
  const fromUrl = params.get('build');
  const builds = list.data?.builds ?? NO_BUILDS;
  const id = (fromUrl && builds.some((b) => b.id === fromUrl) ? fromUrl : null) ?? list.data?.active ?? builds[0]?.id ?? null;
  const select = useCallback(
    (next: string) =>
      setParams((prev) => {
        const p = new URLSearchParams(prev);
        p.set('build', next);
        return p;
      }),
    [setParams],
  );
  return { id, build: builds.find((b) => b.id === id) ?? null, builds, list, select };
}
