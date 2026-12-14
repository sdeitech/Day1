import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', redirectTo: 'chat', pathMatch: 'full' },
  {
    path: 'chat',
    title: 'Smart Agent',
    loadComponent: () => import('./pages/chat/chat.component').then((m) => m.ChatComponent),
  },
  { path: '**', redirectTo: 'chat' },
];
