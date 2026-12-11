import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ConfirmationCardComponent } from './confirmation-card.component';
import { PendingAction } from '../core/models';

function action(minutesFromNow: number): PendingAction {
  return {
    id: 'a1',
    toolName: 'order_flowers',
    title: 'Confirm flower order',
    lines: [
      { label: 'Bouquet', value: 'Classic Red Roses (12)' },
      { label: 'Total', value: '52.50' }
    ],
    expiresUtc: new Date(Date.now() + minutesFromNow * 60_000).toISOString()
  };
}

describe('ConfirmationCardComponent', () => {
  let fixture: ComponentFixture<ConfirmationCardComponent>;
  let component: ConfirmationCardComponent;

  function create(a: PendingAction, busy = false): void {
    fixture = TestBed.createComponent(ConfirmationCardComponent);
    component = fixture.componentInstance;
    component.action = a;
    component.busy = busy;
    component.ngOnChanges();
    fixture.detectChanges();
  }

  const buttons = () => Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];

  beforeEach(() => TestBed.configureTestingModule({ declarations: [ConfirmationCardComponent] }));

  it('shows every line including the total', () => {
    create(action(10));
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Classic Red Roses (12)');
    expect(text).toContain('52.50');
  });

  it('emits true on approve and false on decline', () => {
    create(action(10));
    const emitted: boolean[] = [];
    component.decided.subscribe(v => emitted.push(v));
    buttons()[0].click();
    buttons()[1].click();
    expect(emitted).toEqual([true, false]);
  });

  it('disables both buttons and emits nothing while busy', () => {
    create(action(10), true);
    const emitted: boolean[] = [];
    component.decided.subscribe(v => emitted.push(v));
    expect(buttons().every(b => b.disabled)).toBeTrue();
    component.decide(true);
    expect(emitted).toEqual([]);
  });

  it('blocks approval once expired but still allows declining', () => {
    create(action(-1));
    const emitted: boolean[] = [];
    component.decided.subscribe(v => emitted.push(v));
    expect(buttons()[0].disabled).toBeTrue();
    expect(buttons()[1].disabled).toBeFalse();
    component.decide(true);
    component.decide(false);
    expect(emitted).toEqual([false]);
    expect(fixture.nativeElement.textContent).toContain('expired');
  });
});
