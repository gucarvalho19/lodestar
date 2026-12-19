// Hooks and helpers of the build areas (kept apart from the components so Fast Refresh works).
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useI18n } from '@/i18n/i18n';
import { callTool, isMockBridge, ToolError } from '@/lib/bridge';
import { useCopilotStatus } from '@/lib/status';
import type { BuildRow } from '@/lib/tool-types';
import { toolErrorText } from './engine-text';
import { MOCK_TOOL_NAMES } from './mock';

/**
 * A tool this screen may call: the backend lists it in `status().tools` (the old screen checked the same), or, with
 * the simulated bridge, this folder's mock.ts answers it.
 */
export function useToolAvailable(name: string): boolean | undefined {
  const status = useCopilotStatus();
  if (isMockBridge) return MOCK_TOOL_NAMES.has(name) || !!status.data?.tools.includes(name);
  if (!status.data) return undefined;
  return status.data.tools.includes(name);
}

/** The PoB2 version in use (for sentences like "O PoB2 0.26.0 não reconhece…"). */
export function usePobVersion(): string | null {
  return useCopilotStatus().data?.pob?.version ?? null;
}

/** Tell the player what failed in a toast, with the backend's code put in words. */
export function toastToolError(t: ReturnType<typeof useI18n>['t'], error: unknown) {
  const code = error instanceof ToolError ? error.code : null;
  const message = error instanceof Error ? error.message : String(error);
  const sentence = toolErrorText(t, code, message, error instanceof ToolError ? error.details : null);
  toast.error(sentence, { description: sentence !== message ? message : undefined });
}

/** Whole seconds since `active` turned on (0 when off). A plain count while the backend works, not an estimate. */
export function useElapsed(active: boolean): number {
  const [s, setS] = useState(0);
  const [was, setWas] = useState(active);
  if (was !== active) {
    setWas(active);
    setS(0);
  }
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setS((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return active ? s : 0;
}

/** Make the build the backend's active one (`load_build`): the agent and the tools without `build` use it. */
export function useActivateBuild() {
  const { t } = useI18n();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (build: BuildRow) => callTool('load_build', { build: build.id }),
    onSuccess: async (_data, build) => {
      await client.invalidateQueries({ queryKey: ['tool'] });
      toast.success(build.name, { description: t('build.activated') });
    },
    onError: (e) => toastToolError(t, e),
  });
}
