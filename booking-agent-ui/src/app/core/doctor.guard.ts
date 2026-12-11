import { Injectable } from '@angular/core';
import { CanActivate, Router, UrlTree } from '@angular/router';
import { AuthService } from './auth.service';

/**
 * Keeps non-doctors off the schedule screen. This is a convenience only: the API refuses every doctor call from an
 * account that is not linked to a doctor, whatever the browser does.
 */
@Injectable({ providedIn: 'root' })
export class DoctorGuard implements CanActivate {
  constructor(private readonly auth: AuthService, private readonly router: Router) {}

  canActivate(): boolean | UrlTree {
    if (!this.auth.isLoggedIn()) {
      return this.router.parseUrl('/login');
    }
    return this.auth.isDoctor ? true : this.router.parseUrl('/chat');
  }
}
