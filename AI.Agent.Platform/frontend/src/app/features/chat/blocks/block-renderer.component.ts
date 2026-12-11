import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ConfirmationDecision, UiBlock } from '../../../core/models';
import { AppointmentBlockComponent } from './appointment-block.component';
import { BlockAction, dataOf } from './block-action';
import { CartBlockComponent } from './cart-block.component';
import { ClinicsBlockComponent } from './clinics-block.component';
import { ConfirmationBlockComponent } from './confirmation-block.component';
import { EmergencyBlockComponent } from './emergency-block.component';
import { HandoverBlockComponent } from './handover-block.component';
import { PaymentBlockComponent } from './payment-block.component';
import { ProductsBlockComponent } from './products-block.component';
import { ProvidersBlockComponent } from './providers-block.component';
import { SlotsBlockComponent } from './slots-block.component';
import { TransactionBlockComponent } from './transaction-block.component';

/** Dispatches a UiBlock to its renderer by `type`. Unknown types render nothing. */
@Component({
  selector: 'app-block-renderer',
  imports: [
    ClinicsBlockComponent,
    ProvidersBlockComponent,
    SlotsBlockComponent,
    AppointmentBlockComponent,
    ProductsBlockComponent,
    CartBlockComponent,
    ConfirmationBlockComponent,
    TransactionBlockComponent,
    PaymentBlockComponent,
    HandoverBlockComponent,
    EmergencyBlockComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (block().type) {
      @case ('clinics') { <app-clinics-block [block]="block()" /> }
      @case ('providers') { <app-providers-block [block]="block()" /> }
      @case ('slots') { <app-slots-block [block]="block()" [disabled]="disabled()" (action)="action.emit($event)" /> }
      @case ('appointment') { <app-appointment-block [block]="block()" /> }
      @case ('products') { <app-products-block [block]="block()" [disabled]="disabled()" (action)="action.emit($event)" /> }
      @case ('cart') { <app-cart-block [block]="block()" /> }
      @case ('confirmation') {
        <app-confirmation-block [block]="block()" [disabled]="disabled()" [decision]="decision()" (action)="action.emit($event)" />
      }
      @case ('transaction') { <app-transaction-block [block]="block()" /> }
      @case ('payment') { <app-payment-block [block]="block()" /> }
      @case ('handover') { <app-handover-block [block]="block()" /> }
      @case ('emergency') { <app-emergency-block [block]="block()" /> }
    }
  `,
  styles: `:host { display: block; } :host(:empty) { display: none; }`,
})
export class BlockRendererComponent {
  readonly block = input.required<UiBlock>();
  readonly disabled = input(false);
  /** Map of confirmationId → decision already taken. */
  readonly decisions = input<Readonly<Record<string, ConfirmationDecision>>>({});
  readonly action = output<BlockAction>();

  protected readonly decision = computed<ConfirmationDecision | null>(() => {
    const id = dataOf<{ confirmationId: string }>(this.block().data).confirmationId;
    return id ? (this.decisions()[id] ?? null) : null;
  });
}
