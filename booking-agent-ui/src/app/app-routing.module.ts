import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { ChatComponent } from './chat/chat.component';
import { AuthGuard } from './core/auth.guard';
import { DoctorGuard } from './core/doctor.guard';
import { PendingChangesGuard } from './core/pending-changes.guard';
import { DoctorScheduleComponent } from './doctor/doctor-schedule.component';
import { LoginComponent } from './login/login.component';

const routes: Routes = [
  { path: 'login', component: LoginComponent },
  { path: 'chat', component: ChatComponent, canActivate: [AuthGuard] },
  {
    path: 'doctor',
    component: DoctorScheduleComponent,
    canActivate: [AuthGuard, DoctorGuard],
    canDeactivate: [PendingChangesGuard]
  },
  { path: '', pathMatch: 'full', redirectTo: 'chat' },
  { path: '**', redirectTo: 'chat' }
];

@NgModule({
  imports: [RouterModule.forRoot(routes)],
  exports: [RouterModule]
})
export class AppRoutingModule {}
