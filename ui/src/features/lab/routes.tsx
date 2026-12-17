import type { RouteObject } from 'react-router';
import { CompactPreview } from './CompactPreview';
import { LabPage } from './LabPage';
import { RevisionsPage } from './RevisionsPage';
// Simulated answers of the lab tools for the browser bridge (only used without Electron or with ?mock).
import './mock';

/** Routes of this folder, under the shell. Only this folder edits this file. */
export const labRoutes: RouteObject[] = [
  { path: 'copilot/lab', element: <LabPage /> },
  { path: 'copilot/revisions', element: <RevisionsPage /> },
  // Development only: the compact (chat) form of every lab view.
  ...(import.meta.env.DEV ? [{ path: 'copilot/lab/compact', element: <CompactPreview /> }] : []),
];
