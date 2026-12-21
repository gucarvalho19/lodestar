import { useId, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FolderOpenIcon, LocateFixedIcon, ShieldCheckIcon } from '@/components/icons';
import type { CampaignSettingsPatch, CampaignStatus } from '@ipc/campaign';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/i18n/i18n';
import { formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { campaignApi } from './runtime';
import { useCampaignSettings, type CampaignHook } from './hooks';

/** The tracker's settings: reading the log, the HUD, the route and the timer, and which Client.txt is read. */
export function CampaignSettings({ c }: { c: CampaignHook }) {
  const { t } = useI18n();
  const status = c.state.status;
  const { setSettings, resetHudPosition } = useCampaignSettings();
  if (!status) return null;
  const s = status.settings;
  const set = (patch: CampaignSettingsPatch) => void setSettings(patch);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <section className="overflow-hidden rounded-xl border bg-card">
        <Row title={t('campaign.set.tracking')} desc={t('campaign.set.tracking.desc')}>
          {(id) => <Switch id={id} checked={s.tracking} onCheckedChange={(v) => set({ tracking: v })} />}
        </Row>
        <Row
          title={t('campaign.set.hud')}
          desc={t('campaign.set.hud.desc')}
          disabled={!s.tracking}
          extra={
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="h-5 px-1.5 text-[0.6875rem]">
                {status.hud.visible ? t('campaign.set.hud.visible') : t('campaign.set.hud.hidden')}
              </Badge>
              <Button size="xs" variant="ghost" onClick={() => void resetHudPosition()}>
                <LocateFixedIcon /> {t('campaign.set.hud.reset')}
              </Button>
            </div>
          }
        >
          {(id) => <Switch id={id} checked={s.hud.enabled} disabled={!s.tracking} onCheckedChange={(v) => set({ hud: { enabled: v } })} />}
        </Row>
        <Row title={t('campaign.set.auto')} desc={t('campaign.set.auto.desc')}>
          {(id) => <Switch id={id} checked={s.route.autoAdvance} onCheckedChange={(v) => set({ route: { autoAdvance: v } })} />}
        </Row>
        <Row title={t('campaign.set.timer')} desc={t('campaign.set.timer.desc')}>
          {(id) => <Switch id={id} checked={s.timer.enabled} onCheckedChange={(v) => set({ timer: { enabled: v } })} />}
        </Row>
        <Row title={t('campaign.set.autoStart')} disabled={!s.timer.enabled}>
          {(id) => <Switch id={id} checked={s.timer.autoStart} disabled={!s.timer.enabled} onCheckedChange={(v) => set({ timer: { autoStart: v } })} />}
        </Row>
        {status.env.detection !== 'win32' && (
          <p className="border-t bg-warn-soft px-4 py-2.5 text-xs text-muted-foreground">{t(status.env.detection === 'fake' ? 'campaign.set.detection.fake' : 'campaign.set.detection.none')}</p>
        )}
      </section>

      {s.tracking && <LogFile status={status} />}

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheckIcon className="mt-px size-3.5 shrink-0 text-gain" />
        <span className="max-w-prose">{t('campaign.set.privacy')}</span>
      </p>
    </div>
  );
}

function Row({ title, desc, disabled, extra, children }: { title: string; desc?: string; disabled?: boolean; extra?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={cn('flex items-start justify-between gap-4 border-b px-4 py-3 last:border-b-0', disabled && 'opacity-60')}>
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor={id} className="font-medium">
          {title}
        </Label>
        {desc && <p className="max-w-prose text-xs text-muted-foreground">{desc}</p>}
        {extra}
      </div>
      <div className="pt-0.5">{children(id)}</div>
    </div>
  );
}

/** Which Client.txt is read: found automatically, or picked by the player. */
function LogFile({ status }: { status: CampaignStatus }) {
  const { t, locale } = useI18n();
  const { setSettings, pickLog } = useCampaignSettings();
  const candidates = useQuery({ queryKey: ['campaign', 'candidates'], queryFn: async () => (await campaignApi()?.candidates()) ?? [], staleTime: 30_000 });
  const { log } = status;
  return (
    <section aria-labelledby="campaign-log" className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="campaign-log" className="font-semibold">
          {t('campaign.set.log')}
        </h3>
        <Badge variant="outline" className="h-5 px-1.5 text-[0.6875rem]">
          {log.manual ? t('campaign.set.log.manual') : t('campaign.set.log.auto')}
        </Badge>
      </div>
      <div className="flex flex-col gap-1">
        <p className={cn('text-[0.8125rem]', log.state === 'reading' ? 'text-foreground' : 'text-muted-foreground')}>{t(`campaign.log.${log.state}`, { code: log.error ?? '' })}</p>
        {log.file && <code className="font-mono text-xs break-all text-muted-foreground">{log.file}</code>}
        {log.state === 'not-found' && <p className="max-w-prose text-xs text-muted-foreground">{t('campaign.log.notFound.desc')}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void pickLog()}>
          <FolderOpenIcon /> {t('campaign.set.log.pick')}
        </Button>
        {log.manual && (
          <Button size="sm" variant="ghost" onClick={() => void setSettings({ log: { file: null } })}>
            {t('campaign.set.log.backToAuto')}
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-1.5 border-t pt-3">
        <p className="text-xs font-medium text-muted-foreground">{t('campaign.set.log.found')}</p>
        {candidates.data?.length ? (
          <ul className="flex flex-col gap-1">
            {candidates.data.map((f) => (
              <li key={f.file} className="flex items-center justify-between gap-3 text-xs">
                <span className="min-w-0">
                  <code className="font-mono break-all">{f.file}</code>
                  <span className="ml-2 text-subtle-foreground">{formatRelative(locale, new Date(f.mtime).toISOString())}</span>
                </span>
                {log.file !== f.file && (
                  <Button size="xs" variant="ghost" onClick={() => void setSettings({ log: { file: f.file } })}>
                    {t('campaign.set.log.use')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">{candidates.isPending ? t('campaign.log.searching') : t('campaign.set.log.none')}</p>
        )}
      </div>
    </section>
  );
}
