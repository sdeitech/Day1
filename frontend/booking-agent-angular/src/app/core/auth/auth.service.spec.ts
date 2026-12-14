import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MemoryTokenStorage, TEST_USER, futureIso } from '../testing/test-helpers';
import { AuthService } from './auth.service';
import { TokenStorage } from './token-storage';

describe('AuthService', () => {
  let storage: MemoryTokenStorage;

  function setup(): { auth: AuthService; http: HttpTestingController; router: Router } {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: TokenStorage, useValue: storage },
      ],
    });
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    return { auth: TestBed.inject(AuthService), http: TestBed.inject(HttpTestingController), router };
  }

  beforeEach(() => {
    storage = new MemoryTokenStorage();
  });

  it('stores the session after login', () => {
    const { auth, http } = setup();
    expect(auth.isAuthenticated()).toBeFalse();
    auth.login({ email: 'a@b.c', password: 'pw' }).subscribe();
    const req = http.expectOne('/api/auth/login');
    expect(req.request.method).toBe('POST');
    req.flush({ accessToken: 'jwt1', expiresAtUtc: futureIso(), user: TEST_USER });
    expect(auth.isAuthenticated()).toBeTrue();
    expect(auth.token()).toBe('jwt1');
    expect(auth.user()?.email).toBe(TEST_USER.email);
    expect(storage.value?.token).toBe('jwt1');
  });

  it('restores a valid stored session', () => {
    storage.value = { token: 't', expiresAtUtc: futureIso(), user: TEST_USER };
    const { auth } = setup();
    expect(auth.isAuthenticated()).toBeTrue();
  });

  it('discards an expired stored session', () => {
    storage.value = { token: 't', expiresAtUtc: new Date(Date.now() - 1000).toISOString(), user: TEST_USER };
    const { auth } = setup();
    expect(auth.isAuthenticated()).toBeFalse();
    expect(storage.value).toBeNull();
  });

  it('logout clears state and navigates to /login', () => {
    storage.value = { token: 't', expiresAtUtc: futureIso(), user: TEST_USER };
    const { auth, router } = setup();
    auth.logout();
    expect(auth.token()).toBeNull();
    expect(storage.value).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
  });

  it('handleUnauthorized clears the token and redirects with returnUrl', () => {
    storage.value = { token: 't', expiresAtUtc: futureIso(), user: TEST_USER };
    const { auth, router } = setup();
    auth.handleUnauthorized('/orders');
    expect(auth.isAuthenticated()).toBeFalse();
    expect(router.navigate).toHaveBeenCalledWith(['/login'], { queryParams: { returnUrl: '/orders', expired: '1' } });
  });
});
