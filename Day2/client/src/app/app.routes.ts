import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'intake' },
  {
    path: 'intake',
    title: 'Intake Agent',
    loadComponent: () => import('./pages/intake/intake.component').then((m) => m.IntakeComponent),
  },
  { path: '**', redirectTo: 'intake' },
];
