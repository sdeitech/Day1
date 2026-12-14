import { Component, OnInit, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SidebarComponent } from './common/sidebar/sidebar.component';
import { AgentStateService } from './common/service/agent-state.service';
import { ThemeService } from './common/service/theme.service';

/** App shell: sidebar on the left, the routed page on the right. */
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, SidebarComponent],
  template: `
    <div class="app">
      <app-sidebar />
      <main class="main"><router-outlet /></main>
    </div>
  `,
})
export class AppComponent implements OnInit {
  private readonly agentState = inject(AgentStateService);
  // Injected here so the saved theme is applied before anything renders.
  private readonly theme = inject(ThemeService);

  ngOnInit(): void {
    this.agentState.start();
  }
}
