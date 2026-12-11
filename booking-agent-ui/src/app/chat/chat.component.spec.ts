import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { Subject, of, throwError } from 'rxjs';
import { AgentApiService } from '../core/agent-api.service';
import { AuthService } from '../core/auth.service';
import { AgentReply, ConversationView, PendingAction } from '../core/models';
import { ChatComponent } from './chat.component';
import { ConfirmationCardComponent } from './confirmation-card.component';

const pendingAction: PendingAction = {
  id: 'act-1',
  toolName: 'book_appointment',
  title: 'Confirm appointment',
  lines: [{ label: 'Doctor', value: 'Dr. Amina Rahman' }],
  expiresUtc: new Date(Date.now() + 10 * 60_000).toISOString()
};

const reply = (text: string | null, pending: PendingAction | null = null): AgentReply => ({ text, steps: [], pendingAction: pending });

describe('ChatComponent', () => {
  let fixture: ComponentFixture<ChatComponent>;
  let component: ChatComponent;
  let api: jasmine.SpyObj<AgentApiService>;

  beforeEach(() => {
    sessionStorage.clear();
    api = jasmine.createSpyObj<AgentApiService>('AgentApiService', ['start', 'get', 'send', 'resolve']);
    api.start.and.returnValue(of('conv-1'));
    TestBed.configureTestingModule({
      declarations: [ChatComponent, ConfirmationCardComponent],
      imports: [ReactiveFormsModule],
      providers: [
        { provide: AgentApiService, useValue: api },
        { provide: AuthService, useValue: { userId: 'u1', displayName: 'Alice', logout: jasmine.createSpy('logout') } }
      ]
    });
  });

  function create(): void {
    fixture = TestBed.createComponent(ChatComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  function typeAndSend(text: string): void {
    component.draft.setValue(text);
    component.send();
    fixture.detectChanges();
  }

  const texts = () => component.items.map(i => `${i.kind}:${i.text}`);


  it('sends through the real composer form when the user types and clicks Send', () => {
    api.send.and.returnValue(of(reply('Hello!')));
    create();
    const root: HTMLElement = fixture.nativeElement;
    const box = root.querySelector<HTMLTextAreaElement>('#draft')!;
    box.value = 'hi there';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('button.send')!.click();
    fixture.detectChanges();
    expect(api.send).toHaveBeenCalledWith('conv-1', 'hi there');
    expect(texts()).toEqual(['user:hi there', 'assistant:Hello!']);
  });

  it('prevents a full page reload when the composer form is submitted', () => {
    create();
    const submit = new Event('submit', { cancelable: true });
    fixture.nativeElement.querySelector('form.composer').dispatchEvent(submit);
    expect(submit.defaultPrevented).toBeTrue();
  });
  it('starts a conversation on first send and shows the reply', () => {
    api.send.and.returnValue(of(reply('Hello!')));
    create();
    typeAndSend('hi');
    expect(api.start).toHaveBeenCalledTimes(1);
    expect(api.send).toHaveBeenCalledWith('conv-1', 'hi');
    expect(texts()).toEqual(['user:hi', 'assistant:Hello!']);
    expect(component.busy).toBeFalse();
  });

  it('ignores blank and whitespace-only messages', () => {
    create();
    typeAndSend('   ');
    expect(api.send).not.toHaveBeenCalled();
  });

  it('shows the confirmation card and blocks typing while an approval is pending', () => {
    api.send.and.returnValue(of(reply('Let me prepare that.', pendingAction)));
    create();
    typeAndSend('book dr rahman');
    expect(fixture.nativeElement.querySelector('app-confirmation-card')).not.toBeNull();
    expect(component.canSend).toBeFalse();
    component.draft.setValue('more');
    component.send();
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it('submits an approval only once even if clicked repeatedly', () => {
    api.send.and.returnValue(of(reply('Ready.', pendingAction)));
    const inFlight = new Subject<AgentReply>();
    api.resolve.and.returnValue(inFlight);
    create();
    typeAndSend('book');

    component.resolve(true);
    component.resolve(true);
    component.resolve(false);
    expect(api.resolve).toHaveBeenCalledTimes(1);
    expect(api.resolve).toHaveBeenCalledWith('conv-1', 'act-1', true);

    inFlight.next(reply('Booked!'));
    inFlight.complete();
    expect(component.pending).toBeNull();
    expect(texts()).toContain('assistant:Booked!');
    expect(component.busy).toBeFalse();
  });

  it('reloads instead of resending when a send times out', () => {
    const view: ConversationView = {
      id: 'conv-1',
      messages: [{ role: 'user', text: 'hi', createdUtc: '' }, { role: 'assistant', text: 'Hello!', createdUtc: '' }],
      pendingAction: null
    };
    const timeoutErr = new Error('Timeout has occurred');
    timeoutErr.name = 'TimeoutError';
    api.send.and.returnValue(throwError(() => timeoutErr));
    api.get.and.returnValue(of(view));
    create();
    typeAndSend('hi');

    expect(api.get).toHaveBeenCalledWith('conv-1');
    expect(api.send).toHaveBeenCalledTimes(1); // never auto-resent
    expect(texts()).toContain('assistant:Hello!');
    expect(component.items.some(i => i.kind === 'error' && !i.retryText)).toBeTrue();
  });

  it('offers a safe retry after a 503 and resends the same text', () => {
    const outage = new HttpErrorResponse({ status: 503, error: { title: 'The assistant is unavailable.', code: 'AI_UNAVAILABLE' } });
    api.send.and.returnValues(throwError(() => outage), of(reply('Back online.')));
    create();
    typeAndSend('hello');

    const failed = component.items.find(i => i.kind === 'error')!;
    expect(failed.retryText).toBe('hello');
    component.retry(failed);
    expect(api.send).toHaveBeenCalledTimes(2);
    expect(texts()).toContain('assistant:Back online.');
    expect(component.items.some(i => i.kind === 'error')).toBeFalse();
  });

  it('resyncs when the action was already resolved elsewhere', () => {
    api.send.and.returnValue(of(reply('Ready.', pendingAction)));
    api.resolve.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 409, error: { title: 'This action was already resolved.', code: 'ACTION_ALREADY_RESOLVED' } }))
    );
    api.get.and.returnValue(of({ id: 'conv-1', messages: [], pendingAction: null }));
    create();
    typeAndSend('book');
    component.resolve(true);

    expect(api.get).toHaveBeenCalled();
    expect(component.pending).toBeNull();
    expect(component.items.some(i => i.kind === 'error')).toBeTrue();
  });

  it('restores messages and a pending confirmation after a page refresh', () => {
    sessionStorage.setItem('booking-agent.conversation.u1', 'conv-9');
    api.get.and.returnValue(of({ id: 'conv-9', messages: [{ role: 'user', text: 'book', createdUtc: '' }], pendingAction }));
    create();
    expect(api.get).toHaveBeenCalledWith('conv-9');
    expect(texts()).toEqual(['user:book']);
    expect(component.pending?.id).toBe('act-1');
  });

  it('starts fresh when the saved conversation no longer exists', () => {
    sessionStorage.setItem('booking-agent.conversation.u1', 'gone');
    api.get.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404, error: { title: 'Conversation not found.', code: 'NOT_FOUND' } })));
    create();
    expect(sessionStorage.getItem('booking-agent.conversation.u1')).toBeNull();
    expect(component.items.length).toBe(0);
  });

  it('renders message text as text, never as HTML', () => {
    api.send.and.returnValue(of(reply('<img src=x onerror=alert(1)>')));
    create();
    typeAndSend('hi');
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
  });
});

