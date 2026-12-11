import { ChangeDetectionStrategy, Component, HostListener, OnInit, signal } from '@angular/core';
import { EmblemComponent } from './emblem.component';

// Once per app run (the window can be reopened several times).
let played = false;

// Plus 0.5 s of fade.
const SHOW_MS = 1100;

@Component({
  selector: 'app-intro',
  imports: [EmblemComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (show()) {
      <div class="intro" [class.out]="leaving()" (click)="finish()" role="presentation">
        <app-emblem class="emblem" />
      </div>
    }
  `,
  styles: `
    .intro {
      position: fixed;
      inset: 0;
      z-index: 9999;
      display: grid;
      place-items: center;
      background: var(--bg);
      cursor: pointer;
      animation: in 0.25s ease-out both;
    }
    .intro.out {
      animation: out 0.5s ease-in forwards;
    }
    .emblem {
      width: 64px;
      height: 128px;
      opacity: 0;
      transform: translateY(10px);
      animation: emblem 0.6s cubic-bezier(0.2, 0.7, 0.2, 1) 0.1s forwards;
      filter: drop-shadow(0 0 10px rgba(227, 154, 91, 0.3));
    }
    @keyframes in {
      from {
        opacity: 0;
      }
      to {
        opacity: 1;
      }
    }
    @keyframes out {
      to {
        opacity: 0;
      }
    }
    @keyframes emblem {
      to {
        opacity: 1;
        transform: none;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .intro,
      .emblem {
        animation-duration: 0.01s;
        animation-delay: 0s;
      }
    }
  `,
})
export class IntroComponent implements OnInit {
  protected readonly show = signal(false);
  protected readonly leaving = signal(false);
  private timers: ReturnType<typeof setTimeout>[] = [];
  private readonly onVisible = (): void => {
    if (document.visibilityState === 'visible') this.start();
  };

  ngOnInit(): void {
    if (played) return;
    // The app opens hidden in the tray: the animation starts only when the window shows.
    if (document.visibilityState === 'visible') this.start();
    else document.addEventListener('visibilitychange', this.onVisible);
  }

  private start(): void {
    if (played) return;
    played = true;
    document.removeEventListener('visibilitychange', this.onVisible);
    this.show.set(true);
    this.timers.push(setTimeout(() => this.finish(), SHOW_MS));
  }

  @HostListener('window:keydown')
  protected onKey(): void {
    this.finish();
  }

  protected finish(): void {
    if (!this.show() || this.leaving()) return;
    this.timers.forEach(clearTimeout);
    this.leaving.set(true);
    this.timers = [setTimeout(() => this.show.set(false), 500)];
  }
}
