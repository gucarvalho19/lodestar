import type { I18n } from '../i18n/i18n';
import type { PobService } from './pob.service';

type PobInstallState = 'ok' | 'bad' | 'missing';

export function pobInstallState(pob: PobService): PobInstallState {
  if (!pob.pobConfig().pobPath) return 'missing';
  return pob.validation()?.valid === false ? 'bad' : 'ok';
}

export function pobInstallText(pob: PobService, i18n: I18n): string {
  const state = pobInstallState(pob);
  if (state === 'missing') return i18n.t('pob.install.missing');
  if (state === 'bad') return i18n.t('pob.install.invalid');
  const v = pob.validation()?.version;
  return v && v !== 'unknown' ? i18n.t('pob.install.ok', { v }) : i18n.t('pob.install.okNoVer');
}
