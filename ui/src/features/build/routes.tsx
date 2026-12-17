import type { RouteObject } from 'react-router';
import { AreaPlaceholder } from '@/components/area-placeholder';
import { BuildHome } from './BuildHome';

/** Routes of this folder, under the shell. Only this folder edits this file. */
export const buildRoutes: RouteObject[] = [
  { path: 'copilot', element: <BuildHome /> },
  { path: 'copilot/build', element: <AreaPlaceholder areaId="build" /> },
  { path: 'copilot/item', element: <AreaPlaceholder areaId="item" /> },
  { path: 'copilot/progression', element: <AreaPlaceholder areaId="plan" /> },
  { path: 'copilot/market', element: <AreaPlaceholder areaId="market" /> },
];
