import type { RouteObject } from 'react-router';
import { CampaignPage } from './CampaignPage';

/**
 * Routes of this folder, under the shell. Only this folder edits this file. The HUD (#/hud) is not here: its window
 * draws HudPage alone, without the shell (src/main.tsx).
 */
export const campaignRoutes: RouteObject[] = [{ path: 'campanha', element: <CampaignPage /> }];
