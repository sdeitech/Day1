import { Component, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { marked } from 'marked';
import { ChatTurn } from '../core/models';
import { TravelApiService } from '../core/travel-api.service';
import { RecommendationCard } from './recommendation-card';

@Component({
  selector: 'app-agent-chat',
  imports: [FormsModule, RecommendationCard],
  template: `
    <div class="card chat">
      @if (!aiEnabled()) {
        <div class="alert soft">
          AI chat needs an Anthropic API key on the backend (see README). The Smart Search tab works without it.
        </div>
      }

      <div class="messages" #scroller>
        @for (m of turns(); track $index) {
          <div class="msg" [class.user]="m.role === 'user'" [class.error]="m.error">
            <div class="avatar">{{ m.role === 'user' ? '🧑' : '🤖' }}</div>
            <div class="bubble">
              @if (m.role === 'assistant') {
                <div class="md" [innerHTML]="render(m.content)"></div>
                @if (m.toolsUsed?.length) {
                  <div class="tools">🔧 {{ unique(m.toolsUsed!).join(', ') }}</div>
                }
              } @else {
                {{ m.content }}
              }
            </div>
          </div>
          @if (m.recommendations?.recommendations?.length) {
            <div class="chat-cards">
              @for (r of m.recommendations!.recommendations; track r.code; let i = $index) {
                <app-recommendation-card [rec]="r" [rank]="i + 1" [compact]="true" />
              }
            </div>
          }
        }
        @if (thinking()) {
          <div class="msg"><div class="avatar">🤖</div><div class="bubble typing"><span></span><span></span><span></span></div></div>
        }
      </div>

      @if (turns().length <= 1) {
        <div class="suggestions">
          @for (s of suggestions; track s) {
            <button class="pill" (click)="send(s)">{{ s }}</button>
          }
        </div>
      }

      <form class="composer" (ngSubmit)="send(draft)">
        <input name="draft" [(ngModel)]="draft" placeholder="e.g. Snowy place for 2 from Delhi in January, budget ₹80k" autocomplete="off" />
        <button class="primary" type="submit" [disabled]="thinking() || !draft.trim()">Send</button>
      </form>
    </div>
  `,
})
export class AgentChat {
  private readonly api = inject(TravelApiService);
  private readonly scroller = viewChild<ElementRef<HTMLDivElement>>('scroller');

  readonly aiEnabled = input(true);

  readonly thinking = signal(false);
  readonly turns = signal<ChatTurn[]>([
    {
      role: 'assistant',
      content:
        "Hi! I'm **Yatra**, your AI trip planner. Tell me where you're flying from, your budget, dates and the weather you're in the mood for — I'll find the best destinations, flights and hotels.",
    },
  ]);
  draft = '';

  readonly suggestions = [
    'Beach holiday for 2 from Mumbai in January, budget ₹1.2 lakh',
    'Somewhere with snow for a family of 4 from Delhi, ₹2 lakh, late Jan',
    'Pleasant 18–26°C weather, 5 nights from Bengaluru in February, ₹90k',
    'Cheapest international trip from Chennai next month for 2',
  ];

  private readonly htmlCache = new Map<string, string>();

  render(markdown: string): string {
    let html = this.htmlCache.get(markdown);
    if (!html) {
      // Angular's [innerHTML] binding sanitizes this, so model output can't inject scripts.
      html = marked.parse(markdown, { async: false, breaks: true }) as string;
      this.htmlCache.set(markdown, html);
    }
    return html;
  }

  unique(list: string[]): string[] {
    return [...new Set(list)];
  }

  send(text: string) {
    const content = text.trim();
    if (!content || this.thinking()) return;
    this.draft = '';
    this.turns.update((t) => [...t, { role: 'user', content }]);
    this.thinking.set(true);
    this.scrollToEnd();

    // Send only the text of the conversation; the backend runs the tool loop.
    const history = this.turns()
      .filter((t) => !t.error)
      .map(({ role, content }) => ({ role, content }));

    this.api.chat(history).subscribe({
      next: (res) => {
        this.turns.update((t) => [
          ...t,
          { role: 'assistant', content: res.reply, recommendations: res.recommendations, toolsUsed: res.toolsUsed },
        ]);
        this.thinking.set(false);
        this.scrollToEnd();
      },
      error: (err) => {
        const reply = err?.error?.reply ?? 'Could not reach the travel API. Is the .NET backend running?';
        this.turns.update((t) => [...t, { role: 'assistant', content: reply, error: true }]);
        this.thinking.set(false);
        this.scrollToEnd();
      },
    });
  }

  private scrollToEnd() {
    setTimeout(() => {
      const el = this.scroller()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }
}
