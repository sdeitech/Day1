import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { DevDoctor, LoginResponse } from '../core/models';
import { LoginComponent } from './login.component';

describe('LoginComponent', () => {
  let fixture: ComponentFixture<LoginComponent>;
  let component: LoginComponent;
  let auth: jasmine.SpyObj<AuthService>;
  let router: jasmine.SpyObj<Router>;
  const ok: LoginResponse = { token: 't', userId: 'dev-a', expiresUtc: new Date(Date.now() + 60_000).toISOString() };

  beforeEach(() => {
    auth = jasmine.createSpyObj<AuthService>('AuthService', ['login', 'devDoctors']);
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
    TestBed.configureTestingModule({
      declarations: [LoginComponent],
      imports: [ReactiveFormsModule],
      providers: [{ provide: AuthService, useValue: auth }, { provide: Router, useValue: router }]
    });
    fixture = TestBed.createComponent(LoginComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('does not call the API for an empty or too-short name', () => {
    component.name.setValue('');
    component.submit();
    component.name.setValue('a');
    component.submit();
    expect(auth.login).not.toHaveBeenCalled();
    expect(component.name.touched).toBeTrue();
  });

  it('signs in and navigates to the chat', () => {
    auth.login.and.returnValue(of(ok));
    component.name.setValue('  Alice ');
    component.submit();
    expect(auth.login).toHaveBeenCalledWith('Alice');
    expect(router.navigate).toHaveBeenCalledWith(['/chat']);
  });

  it('ignores a second submit while the first is in flight', () => {
    const pending = new Subject<LoginResponse>();
    auth.login.and.returnValue(pending);
    component.name.setValue('Alice');
    component.submit();
    component.submit();
    expect(auth.login).toHaveBeenCalledTimes(1);
    expect(component.busy).toBeTrue();
  });

  it('shows a friendly error and re-enables the form when sign-in fails', () => {
    auth.login.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    component.name.setValue('Alice');
    component.submit();
    expect(component.busy).toBeFalse();
    expect(component.error).toContain('Cannot reach the server');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('submits through the real form when the user types a name and clicks Continue', () => {
    auth.login.and.returnValue(of(ok));
    const root: HTMLElement = fixture.nativeElement;
    const input = root.querySelector<HTMLInputElement>('#name')!;
    input.value = 'Alice';
    input.dispatchEvent(new Event('input'));
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    expect(auth.login).toHaveBeenCalledWith('Alice');
    expect(router.navigate).toHaveBeenCalledWith(['/chat']);
  });

  it('submits through the real form when Enter is pressed (form submit event)', () => {
    auth.login.and.returnValue(of(ok));
    const root: HTMLElement = fixture.nativeElement;
    const input = root.querySelector<HTMLInputElement>('#name')!;
    input.value = 'Bob';
    input.dispatchEvent(new Event('input'));
    const submit = new Event('submit', { cancelable: true });
    root.querySelector('form')!.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBeTrue(); // no full page reload
    expect(auth.login).toHaveBeenCalledWith('Bob');
  });

  describe('doctor sign-in', () => {
    const doctors: DevDoctor[] = [{ id: 7, name: 'Dr Rao', specialty: 'GP', clinic: 'Main' }];

    function chooseDoctor(): void {
      component.isDoctor.setValue(true);
      fixture.detectChanges();
    }

    it('loads the demo doctors once, when the box is ticked', () => {
      auth.devDoctors.and.returnValue(of(doctors));
      chooseDoctor();
      component.isDoctor.setValue(false);
      chooseDoctor();
      expect(auth.devDoctors).toHaveBeenCalledTimes(1);
      expect(component.doctors).toEqual(doctors);
    });

    it('requires a doctor to be picked and does not call the API without one', () => {
      auth.devDoctors.and.returnValue(of(doctors));
      chooseDoctor();
      component.submit();
      expect(component.doctorMissing).toBeTrue();
      expect(auth.login).not.toHaveBeenCalled();
    });

    it('signs in as the chosen doctor and opens the schedule', () => {
      auth.devDoctors.and.returnValue(of(doctors));
      auth.login.and.returnValue(of({ ...ok, doctorId: 7 }));
      chooseDoctor();
      component.doctorId.setValue(7);
      component.submit();
      expect(auth.login).toHaveBeenCalledWith('Dr Rao', 7);
      expect(router.navigate).toHaveBeenCalledWith(['/doctor']);
    });

    it('hides the option when the server offers no demo doctors', () => {
      auth.devDoctors.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
      chooseDoctor();
      expect(component.doctorOptionAvailable).toBeFalse();
      expect(component.isDoctor.value).toBeFalse();
    });

    it('hides the option when the list is empty', () => {
      auth.devDoctors.and.returnValue(of([]));
      chooseDoctor();
      expect(component.doctorOptionAvailable).toBeFalse();
    });
  });
});
