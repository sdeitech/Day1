import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  TemplateRef,
  computed,
  contentChildren,
  inject,
  input,
  output,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { LoadingComponent } from './spinner.component';
import { EmptyStateComponent } from './empty-state.component';

export interface TableColumn<T = unknown> {
  /** Unique key; also used to match an `appCell` template. */
  key: string;
  label: string;
  /** Plain text accessor used when no cell template is provided. */
  value?: (row: T) => string | number | null | undefined;
  align?: 'left' | 'right' | 'center';
  width?: string;
  /** Hide on narrow screens. */
  hideOnMobile?: boolean;
}

/** Custom cell template: `<ng-template appCell="status" let-row>…</ng-template>`. */
@Directive({ selector: 'ng-template[appCell]' })
export class CellDefDirective {
  readonly appCell = input.required<string>();
  readonly template = inject<TemplateRef<{ $implicit: unknown; index: number }>>(TemplateRef);
}

/** Generic, responsive data table with loading/empty states, custom cells and optional row click. */
@Component({
  selector: 'app-data-table',
  imports: [NgTemplateOutlet, LoadingComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="scroller" role="region" [attr.aria-label]="caption()" tabindex="0">
      <table [class.clickable]="clickable()">
        @if (caption()) { <caption class="sr-only">{{ caption() }}</caption> }
        <thead>
          <tr>
            @for (col of columns(); track col.key) {
              <th scope="col" [style.width]="col.width" [style.text-align]="col.align ?? 'left'" [class.hide-mobile]="col.hideOnMobile">
                {{ col.label }}
              </th>
            }
          </tr>
        </thead>
        @if (!loading()) {
          <tbody>
            @for (row of rows(); track trackRow(row, $index); let i = $index) {
              <tr
                (click)="clickable() && rowClick.emit(row)"
                (keydown.enter)="clickable() && rowClick.emit(row)"
                [attr.tabindex]="clickable() ? 0 : null"
              >
                @for (col of columns(); track col.key) {
                  <td [style.text-align]="col.align ?? 'left'" [class.hide-mobile]="col.hideOnMobile" [attr.data-label]="col.label">
                    @if (templates()[col.key]; as tpl) {
                      <ng-container *ngTemplateOutlet="tpl; context: { $implicit: row, index: i }" />
                    } @else {
                      {{ cellText(col, row) }}
                    }
                  </td>
                }
              </tr>
            }
          </tbody>
        }
      </table>
    </div>
    @if (loading()) {
      <app-loading [text]="loadingText()" />
    } @else if (!rows().length) {
      <app-empty-state [title]="emptyTitle()" [message]="emptyMessage()" icon="∅" />
    }
  `,
  styles: `
    :host { display: block; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius); overflow: hidden; }
    .scroller { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
    th {
      background: var(--color-surface-alt); color: var(--color-text-muted);
      font-weight: 600; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em;
      padding: 10px 14px; border-bottom: 1px solid var(--color-border); white-space: nowrap;
    }
    td { padding: 10px 14px; border-bottom: 1px solid var(--color-border); vertical-align: middle; }
    tbody tr:last-child td { border-bottom: 0; }
    tbody tr:hover td { background: var(--color-surface-alt); }
    table.clickable tbody tr { cursor: pointer; }
    @media (max-width: 720px) {
      .hide-mobile { display: none; }
    }
  `,
})
export class DataTableComponent<T> {
  readonly columns = input.required<TableColumn<T>[]>();
  readonly rows = input.required<readonly T[]>();
  readonly loading = input(false);
  readonly caption = input('');
  readonly loadingText = input('Loading…');
  readonly emptyTitle = input('No records found');
  readonly emptyMessage = input<string | null>(null);
  readonly clickable = input(false);
  readonly trackBy = input<((row: T) => unknown) | null>(null);
  readonly rowClick = output<T>();

  private readonly cellDefs = contentChildren(CellDefDirective);
  protected readonly templates = computed(() => {
    const map: Record<string, TemplateRef<{ $implicit: unknown; index: number }>> = {};
    for (const def of this.cellDefs()) {
      map[def.appCell()] = def.template;
    }
    return map;
  });

  protected cellText(col: TableColumn<T>, row: T): string {
    if (col.value) {
      const v = col.value(row);
      return v === null || v === undefined || v === '' ? '—' : String(v);
    }
    const v = (row as Record<string, unknown>)[col.key];
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v);
  }

  protected trackRow(row: T, index: number): unknown {
    const fn = this.trackBy();
    return fn ? fn(row) : index;
  }
}
