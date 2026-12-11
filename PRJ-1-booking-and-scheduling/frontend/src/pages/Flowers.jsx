import { useState } from 'react';
import { useFetch } from '../hooks.js';
import { OrderList } from '../components/Lists.jsx';
import OrderFlow from '../components/OrderFlow.jsx';
import { money } from '../lib/format.js';
import { lookOf, OCCASION_LABEL } from '../lib/products.js';

function ProductCard({ product, onOrder }) {
  const look = lookOf(product.id);
  return (
    <article className="product">
      <div className="art" style={{ background: look.tint }} aria-hidden="true">{look.emoji}</div>
      <div className="product-body">
        <h3>{product.name}</h3>
        <p className="price">{money(product.priceCents)}</p>
        <p className="muted small">{product.occasions.map((o) => OCCASION_LABEL[o] ?? o).join(' · ')}</p>
        <div className="btn-row">
          <button type="button" className="btn primary" onClick={() => onOrder(product)}>Order</button>
        </div>
      </div>
    </article>
  );
}

export default function Flowers() {
  const { data, error, loading } = useFetch('/api/shop/products');
  const [occasion, setOccasion] = useState('');
  const [ordering, setOrdering] = useState(null);

  const products = data?.products ?? [];
  const occasions = [...new Set(products.flatMap((p) => p.occasions))];
  const shown = occasion ? products.filter((p) => p.occasions.includes(occasion)) : products;

  return (
    <main className="wrap page theme-shop">
      <header className="page-head">
        <div>
          <p className="eyebrow">Flower shop</p>
          <h1>Fresh flowers, delivered</h1>
          <p className="muted">Pick a bouquet, choose a day, and pay on a secure page. We deliver Monday to Saturday, up to 30 days ahead.</p>
        </div>
      </header>

      <fieldset className="field">
        <legend>Occasion</legend>
        <div className="btn-row">
          <button type="button" className={`chip ${occasion === '' ? 'on' : ''}`} aria-pressed={occasion === ''} onClick={() => setOccasion('')}>All</button>
          {occasions.map((o) => (
            <button key={o} type="button" className={`chip ${occasion === o ? 'on' : ''}`} aria-pressed={occasion === o} onClick={() => setOccasion(o)}>{OCCASION_LABEL[o] ?? o}</button>
          ))}
        </div>
      </fieldset>

      {error && <p className="alert" role="alert">{error.message}</p>}
      {loading && !products.length && <p className="muted">Loading the shop…</p>}
      <div className="products">
        {shown.map((p) => <ProductCard key={p.id} product={p} onOrder={setOrdering} />)}
      </div>
      {!loading && !shown.length && <p className="muted">Nothing for that occasion right now.</p>}

      <section className="panel" aria-labelledby="my-orders">
        <h2 id="my-orders">Your orders</h2>
        <OrderList />
      </section>

      {ordering && <OrderFlow key={ordering.id} product={ordering} onClose={() => setOrdering(null)} />}
    </main>
  );
}
