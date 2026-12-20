import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PobManagedReply, PobManagedStatus } from '@ipc/pob-managed';
import type { T } from '@/i18n/i18n';
import { bridge } from '@/lib/bridge';
import { known, STATUS_KEY } from './lib';

export const POB_MANAGED_KEY = ['pob-managed', 'status'] as const;

/**
 * The managed PoB2 copy as the main process has it (ipc/pob-managed.ts). Progress and the end of a download arrive
 * as events; when the version in use or the origin changes, the Build Lab status is read again (another PoB2 folder).
 */
export function usePobManaged() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: POB_MANAGED_KEY, queryFn: async () => (await bridge.pobManaged.status()).status });
  useEffect(
    () =>
      bridge.pobManaged.onChanged((next) => {
        const before = qc.getQueryData<PobManagedStatus>(POB_MANAGED_KEY);
        qc.setQueryData(POB_MANAGED_KEY, next);
        if (before && (before.source !== next.source || before.current?.version !== next.current?.version)) void qc.invalidateQueries({ queryKey: STATUS_KEY });
      }),
    [qc],
  );
  return query;
}

/** Runs one bridge call, keeps the answered state, and gives back the refusal code (or '' when it went through). */
export function usePobManagedAction() {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const run = async (call: () => Promise<PobManagedReply>): Promise<string> => {
    setPending(true);
    try {
      const before = qc.getQueryData<PobManagedStatus>(POB_MANAGED_KEY);
      const reply = await call();
      qc.setQueryData(POB_MANAGED_KEY, reply.status);
      if (!before || before.source !== reply.status.source || before.current?.version !== reply.status.current?.version) void qc.invalidateQueries({ queryKey: STATUS_KEY });
      return reply.ok ? '' : reply.code;
    } catch {
      return 'FAILED';
    } finally {
      setPending(false);
    }
  };
  return { run, pending };
}

export function managedError(t: T, code: string): string {
  return known(t, `settings.pob.m.err.${code}`) ?? t('settings.pob.m.err.other', { code });
}
