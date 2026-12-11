import { Directive, ElementRef, HostListener, inject, output } from '@angular/core';

// Put it on the container that has the button AND the panel. App rule: clicking outside always closes.
@Directive({ selector: '[appClickOutside]' })
export class ClickOutsideDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly appClickOutside = output<void>();

  @HostListener('document:mousedown', ['$event'])
  protected onDown(ev: MouseEvent): void {
    if (!this.host.nativeElement.contains(ev.target as Node)) this.appClickOutside.emit();
  }

  @HostListener('document:keydown.escape')
  protected onEsc(): void {
    this.appClickOutside.emit();
  }
}
