import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';

describe('AuthGuard', () => {
  function setup(loggedIn: boolean): { guard: AuthGuard; router: Router } {
    TestBed.configureTestingModule({
      imports: [RouterTestingModule],
      providers: [{ provide: AuthService, useValue: { isLoggedIn: () => loggedIn } }]
    });
    return { guard: TestBed.inject(AuthGuard), router: TestBed.inject(Router) };
  }

  it('lets signed-in users through', () => {
    expect(setup(true).guard.canActivate()).toBeTrue();
  });

  it('redirects signed-out users to /login', () => {
    const { guard, router } = setup(false);
    const result = guard.canActivate();
    expect(router.serializeUrl(result as ReturnType<Router['parseUrl']>)).toBe('/login');
  });
});