describe('ChatComponent guardrails', () => {
  let fixture: ComponentFixture<ChatComponent>;
  let component: ChatComponent;
  let api: jasmine.SpyObj<AgentApiService>;

  beforeEach(() => {
    sessionStorage.clear();
    api = jasmine.createSpyObj<AgentApiService>('AgentApiService', ['start', 'get', 'send', 'resolve']);
    api.start.and.returnValue(of('conv-1'));
    TestBed.configureTestingModule({
      declarations: [ChatComponent, ConfirmationCardComponent],
      imports: [ReactiveFormsModule],
      providers: [
        { provide: AgentApiService, useValue: api },
        { provide: AuthService, useValue: { userId: 'u1', displayName: 'Alice', logout: jasmine.createSpy('logout') } }
      ]
    });
    fixture = TestBed.createComponent(ChatComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  const send = (text: string) => {
    component.draft.setValue(text);
    component.send();
    fixture.detectChanges();
  };
  const emergencyReply = (pending: PendingAction | null = null): AgentReply =>
    ({ text: 'Please call your local emergency number now.', steps: [], pendingAction: pending, isEmergency: true });

  it('shows emergency guidance as a prominent alert', () => {
    api.send.and.returnValue(of(emergencyReply()));
    send('I have chest pain');
    const alert = fixture.nativeElement.querySelector('.bubble.emergency') as HTMLElement;
    expect(alert).not.toBeNull();
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain('Emergency guidance');
  });

  it('keeps an open confirmation card when emergency guidance arrives', () => {
    const pending: PendingAction = { id: 'a', toolName: 'book_appointment', title: 'Confirm appointment', lines: [], expiresUtc: new Date(Date.now() + 600_000).toISOString() };
    api.send.and.returnValue(of(emergencyReply(pending)));
    send('help');
    expect(component.pending?.id).toBe('a');
  });

  it('restores the emergency styling after a reload', () => {
    sessionStorage.setItem('booking-agent.conversation.u1', 'conv-1');
    api.get.and.returnValue(of({
      id: 'conv-1',
      messages: [{ role: 'assistant', text: 'Call emergency services.', createdUtc: '', isEmergency: true }],
      pendingAction: null
    }));
    fixture = TestBed.createComponent(ChatComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.bubble.emergency')).not.toBeNull();
  });

  it('refuses messages over the length limit', () => {
    component.draft.setValue('x'.repeat(2001));
    expect(component.canSend).toBeFalse();
    component.send();
    expect(api.send).not.toHaveBeenCalled();
  });

  it('sends on Enter but not on Shift+Enter', () => {
    api.send.and.returnValue(of({ text: 'ok', steps: [], pendingAction: null }));
    component.draft.setValue('hello');
    component.onEnter(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    expect(api.send).not.toHaveBeenCalled();
    component.onEnter(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it('does not send twice while a request is in flight (double Enter / double click)', () => {
    const inFlight = new Subject<AgentReply>();
    api.send.and.returnValue(inFlight);
    component.draft.setValue('book');
    component.send();
    component.draft.setValue('book again');
    component.send();
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(component.busy).toBeTrue();
  });

  it('offers a safe retry when rate limited (429 means nothing was processed)', () => {
    api.send.and.returnValue(throwError(() => new HttpErrorResponse({ status: 429 })));
    send('hello');
    const err = component.items.find(i => i.kind === 'error')!;
    expect(err.text).toContain('too quickly');
    expect(err.retryText).toBe('hello');
  });

  it('shows a session-expired message on 401 without leaking details', () => {
    api.send.and.returnValue(throwError(() => new HttpErrorResponse({ status: 401, error: 'JWT signature stack trace' })));
    send('hello');
    const text = component.items.find(i => i.kind === 'error')!.text;
    expect(text).toContain('session has expired');
    expect(text).not.toContain('JWT');
  });

  it('disables the message box while a confirmation is pending', () => {
    const pending: PendingAction = { id: 'a', toolName: 'order_flowers', title: 'Confirm', lines: [], expiresUtc: new Date(Date.now() + 600_000).toISOString() };
    api.send.and.returnValue(of({ text: 'Review below.', steps: [], pendingAction: pending }));
    send('order roses');
    const box = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(box.disabled).toBeTrue();
  });
});
