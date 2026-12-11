import { Routes } from '@angular/router';
import { AgentDashboard } from './components/agent-dashboard/agent-dashboard';

export const routes: Routes = [
  {
    path: '',
    component: AgentDashboard,
  },
  {
    path: '**',
    redirectTo: '',
  },
];
