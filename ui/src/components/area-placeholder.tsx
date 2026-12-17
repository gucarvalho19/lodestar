import { useLocation } from 'react-router';
import { ALL_AREAS } from '@/app/areas';
import { Page } from '@/components/page';
import { useI18n } from '@/i18n/i18n';

/** Named empty page for an area a later worker builds. Replace it in that area's own folder. */
export function AreaPlaceholder({ areaId }: { areaId: string }) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const area = ALL_AREAS.find((a) => a.id === areaId);
  if (!area) return null;
  const Icon = area.icon;
  return (
    <Page title={t(area.label)} sub={t(area.sub)}>
      <div className="flex min-h-[360px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed text-center">
        <span className="flex size-10 items-center justify-center rounded-lg border bg-card text-muted-foreground">
          <Icon className="size-5" strokeWidth={1.75} />
        </span>
        <div>
          <p className="font-medium">{t('ui.placeholder')}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('ui.placeholder.owner', { dir: `ui/src/${area.owner}` })} <code className="font-mono">#{pathname}</code>
          </p>
          <p className="mt-1 font-mono text-[0.6875rem] text-subtle-foreground">{t('ui.placeholder.calls', { calls: area.calls.join(', ') })}</p>
        </div>
      </div>
    </Page>
  );
}
