import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router';
import { TooltipProvider } from '@/components/ui/tooltip';
import { CommandProvider } from '@/app/commands';
import { router } from '@/app/router';
import { ThemeProvider } from '@/app/theme';
import { I18nProvider } from '@/i18n/i18n';
import { queryClient } from '@/lib/query';
import './index.css';

createRoot(document.getElementById('root')!).render(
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
