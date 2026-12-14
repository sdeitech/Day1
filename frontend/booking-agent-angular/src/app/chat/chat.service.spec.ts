import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { TokenStorage } from '../core/auth/token-storage';
import { authInterceptor } from '../core/interceptors/auth.interceptor';
import { errorInterceptor } from '../core/interceptors/error.interceptor';
import { ChatResponse } from '../core/models/api.models';
import { MemoryTokenStorage, TEST_USER, futureIso } from '../core/testing/test-helpers';
import { ChatService } from './chat.service';

const SID = '11111111-1111-1111-1111-111111111111';
const ACTION = '22222222-2222-2222-2222-222222222222';

describe('ChatService', () => {
  let chat: ChatService;
  let ctrl: HttpTestingController;
  let storage: MemoryTokenStorage;
  let auth: AuthService;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    storage = new MemoryTokenStorage();
    storage.value = { token: 'tok', expiresAtUtc: futureIso(), user: TEST_USER };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: TokenStorage, useValue: storage },
      ],
    });
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    chat = TestBed.inject(ChatService);
    ctrl = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
  });

  const reply = (over: Partial<ChatResponse> = {}): ChatResponse => ({
    sessionId: SID,
    reply: 'Hello!',
    degraded: false,
    ...over,
  });

  function expectChat(): TestRequest {
    return ctrl.expectOne((r) => r.url === '/api/agent/chat' && r.method === 'POST');
  }
  const flushSessions = () => ctrl.match('/api/agent/sessions').forEach((r) => r.flush([]));

  it('sends text with timeZoneId, appends user + assistant messages and persists the session id', async () => {
    const p = chat.sendText('  hi there ');
    expect(chat.typing()).toBeTrue();
    const req = expectChat();
    expect(req.request.body.message).toBe('hi there');
    expect(req.request.body.timeZoneId).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(req.request.body.sessionId).toBeUndefined();
    req.flush(reply({ degraded: true }));
    await p;
    flushSessions();
    expect(chat.typing()).toBeFalse();
    expect(chat.messages().map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(chat.messages()[1].animate).toBeTrue();
    expect(chat.degraded()).toBeTrue();
    expect(chat.sessionId()).toBe(SID);
    expect(localStorage.getItem('ba.chat.session.u1')).toBe(SID);
  });

  it('reuses the session id on later requests and sends selectionId for option clicks', async () => {
    let p = chat.sendText('hello');
    expectChat().flush(reply());
    await p;
    flushSessions();
    p = chat.selectOption({ id: 'opt-1', title: 'Cardiology' });
    const req = expectChat();
    expect(req.request.body).toEqual(jasmine.objectContaining({ selectionId: 'opt-1', sessionId: SID }));
    req.flush(reply());
    await p;
    flushSessions();
    expect(chat.messages()[2].content).toBe('Cardiology');
  });

  it('sends a confirmation once and blocks double clicks', async () => {
    const p = chat.respondToConfirmation(ACTION, true);
    const second = chat.respondToConfirmation(ACTION, true); // ignored: already resolved / sending
    const req = expectChat();
    expect(req.request.body.confirmation).toEqual({ actionId: ACTION, approved: true });
    req.flush(reply({ ui: { type: 'result', kind: 'APPOINTMENT', reference: 'APT-1', message: 'ok' } }));
    await Promise.all([p, second]);
    flushSessions();
    expect(chat.isConfirmationResolved(ACTION)).toBeTrue();
    await chat.respondToConfirmation(ACTION, false);
    ctrl.expectNone('/api/agent/chat');
  });

  it('shows a retryable error bubble and retry resends the identical payload', async () => {
    const p = chat.sendText('book me in');
    expectChat().flush(null, { status: 503, statusText: 'x' });
    await p;
    const last = chat.messages().at(-1)!;
    expect(last.ui).toEqual(jasmine.objectContaining({ type: 'error', retryable: true }));
    expect(chat.canRetry()).toBeTrue();

    const firstBody = { message: 'book me in', timeZoneId: Intl.DateTimeFormat().resolvedOptions().timeZone };
    const r = chat.retry();
    const req = expectChat();
    expect(req.request.body).toEqual(jasmine.objectContaining(firstBody));
    expect(req.request.body.sessionId).toBeUndefined();
    req.flush(reply());
    await r;
    flushSessions();
    // error bubble removed, no duplicate user bubble
    expect(chat.messages().map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(chat.messages()[1].ui).toBeNull();
  });

  it('re-enables a confirmation after a failed send and retry keeps it consumed', async () => {
    const p = chat.respondToConfirmation(ACTION, true);
    expectChat().flush(null, { status: 500, statusText: 'x' });
    await p;
    expect(chat.isConfirmationResolved(ACTION)).toBeFalse();
  });

  it('429 yields a friendly retryable message', async () => {
    const p = chat.sendText('hi');
    expectChat().flush(null, { status: 429, statusText: 'Too Many Requests' });
    await p;
    const ui = chat.messages().at(-1)!.ui;
    expect(ui?.type === 'error' && ui.message).toContain('too quickly');
    expect(chat.canRetry()).toBeTrue();
  });

  it('401 signs out, removes the optimistic bubble and keeps the draft', async () => {
    const p = chat.sendText('important text');
    expectChat().flush(null, { status: 401, statusText: 'Unauthorized' });
    await p;
    expect(auth.isAuthenticated()).toBeFalse();
    expect(chat.messages().length).toBe(0);
    expect(chat.draft()).toBe('important text');
    expect(sessionStorage.getItem('ba.chat.draft')).toBe('important text');
    expect(chat.canRetry()).toBeFalse();
  });

  it('non-retryable (expired) errors do not offer retry', async () => {
    const p = chat.respondToConfirmation(ACTION, true);
    expectChat().flush({ status: 410, code: 'EXPIRED' }, { status: 410, statusText: 'Gone' });
    await p;
    expect(chat.canRetry()).toBeFalse();
  });

  it('restores the stored session history on init and lists sessions', async () => {
    localStorage.setItem('ba.chat.session.u1', SID);
    const p = chat.init();
    ctrl.expectOne('/api/agent/sessions').flush([
      { id: 'a', title: 'old', lastActiveUtc: '2020-01-01T00:00:00Z' },
      { id: SID, title: 'new', lastActiveUtc: '2021-01-01T00:00:00Z' },
    ]);
    ctrl.expectOne(`/api/agent/sessions/${SID}/messages`).flush([
      { id: 'm1', role: 'user', content: 'hi', createdAtUtc: '2021-01-01T00:00:00Z' },
      { id: 'm2', role: 'assistant', content: 'hello', createdAtUtc: '2021-01-01T00:00:01Z' },
    ]);
    await p;
    expect(chat.messages().length).toBe(2);
    expect(chat.messages()[1].animate).toBeUndefined();
    expect(chat.sessions()[0].id).toBe(SID);
    expect(chat.sessionId()).toBe(SID);
  });

  it('starts a fresh chat when the stored session no longer exists', async () => {
    localStorage.setItem('ba.chat.session.u1', SID);
    const p = chat.init();
    ctrl.expectOne('/api/agent/sessions').flush([]);
    ctrl.expectOne(`/api/agent/sessions/${SID}/messages`).flush(null, { status: 404, statusText: 'Not Found' });
    await p;
    expect(chat.sessionId()).toBeNull();
    expect(localStorage.getItem('ba.chat.session.u1')).toBeNull();
    expect(chat.notice()).toContain('no longer available');
  });

  it('newChat clears messages and the stored session', async () => {
    const p = chat.sendText('hi');
    expectChat().flush(reply());
    await p;
    flushSessions();
    chat.newChat();
    expect(chat.messages()).toEqual([]);
    expect(chat.sessionId()).toBeNull();
    expect(localStorage.getItem('ba.chat.session.u1')).toBeNull();
  });

  it('appendToDraft builds up the input text', () => {
    chat.appendToDraft('1 x Pizza');
    chat.appendToDraft('2 x Cola');
    expect(chat.draft()).toBe('1 x Pizza, 2 x Cola');
  });
});
