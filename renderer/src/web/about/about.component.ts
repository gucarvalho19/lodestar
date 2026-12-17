import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { bridge } from '../background/bridge';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';

export const GITHUB_URL = 'https://github.com/gucarvalho19/lodestar';

/** Help and About: what the Build Lab is, how to start, what it does not do, licences and the notice GGG asks for. */
@Component({
  selector: 'app-about',
  imports: [TPipe, IconComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './about.component.html',
  styleUrl: './about.component.scss',
})
export class AboutComponent {
  protected readonly repoUrl = GITHUB_URL;
  protected readonly licenseUrl = `${GITHUB_URL}/blob/main/LICENSE`;
  protected readonly noticeUrl = `${GITHUB_URL}/blob/main/NOTICE.md`;
  protected readonly guiaUrl = 'https://github.com/zahduk/guia-do-exilado';
  protected readonly pobUrl = 'https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2';
  protected readonly steps = ['about.step.pob', 'about.step.provider', 'about.step.build', 'about.step.ask'];
  protected readonly limits = ['about.no.game', 'about.no.memory', 'about.no.screen', 'about.no.automation'];

  protected open(url: string): void {
    void bridge.files.openExternal(url);
  }
}
