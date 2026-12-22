import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { UiLang } from '@ipc/types';
import { bridge } from '@/lib/bridge';
import { EN } from './legacy/en';
import { LAB_EN, LAB_PT } from './legacy/lab-text';
import { PT_BR } from './legacy/pt-BR';
import * as agentText from '@/features/agent/text';
import * as buildText from '@/features/build/text';
import * as campaignText from '@/features/campaign/text';
import * as labText from '@/features/lab/text';
import * as onboardingText from '@/features/onboarding/text';
import * as settingsText from '@/features/settings/text';
import { UI_EN, UI_PT } from './ui-text';

type Dict = Record<string, string>;
const prefixed = (dict: Dict, prefix: string): Dict =>
  Object.fromEntries(Object.entries(dict).map(([k, v]) => [`${prefix}${k}`, v]));

/** Each feature folder keeps its own texts (features/<name>/text.ts) under the prefix `<name>.`. */
const FEATURES = { agent: agentText, build: buildText, campaign: campaignText, lab: labText, onboarding: onboardingText, settings: settingsText };
const featureTexts = (lang: 'PT' | 'EN'): Dict =>
  Object.assign({}, ...Object.entries(FEATURES).map(([name, m]) => prefixed(m[lang], `${name}.`)));

/**
 * One flat dictionary per language: legacy keys (copied from renderer/), lab screens under `lab.` (from
 * renderer/src/web/copilot/lab/lab-text.ts), the shell's `ui.` keys, then the features' own texts.
 */
const DICTS: Record<UiLang, Dict> = {
  'pt-BR': { ...PT_BR, ...prefixed(LAB_PT, 'lab.'), ...UI_PT, ...featureTexts('PT') },
  en: { ...EN, ...prefixed(LAB_EN, 'lab.'), ...UI_EN, ...featureTexts('EN') },
};

export type Params = Record<string, string | number>;
export type T = (key: string, params?: Params) => string;

interface I18nValue {
  lang: UiLang;
  locale: string;
  t: T;
  /** Count-aware: uses `<key>.one` when n is 1 and that key exists, else `<key>` with {n}. */
  tn(key: string, n: number, params?: Params): string;
  setLang(lang: UiLang): void;
}

const I18nContext = createContext<I18nValue | null>(null);

export function translate(lang: UiLang, key: string, params?: Params): string {
  let text = DICTS[lang][key] ?? DICTS['pt-BR'][key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, String(v));
  return text;
}

/** The language lives in the app config (`ui.lang`), the same field the Angular UI uses. */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<UiLang>('pt-BR');

  useEffect(() => {
    let alive = true;
    void bridge.config.get().then((cfg) => {
      if (alive && (cfg?.ui?.lang === 'en' || cfg?.ui?.lang === 'pt-BR')) setLangState(cfg.ui.lang);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: UiLang) => {
    setLangState(next);
    void bridge.config.get().then((cfg) => {
      const full = {
        version: cfg?.version ?? 1,
        updates: { autoCheck: cfg?.updates?.autoCheck ?? true },
        ui: { appScale: cfg?.ui?.appScale ?? 1, lang: next },
        window: { disableGpu: cfg?.window?.disableGpu ?? false },
      };
      return bridge.config.set(full);
    });
  }, []);

  const value = useMemo<I18nValue>(
    () => ({
      lang,
      locale: lang === 'en' ? 'en-US' : 'pt-BR',
      t: (key, params) => translate(lang, key, params),
      tn: (key, n, params) => {
        const one = `${key}.one`;
        return n === 1 && DICTS[lang][one] ? translate(lang, one, params) : translate(lang, key, { n, ...params });
      },
      setLang,
    }),
    [lang, setLang],
  );
  return <I18nContext value={value}>{children}</I18nContext>;
}

export function useI18n(): I18nValue {
  const ctx = use(I18nContext);
  if (!ctx) throw new Error('useI18n outside I18nProvider');
  return ctx;
}
