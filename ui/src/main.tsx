import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router';
import { TooltipProvider } from '@/components/ui/tooltip';
import { CommandProvider } from '@/app/commands';
import { router } from '@/app/router';
import { ThemeProvider } from '@/app/theme';
import { HudPage } from '@/features/campaign/HudPage';
import { I18nProvider } from '@/i18n/i18n';
import { queryClient } from '@/lib/query';
import './index.css';

const root = createRoot(document.getElementById('root')!);

// The campaign HUD window (main/src/campaign/hud-window.cjs) loads the same page at #/hud: transparent, always dark,
// none of the app's providers (it gets everything from the main window through the bridge).
if (location.hash.startsWith('#/hud')) {
  document.documentElement.classList.add('dark', 'hud');
  document.documentElement.style.colorScheme = 'dark';
  root.render(
    <StrictMode>
      <HudPage />
    </StrictMode>,
  );
} else {
  root.render(
    <StrictMode>
      <ThemeProvider>
        <I18nProvider>
          <QueryClientProvider client={queryClient}>
            <TooltipProvider delayDuration={300}>
              <CommandProvider>
                <RouterProvider router={router} />
              </CommandProvider>
            </TooltipProvider>
          </QueryClientProvider>
        </I18nProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}
