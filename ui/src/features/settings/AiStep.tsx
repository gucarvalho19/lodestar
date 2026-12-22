import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2Icon } from '@/components/icons';
import type { Provider, Status } from '@ipc/copilot';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/i18n/i18n';
import { cn } from '@/lib/utils';
import { providerReason, saveConfig, useStatusAction } from './lib';
import { ProviderPicker } from './ProviderBlock';
import { Note } from './shared';

/**
 * The AI step of the first-steps guide (features/onboarding, D40): pick a provider; the key (Anthropic, OpenAI
 * compatible) and the address go with the same save. It says what leaves the computer and can be left for later.
 */
export function AiStep({ status, onDone, onSkip }: { status: Status; onDone(): void; onSkip(): void }) {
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
        <Button size="sm" variant="outline" disabled={action.isPending} onClick={onSkip}>
          {t('settings.first.noAi')}
        </Button>
      </div>
    </div>
  );
}
