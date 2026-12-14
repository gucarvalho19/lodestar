import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, inject } from '@angular/core';
import { bridge } from '../background/bridge';
import { TPipe } from '../i18n/i18n';
import { ActionBarComponent } from './action-bar/action-bar.component';
import { PriceEstimateComponent } from './action-bar/price-estimate.component';
import { ResultOptionsComponent } from './action-bar/result-options.component';
import { ItemFiltersComponent } from './filters/item-filters.component';
import { StatListComponent } from './filters/stat-list.component';
import { ItemTitleComponent } from './header/item-title.component';
import { PriceTopbarComponent } from './header/price-topbar.component';
import { AugmentEditorComponent } from './item-editor/augment-editor.component';
import { CatalystEditorComponent } from './item-editor/catalyst-editor.component';
import { PriceCheckState } from './price-check.state';
import { ExchangeHeaderComponent } from './trade/exchange-header.component';
import { PriceService } from './trade/price.service';
import { TradeBulkComponent } from './trade/trade-bulk.component';
import { TradeListingComponent } from './trade/trade-listing.component';

// The window only queries when the player presses the hotkey or "Search".
@Component({
  selector: 'app-price-check',
  imports: [
    TPipe,
    PriceTopbarComponent,
    ItemTitleComponent,
    ExchangeHeaderComponent,
    ItemFiltersComponent,
    AugmentEditorComponent,
    CatalystEditorComponent,
    StatListComponent,
    ActionBarComponent,
    PriceEstimateComponent,
    ResultOptionsComponent,
    TradeBulkComponent,
    TradeListingComponent,
  ],
  providers: [PriceCheckState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './price-check.component.html',
  styleUrl: './price-check.component.scss',
})
export class PriceCheckComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  protected state = inject(PriceCheckState);
  protected svc = inject(PriceService);
  private unsub: (() => void) | null = null;
  private ro: ResizeObserver | null = null;

  constructor() {
    document.body.classList.add('hud-mode');
    this.unsub = bridge.price.onShow((p) => void this.state.start(p.text));
    // Warm-up so the first check does not wait for the network; a failure here is reported again by the check itself.
    void this.svc.prepare().catch(() => null);
  }

  ngAfterViewInit(): void {
    const panel = this.host.nativeElement as HTMLElement;
    this.ro = new ResizeObserver(() => {
      const el = panel.querySelector('.card') as HTMLElement | null;
      if (el) bridge.price.size(Math.ceil(el.getBoundingClientRect().height) + 8);
    });
    this.ro.observe(panel);
  }

  ngOnDestroy(): void {
    this.unsub?.();
    this.ro?.disconnect();
  }

  @HostListener('document:keydown.escape')
  protected close(): void {
    bridge.price.close();
  }
}
