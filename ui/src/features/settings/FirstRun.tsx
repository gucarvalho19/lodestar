import { useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, Loader2Icon } from '@/components/icons';
import type { Provider, Status } from '@ipc/copilot';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/i18n/i18n';
import { cn } from '@/lib/utils';
import { providerReason, saveConfig, useStatusAction } from './lib';
import { PobBlock } from './PobBlock';
import { ProviderPicker } from './ProviderBlock';
import { Note } from './shared';

const STEPS = ['pob', 'ai', 'done'] as const;

/**
 * First use (no provider and no PoB2 folder): three short steps instead of the whole settings page. Each step says
 * what leaves the computer, the AI step can be skipped, and "see all settings" leaves at any time.
 */
export function FirstRun({ status, onLeave }: { status: Status; onLeave(): void }) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);
  const id = STEPS[step]!;
  const pobDone = !!status.pob;
  const aiDone = !!status.config.provider && status.config.enabled;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t('settings.first.title')}</h2>
        <p className="mt-1 text-[0.8125rem] text-muted-foreground">{t('settings.first.sub')}</p>
      </div>

      <ol className="grid grid-cols-3 gap-2" aria-label={t('settings.first.step', { n: step + 1, total: STEPS.length })}>
        {STEPS.map((s, i) => {
          const done = (s === 'pob' && pobDone) || (s === 'ai' && aiDone) || (s === 'done' && step === 2);
          return (
            <li key={s} aria-current={i === step ? 'step' : undefined} className={cn('flex flex-col gap-1.5 border-t-2 pt-2', i === step ? 'border-primary' : done ? 'border-gain/60' : 'border-border')}>
              <span className="flex items-center gap-1.5 text-[0.6875rem] text-subtle-foreground tabular-nums">
                {done && i !== step ? <CheckIcon className="size-3 text-gain" /> : null}
                {t('settings.first.step', { n: i + 1, total: STEPS.length })}
              </span>
              <span className={cn('text-[0.8125rem]', i === step ? 'font-medium' : 'text-muted-foreground')}>{t(`settings.first.${s}`)}</span>
            </li>
          );
        })}
      </ol>

      <div className="rounded-xl border bg-card p-5">
        {id === 'pob' && (
          <div className="flex flex-col gap-4">
            <p className="text-[0.8125rem] text-muted-foreground">{t('settings.first.pob.d')}</p>
            <PobBlock status={status} compact onSaved={() => setStep(1)} />
            <p className="text-xs text-muted-foreground">{t('settings.first.pob.egress')}</p>
          </div>
        )}
        {id === 'ai' && <AiStep status={status} onDone={() => setStep(2)} />}
        {id === 'done' && (
          <div className="flex flex-col gap-4">
            <p className="text-[0.8125rem]">{t('settings.first.done.d')}</p>
            <ul className="flex flex-col gap-1.5 text-[0.8125rem]">
              <li className="flex items-center gap-2">
                <StepDot ok={pobDone} />
                {pobDone ? t('settings.first.done.pob', { v: status.pob?.version ?? t('settings.pob.versionUnknown') }) : t('settings.pob.none')}
              </li>
              <li className="flex items-center gap-2">
                <StepDot ok={aiDone} />
                {aiDone ? t('settings.first.done.ai', { p: t(`settings.provider.${status.config.provider}`) }) : t('settings.first.done.noAi')}
              </li>
            </ul>
            <ol className="flex flex-col gap-1 border-t pt-3 text-[0.8125rem] text-muted-foreground">
              {(aiDone ? ['import', 'ask', 'keep'] : ['import', 'screens']).map((k, i) => (
                <li key={k} className="flex gap-2">
                  <span className="w-4 shrink-0 text-right text-subtle-foreground tabular-nums">{i + 1}.</span>
                  {t(`settings.first.path.${k}`)}
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-2">
              {pobDone ? (
                <Button asChild size="sm">
                  <Link to="/copilot?import=1">
                    {t('settings.first.import')} <ArrowRightIcon />
                  </Link>
                </Button>
              ) : (
                // Without PoB2 an import cannot be computed: the first thing to do is still step 1.
                <Button size="sm" onClick={() => setStep(0)}>
                  <ArrowLeftIcon /> {t('settings.first.pobFirst')}
                </Button>
              )}
              <Button asChild size="sm" variant="ghost">
                <Link to="/copilot">{t('settings.first.go')}</Link>
              </Button>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-2">
          {step > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setStep(step - 1)}>
              <ArrowLeftIcon /> {t('settings.first.back')}
            </Button>
          )}
          {step === 0 && (
            <Button size="sm" variant="ghost" onClick={() => setStep(1)}>
              {pobDone ? t('settings.first.next') : t('settings.first.skip')}
            </Button>
          )}
        </div>
        <Button size="sm" variant="link" className="text-muted-foreground" onClick={onLeave}>
          {t('settings.first.all')}
        </Button>
      </div>
    </div>
  );
}

function StepDot({ ok }: { ok: boolean }) {
  return <span aria-hidden className={cn('size-2 rounded-full', ok ? 'bg-gain' : 'bg-border-strong')} />;
}

/** Pick a provider; the key (Anthropic, OpenAI compatible) and the address go with the same save. */
function AiStep({ status, onDone }: { status: Status; onDone(): void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const action = useStatusAction();
  const [provider, setProvider] = useState<Provider>(status.config.provider || 'claude-code');
  const [key, setKey] = useState('');
  const [url, setUrl] = useState(status.config.url);
  const [error, setError] = useState('');
  const needsKey = provider === 'anthropic' || provider === 'openai-compatible';
  const hasKey = status.keys.includes(provider);
  const probe = status.providers?.find((p) => p.id === provider);

  const save = () => {
    const typed = key.trim();
    if (typed && /\s/.test(typed)) return setError(t('lab.jev.badKey'));
    setError('');
    action.mutate(() => saveConfig(qc, { provider, model: status.models?.[provider] ?? '', url: provider === 'openai-compatible' ? url.trim() : status.config.url, enabled: true }, typed || undefined), {
      onSuccess: (s) => {
        setKey('');
        const ready = s.providers?.find((p) => p.id === provider);
        if (ready && !ready.ready) setError(providerReason(t, ready.reasonCode));
        else onDone();
      },
      onError: () => setError(t('settings.failed')),
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[0.8125rem] text-muted-foreground">{t('settings.first.ai.d')}</p>
      <ProviderPicker value={provider} status={status} withNone={false} onChange={(p) => {
          setProvider(p);
          setError('');
        }} />
      {provider === 'openai-compatible' && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="first-url" className="text-[0.8125rem]">
            {t('settings.provider.url')}
          </Label>
          <Input id="first-url" type="url" value={url} placeholder="https://…/v1" spellCheck={false} onChange={(e) => setUrl(e.target.value)} className="font-mono text-xs placeholder:font-sans" />
        </div>
      )}
      {needsKey && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="first-key" className="text-[0.8125rem]">
            {t('settings.provider.key')}
          </Label>
          <Input
            id="first-key"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            value={key}
            placeholder={hasKey ? t('settings.provider.key.other') : t('settings.provider.key.new')}
            onChange={(e) => setKey(e.target.value)}
            className="font-mono text-xs placeholder:font-sans"
          />
          <p className={cn('text-xs', hasKey ? 'text-gain' : 'text-muted-foreground')}>{hasKey ? t('settings.provider.key.saved') : t('settings.provider.key.none')}</p>
        </div>
      )}
      {probe && !probe.ready && !needsKey && <p className="text-xs text-warn">{providerReason(t, probe.reasonCode)}</p>}
      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground/80">{t('settings.egress.label')}</span> {t(`settings.provider.egress.${provider}`)}
      </p>
      <Note good={false}>{error}</Note>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={action.isPending || (needsKey && !hasKey && !key.trim()) || (provider === 'openai-compatible' && !url.trim())} onClick={save}>
          {action.isPending && <Loader2Icon className="animate-spin" />}
          {t('settings.first.enable')}
        </Button>
        <Button size="sm" variant="outline" disabled={action.isPending} onClick={onDone}>
          {t('settings.first.noAi')}
        </Button>
      </div>
    </div>
  );
}
