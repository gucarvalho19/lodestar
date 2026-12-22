import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { RouteIcon } from '@/components/icons';
import { useRegisterCommands, type Command } from '@/app/commands';
import { useRoles } from '@/features/build/hooks';
import { useI18n } from '@/i18n/i18n';
import { useCopilotStatus } from '@/lib/status';
import type { Facts } from './state';

export const GUIDE_PATH = '/primeiros-passos';

/** What is already in place, from `copilot.status()` and `list_builds`. `ready` is false until both have answered. */
export function useOnboardingFacts() {
  const status = useCopilotStatus();
  const roles = useRoles();
  const s = status.data;
  const facts: Facts = {
    pob: !!s?.pob,
    ai: !!s?.config.provider && !!s?.config.enabled,
    reference: !!roles.reference,
    character: !!roles.character,
    builds: roles.builds.length,
  };
  return { facts, ready: !!s && roles.list.isSuccess, status, ...roles };
}

/** "Open the first steps" in the command palette (Ctrl+K), on every screen. */
export function useOnboardingCommands() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const items = useMemo<Command[]>(
    () => [{ id: 'onboarding.open', label: t('onboarding.cmd.open'), icon: RouteIcon, keywords: ['onboarding', 'primeiros passos', 'first steps', 'guia', 'guide', 'tutorial', 'começar'], run: () => navigate(GUIDE_PATH) }],
    [t, navigate],
  );
  useRegisterCommands('onboarding', t('onboarding.title'), items);
}
