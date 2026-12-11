import { TestBed } from '@angular/core/testing';
import { Router, UrlTree } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { AuthService } from './auth.service';
import { DoctorGuard } from './doctor.guard';

describe('DoctorGuard', () => {
  function setup(loggedIn: boolean, isDoctor: boolean): { guard: DoctorGuard; router: Router } {
    TestBed.configureTestingModule({
      imports: [RouterTestingModule],
      providers: [{ provide: AuthService, useValue: { isLoggedIn: () => loggedIn, isDoctor } }]
    });
    return { guard: TestBed.inject(DoctorGuard), router: TestBed.inject(Router) };
  }

  it('lets a signed-in doctor through', () => {
    expect(setup(true, true).guard.canActivate()).toBeTrue();
  });

  it('sends a signed-in patient to the chat', () => {
    const { guard, router } = setup(true, false);
    expect(router.serializeUrl(guard.canActivate() as UrlTree)).toBe('/chat');
  });

  it('sends a signed-out user to the login', () => {
    const { guard, router } = setup(false, false);
    expect(router.serializeUrl(guard.canActivate() as UrlTree)).toBe('/login');
  });
});
