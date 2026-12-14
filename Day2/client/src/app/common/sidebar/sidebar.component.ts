import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { ToastrService } from 'ngx-toastr';
import { IconComponent } from '../icon/icon.component';
import { IntakeService } from '../service/intake.service';
import { IntakeApiService } from '../service/intake-api.service';
import { LayoutService } from '../service/layout.service';
import { SavedRecord } from '../models/intake.interface';
import { UseCaseId } from '../models/config.interface';
import { timeAgo } from '../utils/time.util';
import { IntakeActions } from '../../state-store/intake.actions';
import { selectRecords, selectRecordsLoaded, selectUseCases } from '../../state-store/intake.selectors';

type Filter = 'all' | UseCaseId;

/** Saved records: search, filter by form, open, delete. */
@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SidebarComponent {
  readonly intake = inject(IntakeService);
  readonly layout = inject(LayoutService);
  private readonly api = inject(IntakeApiService);
  private readonly store = inject(Store);
  private readonly toastr = inject(ToastrService);

  readonly records = this.store.selectSignal(selectRecords);
  readonly loaded = this.store.selectSignal(selectRecordsLoaded);
  readonly useCases = this.store.selectSignal(selectUseCases);

  readonly query = signal('');
  readonly filter = signal<Filter>('all');
  /** Record waiting for a second click to confirm deletion. */
  readonly confirming = signal<string | null>(null);
  readonly timeAgo = timeAgo;

  readonly visible = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.records()
      .filter((r) => this.filter() === 'all' || r.useCase === this.filter())
      .filter((r) => !q || JSON.stringify(r.record).toLowerCase().includes(q));
  });

  title(r: SavedRecord): string {
    const def = this.useCases().find((u) => u.id === r.useCase);
    return String(r.record[def?.titleField ?? ''] ?? '') || `Untitled ${def?.noun ?? 'record'}`;
  }

  subtitle(r: SavedRecord): string {
    if (r.useCase === 'logistics') {
      const { origin_city: from, destination_city: to, company } = r.record as Record<string, string | null>;
      return [company, from && to ? `${from} → ${to}` : from || to].filter(Boolean).join(' · ');
    }
    const def = this.useCases().find((u) => u.id === r.useCase);
    return (def?.subtitleFields ?? []).map((k) => r.record[k]).filter(Boolean).slice(0, 2).join(' · ');
  }

  newIntake(): void {
    if (this.intake.newIntake()) this.layout.closeSidebar();
  }

  open(r: SavedRecord): void {
    if (this.intake.savedId() === r.id) return this.layout.closeSidebar();
    if (!this.intake.newIntake()) return;
    this.intake.open(r);
    this.layout.closeSidebar();
  }

  async remove(r: SavedRecord, e: Event): Promise<void> {
    e.stopPropagation();
    if (this.confirming() !== r.id) {
      this.confirming.set(r.id);
      setTimeout(() => this.confirming.set(null), 3000);
      return;
    }
    try {
      await this.api.delete(r.id);
      this.store.dispatch(IntakeActions.recordDeleted({ id: r.id }));
      if (this.intake.savedId() === r.id) this.intake.savedId.set(null);
      this.toastr.success('Record deleted.');
    } catch {
      /* the interceptor showed the reason */
    }
  }
}
