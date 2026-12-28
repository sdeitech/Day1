import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { AppComponent } from './app.component';

describe('AppComponent', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ imports: [AppComponent], providers: [provideHttpClient()] });
  });

  it('renders the shell with chat and appointments panel', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('h1')!.textContent).toContain('Assistant');
    expect(el.querySelector('app-chat')).not.toBeNull();
    expect(el.querySelector('app-appointments-panel')).not.toBeNull();
  });
});
