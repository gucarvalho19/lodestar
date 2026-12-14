import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { bridge } from '../../background/bridge';
import { TPipe } from '../../i18n/i18n';
import { PriceCheckState } from '../price-check.state';
import { PriceService } from '../trade/price.service';

@Component({
  selector: 'app-price-topbar',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './price-topbar.component.html',
  styleUrl: './price-topbar.component.scss',
})
export class PriceTopbarComponent {
  protected state = inject(PriceCheckState);
  protected svc = inject(PriceService);

  protected readonly leagueMenu = signal(false);

  // The window does not steal focus: own list, no <select>.
  protected toggleLeagueMenu(): void {
    const open = !this.leagueMenu();
    this.leagueMenu.set(open);
    if (open) void this.svc.loadLeagues();
  }

  protected chooseLeague(id: string): void {
    this.leagueMenu.set(false);
    this.state.changeLeague(id);
  }

  protected togglePin(): void {
    this.state.pinned.update((v) => !v);
    bridge.price.pin(this.state.pinned());
  }

  protected close(): void {
    bridge.price.close();
  }

  // A click without moving is still a click.
  protected barDown(e: MouseEvent): void {
    const t = e.target as HTMLElement | null;
    if (e.button !== 0 || t?.closest('.pin, .x, .lg-menu')) return;
    const sx = e.screenX;
    const sy = e.screenY;
    let moved = false;
    const onMove = (m: MouseEvent) => {
      if (!moved && Math.hypot(m.screenX - sx, m.screenY - sy) > 4) moved = true;
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
      bridge.price.dragEnd();
      if (!moved) return;
      // Releasing after a drag must not count as a click on the league button.
      const eat = (c: Event) => {
        c.stopPropagation();
        c.preventDefault();
      };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, true), 0);
    };
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
    bridge.price.dragStart();
  }
}
