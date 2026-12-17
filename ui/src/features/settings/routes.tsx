import type { RouteObject } from 'react-router';
import { AreaPlaceholder } from '@/components/area-placeholder';
import { HelpPage } from './HelpPage';
import { SettingsPage } from './SettingsPage';

/** Routes of this folder, under the shell. Only this folder edits this file. */
export const settingsRoutes: RouteObject[] = [
  { path: 'copilot/notes', element: <AreaPlaceholder areaId="notes" /> },
  { path: 'configuracoes', element: <SettingsPage /> },
  { path: 'ajuda', element: <HelpPage /> },
];
