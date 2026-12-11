import { HTTP_INTERCEPTORS, HttpClientModule } from '@angular/common/http';
import { NgModule } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { BrowserModule } from '@angular/platform-browser';

import { AppRoutingModule } from './app-routing.module';
import { AppComponent } from './app.component';
import { ChatComponent } from './chat/chat.component';
import { ConfirmationCardComponent } from './chat/confirmation-card.component';
import { AuthInterceptor } from './core/auth.interceptor';
import { DoctorScheduleComponent } from './doctor/doctor-schedule.component';
import { LoginComponent } from './login/login.component';

@NgModule({
  declarations: [AppComponent, ChatComponent, ConfirmationCardComponent, DoctorScheduleComponent, LoginComponent],
  imports: [BrowserModule, HttpClientModule, ReactiveFormsModule, AppRoutingModule],
  providers: [{ provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true }],
  bootstrap: [AppComponent]
})
export class AppModule {}
