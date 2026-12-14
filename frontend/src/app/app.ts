import { Component, OnInit, inject, signal } from '@angular/core';
import { TravelApiService } from './core/travel-api.service';
import { Meta } from './core/models';
import { SearchPanel } from './components/search-panel';
import { AgentChat } from './components/agent-chat';

type Tab = 'search' | 'agent';

@Component({
  selector: 'app-root',
  imports: [SearchPanel, AgentChat],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit {
  private readonly api = inject(TravelApiService);

  readonly tab = signal<Tab>('search');
  readonly meta = signal<Meta | null>(null);
  readonly apiDown = signal(false);

  ngOnInit() {
    this.api.getMeta().subscribe({
      next: (m) => this.meta.set(m),
      error: () => this.apiDown.set(true),
    });
  }
}
