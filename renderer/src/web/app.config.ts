import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withHashLocation } from '@angular/router';
import { routes } from './app.routes';
import { ConfigService } from './background/config.service';
import { UpdateService } from './background/update.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withHashLocation()),
    provideAppInitializer(async () => {
      const config = inject(ConfigService);
      const updates = inject(UpdateService);
      await config.load();
      updates.start();
    }),
  ],
};
