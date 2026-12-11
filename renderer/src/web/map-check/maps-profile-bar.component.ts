import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, SelectOption } from '../ui/select.component';
import { FARM_PRESETS, MapInfoService } from './map-info.service';
import { MapsState } from './maps.state';

type Kind = 'build' | 'farm';

@Component({
  selector: 'app-maps-profile-bar',
  imports: [TPipe, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-profile-bar.component.html',
  styleUrls: ['./shared.scss', './maps-profile-bar.component.scss'],
})
export class MapsProfileBarComponent {
  private maps = inject(MapInfoService);
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  protected readonly state = inject(MapsState);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);

  readonly kind = input.required<Kind>();

  protected readonly options = computed(() => (this.kind() === 'build' ? this.state.buildOptions() : this.state.farmOptions()));
  protected readonly names = computed(() => (this.kind() === 'build' ? this.maps.profileNames() : this.maps.farmNames()));
  protected readonly active = computed(() => {
    const mi = this.cfg.config().mapInfo;
    return this.kind() === 'build' ? mi.profile || 'Padrão' : mi.farmProfile || 'Currency';
  });
  protected readonly form = computed(() => {
    const f = this.state.form();
    return f && f.kind === this.kind() ? f : null;
  });
  protected readonly renaming = computed(() => this.state.renaming()?.kind === this.kind());

  protected readonly presetOptions = computed<SelectOption[]>(() => [
    ...FARM_PRESETS.map((p) => ({ value: p.id, label: this.i18n.t('map.preset.' + p.id) })),
    { value: 'copy', label: this.i18n.t('map.preset.copy') },
  ]);

  protected choose(name: string): void {
    if (this.kind() === 'build') this.maps.switchProfile(name);
    else this.maps.switchFarm(name);
  }

  protected openForm(action: 'new' | 'import'): void {
    this.state.renaming.set(null);
    if (this.form()?.action === action) return this.state.form.set(null);
    this.state.form.set({ kind: this.kind(), action, text: '', preset: 'currency' });
    this.focusField();
  }

  protected patchForm(p: Partial<{ text: string; preset: string }>): void {
    const f = this.state.form();
    if (f) this.state.form.set({ ...f, ...p });
  }

  protected submitForm(): void {
    const f = this.form();
    if (!f) return;
    if (f.action === 'new') {
      if (!f.text.trim()) return;
      if (this.taken(f.text)) return this.state.flash(this.i18n.t('map.profile.exists'));
      if (f.kind === 'build') this.maps.createProfile(f.text);
      else this.maps.createFarm(f.text, f.preset);
      this.state.form.set(null);
      return;
    }
    const name = f.kind === 'build' ? this.maps.importProfile(f.text) : this.maps.importFarm(f.text);
    this.state.flash(name ? this.i18n.t('map.profile.imported', { name }) : this.i18n.t('map.profile.importBad'));
    if (name) this.state.form.set(null);
  }

  protected async exportProfile(): Promise<void> {
    const text = this.kind() === 'build' ? this.maps.exportProfile() : this.maps.exportFarm();
    if (!(await bridge.clipboard.write(text).catch(() => false))) return;
    this.state.flash(this.i18n.t('map.profile.exported'));
  }

  protected startRename(): void {
    this.state.form.set(null);
    this.state.renaming.set({ kind: this.kind(), from: this.active() });
    this.focusField();
  }

  private focusField(): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLInputElement>('.rn, .prof-form .txt')?.focus(), { injector: this.injector });
  }

  // Also as shown on screen (the default risk profile is translated).
  private taken(name: string, except = ''): boolean {
    const t = name.trim().toLowerCase();
    return this.names().some((n) => n !== except && (n.toLowerCase() === t || (this.kind() === 'build' && this.state.profileLabel(n).toLowerCase() === t)));
  }

  protected commitRename(ev: Event): void {
    const r = this.state.renaming();
    if (!r || r.kind !== this.kind()) return;
    const to = (ev.target as HTMLInputElement).value;
    // The default profile is shown translated: leaving that text as is is not a rename.
    if (r.kind === 'build' && to === this.state.profileLabel(r.from)) return void this.state.renaming.set(null);
    if (to.trim() !== r.from && this.taken(to, r.from)) this.state.flash(this.i18n.t('map.profile.exists'));
    else if (r.kind === 'build') this.maps.renameProfile(r.from, to);
    else this.maps.renameFarm(r.from, to);
    this.state.renaming.set(null);
  }

  protected remove(): void {
    const name = this.active();
    if (this.names().length < 2 || !confirm(this.i18n.t('map.profile.deleteConfirm', { name: this.state.profileLabel(name) }))) return;
    if (this.kind() === 'build') this.maps.deleteProfileNamed(name);
    else this.maps.deleteFarmNamed(name);
  }
}
