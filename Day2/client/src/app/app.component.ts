import { Component, OnInit, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { HeaderComponent } from './common/header/header.component';
import { SidebarComponent } from './common/sidebar/sidebar.component';
import { AppDataService } from './common/service/app-data.service';
import { ThemeService } from './common/service/theme.service';

/** App shell: saved records on the left; header and the routed page on the right. */
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, HeaderComponent, SidebarComponent],
  template: `
    <div class="app">
      <app-sidebar />
      <div class="main">
        <app-header />
        <router-outlet />
      </div>
    </div>
  `,
})
export class AppComponent implements OnInit {
  private readonly data = inject(AppDataService);
  // Injected here so the saved theme is applied before anything renders.
  private readonly theme = inject(ThemeService);

  ngOnInit(): void {
    void this.data.load();
  }
}
