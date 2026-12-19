import type { RouteObject } from 'react-router';
import { BuildHome } from './BuildHome';
import { AreaFallback } from './shared';
// Registers this folder's simulated tools (used only by the simulated bridge of `npm run ui:dev`).
import './mock';

/**
 * Routes of this folder, under the shell. Only this folder edits this file. The Overview is the app's first screen and
 * loads with it; the other areas load on first visit (their code, including the price chart, stays out of the start).
 */
export const buildRoutes: RouteObject[] = [
  { path: 'copilot', element: <BuildHome /> },
  { path: 'copilot/build', HydrateFallback: AreaFallback, lazy: async () => ({ Component: (await import('./BuildPage')).BuildPage }) },
  { path: 'copilot/item', HydrateFallback: AreaFallback, lazy: async () => ({ Component: (await import('./ItemPage')).ItemPage }) },
  { path: 'copilot/progression', HydrateFallback: AreaFallback, lazy: async () => ({ Component: (await import('./ProgressionPage')).ProgressionPage }) },
  { path: 'copilot/market', HydrateFallback: AreaFallback, lazy: async () => ({ Component: (await import('./MarketPage')).MarketPage }) },
];
