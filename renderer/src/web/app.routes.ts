import { Routes } from '@angular/router';

// `copilot` is the Build Lab (the folder and the IPC keep the name the backend has: main/src/copilot).
export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./shell/shell.component').then((m) => m.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'copilot' },
      { path: 'copilot', loadComponent: () => import('./copilot/studio.component').then((m) => m.StudioComponent) },
      { path: 'configuracoes', loadComponent: () => import('./settings/settings.component').then((m) => m.SettingsComponent) },
      { path: 'ajuda', loadComponent: () => import('./about/about.component').then((m) => m.AboutComponent) },
    ],
  },
  { path: '**', redirectTo: 'copilot' },
];
