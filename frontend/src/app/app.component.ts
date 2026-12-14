import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';

interface Movie { title: string; year: number; language: string; genres: string[]; rating: number; plot: string; }
interface Message { from: 'user' | 'bot'; text: string; movies?: Movie[]; }
interface ChatReply { text: string; movies: Movie[]; }

@Component({
  selector: 'app-root',
  imports: [FormsModule],
  template: `
    <main>
      <header>🎬 Movie Buddy <small>ask for recommendations, cast, director, songs, year…</small></header>

      <section #log class="log" aria-live="polite">
        @for (m of messages(); track $index) {
          <div class="msg" [class.user]="m.from === 'user'">
            <p>{{ m.text }}</p>
            @for (mv of m.movies; track mv.title) {
              <button class="card" (click)="send('Tell me about ' + mv.title)">
                <b>{{ mv.title }}</b> ({{ mv.year }}) · ⭐ {{ mv.rating }}
                <span>{{ mv.genres.join(', ') }} · {{ mv.language }}</span>
                <span>{{ mv.plot }}</span>
              </button>
            }
          </div>
        }
        @if (busy()) { <div class="msg"><p>Claude is thinking…</p></div> }
      </section>

      <div class="chips">
        @for (s of suggestions; track s) { <button (click)="send(s)">{{ s }}</button> }
      </div>

      <form (ngSubmit)="send(input)">
        <input [(ngModel)]="input" name="q" placeholder="e.g. Recommend a romantic movie" maxlength="500" aria-label="Message" autocomplete="off" />
        <button [disabled]="busy() || !input.trim()">Send</button>
      </form>
    </main>
  `,
  styles: `
    main { max-width: 720px; margin: 0 auto; height: 100vh; display: flex; flex-direction: column; font-family: system-ui, sans-serif; }
    header { padding: 16px; font-size: 1.4rem; font-weight: 600; border-bottom: 1px solid #ddd; }
    header small { display: block; font-size: .8rem; font-weight: 400; color: #666; }
    .log { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
    .msg { max-width: 85%; align-self: flex-start; }
    .msg p { margin: 0; padding: 10px 14px; border-radius: 14px; background: #f0f0f3; white-space: pre-line; }
    .msg.user { align-self: flex-end; }
    .msg.user p { background: #4f46e5; color: #fff; }
    .card { display: block; width: 100%; text-align: left; margin-top: 6px; padding: 10px; border: 1px solid #ddd; border-radius: 10px; background: #fff; cursor: pointer; font: inherit; }
    .card:hover { border-color: #4f46e5; }
    .card span { display: block; font-size: .85rem; color: #555; margin-top: 2px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 16px 8px; }
    .chips button { border: 1px solid #c7c7d1; background: #fff; border-radius: 999px; padding: 4px 10px; cursor: pointer; font-size: .85rem; }
    form { display: flex; gap: 8px; padding: 16px; border-top: 1px solid #ddd; }
    input { flex: 1; padding: 10px; border: 1px solid #ccc; border-radius: 8px; font: inherit; }
    form button { padding: 10px 18px; border: 0; border-radius: 8px; background: #4f46e5; color: #fff; cursor: pointer; }
    form button:disabled { opacity: .5; }
  `,
})
export class AppComponent {
  private http = inject(HttpClient);
  private log = viewChild.required<ElementRef<HTMLElement>>('log');

  input = '';
  busy = signal(false);
  messages = signal<Message[]>([{ from: 'bot', text: "Hi! I'm Movie Buddy. Tell me a genre you like, or ask me about a movie." }]);
  suggestions = ['Recommend a comedy', 'Hindi romance movies', 'Movies with Tom Hanks', 'Who directed Inception?', 'Songs of 3 Idiots', 'Movies like Titanic'];

  send(text: string) {
    text = text.trim();
    if (!text || this.busy()) return;
    this.input = '';
    // History lets Claude handle follow-ups like "who directed it?"
    const history = this.messages().slice(-10).map(m => ({ from: m.from, text: m.text }));
    this.push({ from: 'user', text });
    this.busy.set(true);
    this.http.post<ChatReply>('http://localhost:5000/api/chat', { message: text, history }).subscribe({
      next: r => this.push({ from: 'bot', text: r.text, movies: r.movies }),
      error: e => {
        this.busy.set(false);
        this.push({ from: 'bot', text: e.status === 0
          ? "I can't reach the server. Is the backend running on http://localhost:5000?"
          : 'Local Claude could not answer that. Check the backend console for details.' });
      },
      complete: () => this.busy.set(false),
    });
  }

  private push(m: Message) {
    this.messages.update(list => [...list, m]);
    setTimeout(() => this.log().nativeElement.scrollTop = 1e9);
  }
}
