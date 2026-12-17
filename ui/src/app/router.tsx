import { createHashRouter, Navigate } from 'react-router';
import { RouteError } from '@/components/route-error';
import { buildRoutes } from '@/features/build/routes';
import { labRoutes } from '@/features/lab/routes';
import { settingsRoutes } from '@/features/settings/routes';
import { AppShell } from './shell/AppShell';

/**
 * Hash routes, because the packaged app loads index.html from disk. The main process opens #/copilot,
 * #/configuracoes?s=copilot and #/ajuda: those three paths must keep existing.
 * Each feature folder owns its routes file; this one only composes them. The agent lives in the shell, not a route.
 */
export const router = createHashRouter([
  {
    path: '/',
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Navigate to="/copilot" replace /> },
      ...buildRoutes,
      ...labRoutes,
      ...settingsRoutes,
      { path: '*', element: <Navigate to="/copilot" replace /> },
    ],
  },
]);
