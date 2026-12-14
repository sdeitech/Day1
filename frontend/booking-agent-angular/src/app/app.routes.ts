import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/guards/auth.guard';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'chat' },
  { path: 'login', canActivate: [guestGuard], title: 'Sign in', loadComponent: () => import('./auth/login.page').then((m) => m.LoginPage) },
  { path: 'chat', canActivate: [authGuard], title: 'Chat', loadComponent: () => import('./chat/chat.page').then((m) => m.ChatPage) },
  {
    path: 'appointments',
    canActivate: [authGuard],
    children: [
      { path: '', title: 'Appointments', loadComponent: () => import('./appointments/appointments.page').then((m) => m.AppointmentsPage) },
      { path: 'new', title: 'New appointment', loadComponent: () => import('./appointments/new-booking.page').then((m) => m.NewBookingPage) },
      { path: ':id/reschedule', title: 'Reschedule', loadComponent: () => import('./appointments/reschedule.page').then((m) => m.ReschedulePage) },
    ],
  },
  {
    path: 'orders',
    canActivate: [authGuard],
    children: [
      { path: '', title: 'Orders', loadComponent: () => import('./orders/orders.page').then((m) => m.OrdersPage) },
      { path: ':id', title: 'Order', loadComponent: () => import('./orders/order-detail.page').then((m) => m.OrderDetailPage) },
    ],
  },
  { path: 'forms', canActivate: [authGuard], title: 'Voice Forms', loadComponent: () => import('./forms/voice-forms.page').then((m) => m.VoiceFormsPage) },
  { path: '**', redirectTo: 'chat' },
];
