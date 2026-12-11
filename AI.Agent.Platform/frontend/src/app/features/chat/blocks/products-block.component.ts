import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ProductItem, UiBlock } from '../../../core/models';
import { BadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { BlockAction, itemsOf } from './block-action';

@Component({
  selector: 'app-products-block',
  imports: [BadgeComponent, ButtonComponent, MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chat-block' },
  template: `
    <div class="block-title">{{ block().title || 'Products' }}</div>
    <div class="grid">
      @for (p of items(); track p.variantId || p.productId) {
        <article class="product">
          <div class="img">
            @if (p.imageUrl) {
              <img [src]="p.imageUrl" [alt]="p.name" loading="lazy" />
            } @else {
              <span aria-hidden="true">{{ p.name.charAt(0) }}</span>
            }
          </div>
          <div class="body">
            <h4>{{ p.name }}</h4>
            @if (p.description) { <p class="desc">{{ p.description }}</p> }
            <div class="row price-row">
              <span class="price">{{ p.price | money: p.currency }}</span>
              @if (p.inStock) {
                <app-badge tone="success">In stock</app-badge>
              } @else {
                <app-badge tone="danger">Out of stock</app-badge>
              }
            </div>
            <button appButton variant="primary" size="sm" [block]="true" [disabled]="disabled() || !p.inStock" (click)="add(p)">
              Add to cart
            </button>
          </div>
        </article>
      } @empty {
        <p class="muted small">No products found.</p>
      }
    </div>
  `,
  styles: `
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 10px; }
    .product { display: flex; flex-direction: column; border: 1px solid var(--color-border); border-radius: var(--radius); overflow: hidden; background: var(--color-surface); }
    .img {
      height: 110px; display: grid; place-items: center; overflow: hidden;
      background: linear-gradient(135deg, #f5f3ff, #fdf2f8); color: var(--color-primary); font-size: 2rem; font-weight: 700;
    }
    .img img { width: 100%; height: 100%; object-fit: cover; }
    .body { padding: 10px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
    h4 { font-size: 0.88rem; }
    .desc { font-size: 0.75rem; color: var(--color-text-muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .price-row { justify-content: space-between; margin-top: auto; }
    .price { font-weight: 700; }
  `,
})
export class ProductsBlockComponent {
  readonly block = input.required<UiBlock>();
  readonly disabled = input(false);
  readonly action = output<BlockAction>();
  protected readonly items = computed(() => itemsOf<ProductItem>(this.block().data));

  protected add(p: ProductItem): void {
    this.action.emit({ kind: 'send', text: `Please add ${p.name} (variant ${p.variantId}) to my cart` });
  }
}
