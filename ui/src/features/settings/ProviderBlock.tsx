import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2Icon, CircleDashedIcon, Loader2Icon } from '@/components/icons';
import type { Config, Provider, Status } from '@ipc/copilot';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/i18n/i18n';
import { copilot } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { PROVIDERS, providerReason, saveConfig, STATUS_KEY, useStatusAction } from './lib';
import { Block, Note, Row, SecretField, StateBadge } from './shared';

const NONE = 'none';

type Form = Pick<Config, 'provider' | 'model' | 'url' | 'enabled' | 'language'>;
const formOf = (c: Config): Form => ({ provider: c.provider, model: c.model, url: c.url, enabled: c.enabled, language: c.language });

/**
 * Provider, model, address, key, answer language and the agent switch (renderer/src/web/copilot/settings.component).
 * The form is saved with one button; the key has its own field and is never shown back.
 */
export function ProviderBlock({ status }: { status: Status }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const action = useStatusAction();
  const [form, setForm] = useState<Form>(() => formOf(status.config));
  const [result, setResult] = useState<{ good: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const saved = formOf(status.config);
  const savedKey = JSON.stringify(saved);

  // A save elsewhere (first-run steps, another window) moves the form to what is saved.
  const [seen, setSeen] = useState(savedKey);
  if (seen !== savedKey) {
    setSeen(savedKey);
    setForm(saved);
  }

  const dirty = JSON.stringify(form) !== savedKey;
  const busy = action.isPending || testing;
  const p = form.provider;
  const ready = status.providers?.find((x) => x.id === p);
  const hasKey = !!p && status.keys.includes(p);
  const set = (patch: Partial<Form>) => {
    setResult(null);
    setForm((f) => ({ ...f, ...patch }));
  };

  const save = (key?: string | null, then?: 'test') =>
    action.mutate(() => saveConfig(qc, { ...form, enabled: key === null ? false : !!form.provider && form.enabled }, key), {
      onSuccess: async () => {
        if (key === null) return setResult({ good: true, text: t('settings.provider.key.removed') });
        if (then !== 'test') return setResult({ good: true, text: t('cp.saved') });
        setTesting(true);
        try {
          const r = await copilot().test();
          setResult(r.ok ? { good: true, text: t('settings.provider.tested') } : { good: false, text: `${t('settings.provider.testFailed')} ${providerReason(t, r.code, r.error)}` });
          await qc.invalidateQueries({ queryKey: STATUS_KEY });
        } catch {
          setResult({ good: false, text: t('settings.failed') });
        } finally {
          setTesting(false);
        }
      },
      onError: () => setResult({ good: false, text: t('settings.failed') }),
    });

  const tone = !saved.provider || !saved.enabled ? 'off' : status.providers?.find((x) => x.id === saved.provider)?.ready === false ? 'warn' : 'on';

  return (
    <Block
      id="provider"
      title={t('settings.provider.title')}
      desc={t('settings.provider.desc')}
      state={<StateBadge tone={tone}>{t(tone === 'on' ? 'settings.state.on' : tone === 'warn' ? 'settings.provider.notReady' : 'settings.state.off')}</StateBadge>}
      egress={t(`settings.provider.egress.${p || 'none'}`)}
    >
      <ProviderPicker value={p} status={status} onChange={(provider) => set({ provider, model: status.models?.[provider] ?? '', enabled: false })} />

      {p && (
        <div className="flex flex-col gap-4 border-t pt-4">
          {ready && !ready.ready && (
            <p className="rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
              {providerReason(t, ready.reasonCode)} <code className="ml-1 font-mono text-[0.6875rem] text-subtle-foreground">{ready.reasonCode}</code>
            </p>
          )}
          <Row label={t('settings.provider.model')} hint={t(p === 'claude-code' ? 'settings.provider.model.hint.claude-code' : 'settings.provider.model.hint')} htmlFor="cp-model">
            <Input id="cp-model" value={form.model} spellCheck={false} onChange={(e) => set({ model: e.target.value })} className="w-56 font-mono text-xs" />
          </Row>
          {p === 'openai-compatible' && (
            <Row label={t('settings.provider.url')} hint={t('settings.provider.url.hint')} htmlFor="cp-url">
              <Input id="cp-url" type="url" value={form.url} placeholder="https://…/v1" spellCheck={false} onChange={(e) => set({ url: e.target.value })} className="w-72 font-mono text-xs placeholder:font-sans" />
            </Row>
          )}
          {p !== 'claude-code' && (
            <SecretField
              id="cp-key"
              label={t('settings.provider.key')}
              saved={hasKey}
              savedText={t('settings.provider.key.saved')}
              noneText={t('settings.provider.key.none')}
              newPlaceholder={t('settings.provider.key.new')}
              otherPlaceholder={t('settings.provider.key.other')}
              saveText={t('cp.fc.keySave')}
              replaceText={t('cp.fc.keyReplace')}
              removeText={t('cp.remove')}
              busy={busy}
              onSave={(key) => {
                if (/\s/.test(key)) {
                  setResult({ good: false, text: t('lab.jev.badKey') });
                  return false;
                }
                save(key);
              }}
              onRemove={() => save(null)}
              onTyping={() => setResult(null)}
            />
          )}
          <Row label={t('settings.provider.answerLang')} htmlFor="cp-lang">
            <Select value={form.language} onValueChange={(v) => set({ language: v as Config['language'] })}>
              <SelectTrigger id="cp-lang" size="sm" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pt-BR">Português (Brasil)</SelectItem>
                <SelectItem value="en">English</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <Row label={t('settings.provider.enable')} hint={t('settings.provider.enable.hint')} htmlFor="cp-enabled">
            <Switch id="cp-enabled" checked={form.enabled} onCheckedChange={(v) => set({ enabled: v })} />
          </Row>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Button size="sm" disabled={busy || !dirty} onClick={() => save()}>
          {action.isPending && <Loader2Icon className="animate-spin" />}
          {t('settings.provider.save')}
        </Button>
        <Button size="sm" variant="outline" disabled={busy || !form.provider || !form.enabled} onClick={() => save(undefined, 'test')}>
          {testing && <Loader2Icon className="animate-spin" />}
          {t('cp.test')}
        </Button>
        {dirty && !busy && <span className="text-xs text-primary">{t('settings.provider.dirty')}</span>}
        <Note good={!!result?.good} className="basis-full">
          {result?.text}
        </Note>
      </div>
    </Block>
  );
}

/** The three providers and "none" as a radio list, with each one's readiness from the probe. */
export function ProviderPicker({ value, status, onChange, withNone = true }: { value: Provider; status: Status; onChange(p: Provider): void; withNone?: boolean }) {
  const { t } = useI18n();
  const options: Provider[] = withNone ? ['', ...PROVIDERS] : PROVIDERS;
  return (
    <fieldset className="grid gap-1.5 sm:grid-cols-2">
      <legend className="sr-only">{t('settings.provider.label')}</legend>
      {options.map((id) => {
        const checked = value === id;
        const probe = status.providers?.find((x) => x.id === id);
        return (
          <label
            key={id || NONE}
            className={cn(
              'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors hover:border-border-strong has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
              checked && 'border-primary/50 bg-signal-soft hover:border-primary/60',
            )}
          >
            <input type="radio" name="cp-provider" className="sr-only" checked={checked} onChange={() => onChange(id)} />
            {checked ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-primary" /> : <CircleDashedIcon className="mt-0.5 size-4 shrink-0 text-subtle-foreground" />}
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[0.8125rem] font-medium">{t(id ? `settings.provider.${id}` : 'settings.provider.none')}</span>
              {probe && (
                <span className={cn('text-xs', probe.ready ? 'text-gain' : 'text-muted-foreground')}>
                  {probe.ready ? t('settings.provider.ready') : providerReason(t, probe.reasonCode)}
                </span>
              )}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
