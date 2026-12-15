import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { AppComponent } from './app.component';

describe('AppComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should display Clinic Appointment and Flowers Orders cards', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Clinic Appointment');
    expect(compiled.textContent).toContain('Flowers Orders');
  });

  it('should open clinic and flowers chatbots independently when clicked', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;

    const clinicBtn = compiled.querySelector('.card-clinic') as HTMLButtonElement;
    clinicBtn.click();
    fixture.detectChanges();
    expect(compiled.querySelector('.chat-title')?.textContent).toContain('City Health Clinic');

    const flowersBtn = compiled.querySelector('.card-flowers') as HTMLButtonElement;
    flowersBtn.click();
    fixture.detectChanges();
    expect(compiled.querySelector('.chat-title')?.textContent).toContain('Bloom Flower Shop');
  });
});
