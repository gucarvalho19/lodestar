import type { RouteObject } from 'react-router';
import { HelpPage } from './HelpPage';
import { NotesPage } from './NotesPage';
import { SettingsPage } from './SettingsPage';

/** Routes of this folder, under the shell. Only this folder edits this file. */
export const settingsRoutes: RouteObject[] = [
  { path: 'copilot/notes', element: <NotesPage /> },
  { path: 'configuracoes', element: <SettingsPage /> },
  { path: 'ajuda', element: <HelpPage /> },
];
