import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { UpdateService } from '../background/update.service';
import { TPipe } from '../i18n/i18n';
import { EmblemComponent } from '../ui/emblem.component';
import { IconComponent } from '../ui/icon.component';

// Width of the three window buttons in window pixels (main-window.cjs draws them over the top bar).
const CAPTION_BUTTONS_PX = 138;

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, TPipe, IconComponent, EmblemComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
  host: { '[style.--caption-w.px]': 'captionWidth()' },
})
export class ShellComponent {
  protected readonly updates = inject(UpdateService);
  private readonly cfg = inject(ConfigService);

  // The page zoom (interface scale) shrinks the window buttons in CSS pixels.
  protected readonly captionWidth = computed(() => CAPTION_BUTTONS_PX / Math.max(0.8, Math.min(1.6, Number(this.cfg.config().ui.appScale) || 1)));

  protected openRelease(url?: string): void {
    if (url) void bridge.files.openExternal(url);
  }
}
