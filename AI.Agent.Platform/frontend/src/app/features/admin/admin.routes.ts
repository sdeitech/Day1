import { Routes } from '@angular/router';
import { AdminShellComponent } from './admin-shell.component';

export const ADMIN_ROUTES: Routes = [
  {
    path: '',
    component: AdminShellComponent,
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      {
        path: 'dashboard',
        title: 'Dashboard · Admin',
        loadComponent: () => import('./pages/dashboard.component').then((m) => m.DashboardComponent),
      },
      {
        path: 'agents',
        title: 'Agents · Admin',
        loadComponent: () => import('./pages/agents-list.component').then((m) => m.AgentsListComponent),
      },
      {
        path: 'agents/:key',
        title: 'Agent configuration · Admin',
        loadComponent: () => import('./pages/agent-detail.component').then((m) => m.AgentDetailComponent),
      },
      {
        path: 'agents/:key/prompts',
        title: 'Prompts · Admin',
        loadComponent: () => import('./pages/agent-prompts.component').then((m) => m.AgentPromptsComponent),
      },
      {
        path: 'agents/:key/tools',
        title: 'Tools · Admin',
        loadComponent: () => import('./pages/agent-tools.component').then((m) => m.AgentToolsComponent),
      },
      {
        path: 'conversations',
        title: 'Conversations · Admin',
        loadComponent: () => import('./pages/conversations-list.component').then((m) => m.ConversationsListComponent),
      },
      {
        path: 'conversations/:id',
        title: 'Conversation · Admin',
        loadComponent: () => import('./pages/conversation-detail.component').then((m) => m.ConversationDetailComponent),
      },
      {
        path: 'transactions',
        title: 'Transactions · Admin',
        loadComponent: () => import('./pages/transactions.component').then((m) => m.TransactionsComponent),
      },
      {
        path: 'handovers',
        title: 'Handovers · Admin',
        loadComponent: () => import('./pages/handovers.component').then((m) => m.HandoversComponent),
      },
      {
        path: 'usage',
        title: 'Usage & cost · Admin',
        loadComponent: () => import('./pages/usage.component').then((m) => m.UsageComponent),
      },
      {
        path: 'audit-logs',
        title: 'Audit logs · Admin',
        loadComponent: () => import('./pages/audit-logs.component').then((m) => m.AuditLogsComponent),
      },
      {
        path: 'knowledge',
        title: 'Knowledge base · Admin',
        loadComponent: () => import('./pages/knowledge.component').then((m) => m.KnowledgeComponent),
      },
      {
        path: 'integrations',
        title: 'Integrations · Admin',
        loadComponent: () => import('./pages/integrations.component').then((m) => m.IntegrationsComponent),
      },
      {
        path: 'llm-providers',
        title: 'LLM providers · Admin',
        loadComponent: () => import('./pages/llm-providers.component').then((m) => m.LlmProvidersComponent),
      },
    ],
  },
];
