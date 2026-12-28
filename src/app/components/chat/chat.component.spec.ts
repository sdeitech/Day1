import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ChatMessage } from '../../models/chat.models';
import { AgentService } from '../../services/agent.service';
import { ChatComponent } from './chat.component';

describe('ChatComponent', () => {
  let fixture: ComponentFixture<ChatComponent>;
  let el: HTMLElement;
  const stub = {
    messages: signal<ChatMessage[]>([]),
    isLoading: signal(false),
    activeToolStatus: signal<string | null>(null),
    providerName: 'Fake',
    isConfigured: () => true,
    sendMessage: jasmine.createSpy('sendMessage').and.resolveTo(),
  };

  beforeEach(() => {
    stub.messages.set([]);
    stub.isLoading.set(false);
    stub.activeToolStatus.set(null);
    stub.sendMessage.calls.reset();
    TestBed.configureTestingModule({ imports: [ChatComponent], providers: [{ provide: AgentService, useValue: stub }] });
    fixture = TestBed.createComponent(ChatComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
  });

  it('shows the empty state with clickable suggestions', () => {
    const buttons = el.querySelectorAll<HTMLButtonElement>('.suggestion');
    expect(buttons.length).toBe(4);
    buttons[0].click();
    expect(stub.sendMessage).toHaveBeenCalledWith(buttons[0].textContent!.trim());
  });

  it('renders user, assistant, tool and notice messages (as text, not HTML)', () => {
    stub.messages.set([
      { id: '1', timestamp: 0, role: 'user', content: '<img src=x onerror=alert(1)>' },
      { id: '2', timestamp: 0, role: 'assistant', content: '', toolCalls: [{ id: 'c', name: 'getIndiaTemperature', args: {} }] },
      { id: '3', timestamp: 0, role: 'tool', toolCallId: 'c', name: 'getIndiaTemperature', content: '{"temperatureC":20}' },
      { id: '4', timestamp: 0, role: 'assistant', content: 'It is 20°C.' },
      { id: '5', timestamp: 0, role: 'notice', content: 'Blocked', level: 'warning' },
    ]);
    fixture.detectChanges();
    expect(el.querySelector('.msg--user')!.textContent).toContain('<img');
    expect(el.querySelector('.msg--user img')).toBeNull();
    expect(el.querySelectorAll('.msg--assistant').length).toBe(1); // empty tool-call turn hidden
    expect(el.querySelector('.tool-chip')!.textContent).toContain('getIndiaTemperature');
    expect(el.querySelector('.notice--warning')!.textContent).toContain('Blocked');
  });

  it('shows the live tool badge while a tool is running', () => {
    stub.isLoading.set(true);
    stub.activeToolStatus.set('Checking weather in Nagpur…');
    fixture.detectChanges();
    expect(el.querySelector('.tool-badge')!.textContent).toContain('Checking weather in Nagpur…');
  });

  it('shows a typing indicator while waiting for the LLM', () => {
    stub.isLoading.set(true);
    fixture.detectChanges();
    expect(el.querySelector('.typing')).not.toBeNull();
  });

  it('sends on Enter, not on Shift+Enter, and clears the input', () => {
    const ta = el.querySelector('textarea')!;
    ta.value = 'Hello';
    ta.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    expect(stub.sendMessage).not.toHaveBeenCalled();
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(stub.sendMessage).toHaveBeenCalledWith('Hello');
    fixture.detectChanges();
    expect(ta.value).toBe('');
  });

  it('does not send while loading', () => {
    stub.isLoading.set(true);
    const ta = el.querySelector('textarea')!;
    ta.value = 'Hello';
    ta.dispatchEvent(new Event('input'));
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(stub.sendMessage).not.toHaveBeenCalled();
  });
});
