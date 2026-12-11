import { Routes, UrlMatchResult, UrlSegment } from '@angular/router';
import { adminGuard, authGuard, guestGuard } from './core/guards/auth.guards';

/**
 * Matches `/chat`, `/chat/:agentKey` and `/chat/:agentKey/:conversationId` with a single route so the
 * chat page component is reused (not re-created) while switching agents/conversations.
 */
export function chatMatcher(segments: UrlSegment[]): UrlMatchResult | null {
  if (segments.length < 1 || segments.length > 3 || segments[0].path !== 'chat') return null;
  const posParams: Record<string, UrlSegment> = {};
  if (segments[1]) posParams['agentKey'] = segments[1];
  if (segments[2]) posParams['conversationId'] = segments[2];
  return { consumed: segments, posParams };
}

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'chat' },
  {
    path: 'login',
    title: 'Sign in · Agent Platform',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login.component').then((m) => m.LoginComponent),
  },
  {
    matcher: chatMatcher,
    title: 'Chat · Agent Platform',
    canActivate: [authGuard],
    loadComponent: () => import('./features/chat/chat-page.component').then((m) => m.ChatPageComponent),
  },
  {
    path: 'admin',
    canMatch: [adminGuard],
    loadChildren: () => import('./features/admin/admin.routes').then((m) => m.ADMIN_ROUTES),
  },
  { path: '**', redirectTo: 'chat' },
];
