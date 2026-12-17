import type { RouteObject } from 'react-router';
import { AreaPlaceholder } from '@/components/area-placeholder';

/** Routes of this folder, under the shell. Only this folder edits this file. */
export const labRoutes: RouteObject[] = [
  { path: 'copilot/lab', element: <AreaPlaceholder areaId="lab" /> },
  { path: 'copilot/revisions', element: <AreaPlaceholder areaId="revisions" /> },
];
