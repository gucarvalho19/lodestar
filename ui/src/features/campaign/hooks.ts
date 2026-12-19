import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { CampaignSettingsPatch, CampaignStatus } from '@ipc/campaign';
import { useI18n } from '@/i18n/i18n';
import { campaignApi, campaignTracker, startCampaign } from './runtime';
import type { TrackerState, TrackerView } from './tracker';

/** Mounted once in the shell: starts the tracker and keeps its language in step with the app. Draws nothing. */
export function CampaignRuntime() {
  const { lang } = useI18n();
  useEffect(() => startCampaign(lang), [lang]);
  return null;
}

export interface CampaignHook {
  state: TrackerState;
  view: TrackerView;
  tracker: ReturnType<typeof campaignTracker>;
  /** The bridge has the tracker (false only with an old preload). */
  available: boolean;
}

export function useCampaign(): CampaignHook {
  const tracker = campaignTracker();
  const state = useSyncExternalStore(tracker.subscribe, tracker.getState);
  // Derived from the state just read (cheap: a few lookups).
  return { state, view: tracker.view(), tracker, available: !!campaignApi() };
}

/** Settings changes go to the main process; the status it answers is applied at once (the push may come later). */
export function useCampaignSettings() {
  const tracker = campaignTracker();
  return useMemo(() => {
    const apply = (s: CampaignStatus | null) => {
      if (s) tracker.setStatus(s);
      return s;
    };
    return {
      setSettings: async (patch: CampaignSettingsPatch) => apply((await campaignApi()?.setSettings(patch)) ?? null),
      pickLog: async () => apply((await campaignApi()?.pickLog()) ?? null),
      resetHudPosition: async () => (await campaignApi()?.resetHudPosition()) ?? false,
    };
  }, [tracker]);
}
