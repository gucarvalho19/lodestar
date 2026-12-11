import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { CLASS_ICON } from './regex';
import { RegexState } from './regex.state';
import { VENDOR_CLASSES } from './vendor-regex';

@Component({
  selector: 'app-regex-vendor-equip',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-vendor-equip.component.html',
  styleUrl: './regex-common.scss',
})
export class RegexVendorEquipComponent {
  protected readonly state = inject(RegexState);
  protected readonly classGroups = VENDOR_CLASSES;
  protected readonly icon = CLASS_ICON;
}
