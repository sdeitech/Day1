import { Link } from 'react-router-dom';
import { useChat } from '../chat.jsx';

export default function Home() {
  const { setOpen } = useChat();
  return (
    <main className="wrap page">
      <section className="hero">
        <p className="eyebrow">Maple Street</p>
        <h1>Care and flowers, with one friendly assistant.</h1>
        <p className="lead">Book a clinic appointment, send flowers, or just tell the assistant what you need in your own words.</p>
        <div className="btn-row">
          <button type="button" className="btn primary big" onClick={() => setOpen(true)}>Ask the assistant</button>
          <Link to="/bookings" className="btn ghost big">My bookings</Link>
        </div>
      </section>

      <div className="two-col">
        <article className="tile theme-clinic">
          <h2>Clinic appointments</h2>
          <p>See the week at a glance, pick a free time with Dr. Example or Dr. Sample, and confirm. Move or cancel any time.</p>
          <div className="btn-row">
            <Link to="/clinic" className="btn primary">Book an appointment</Link>
          </div>
        </article>
        <article className="tile theme-shop">
          <h2>Flower shop</h2>
          <p>Roses, tulips, sunflowers and more, delivered Monday to Saturday. The total is worked out for you before you pay.</p>
          <div className="btn-row">
            <Link to="/flowers" className="btn primary">Order flowers</Link>
          </div>
        </article>
      </div>

    </main>
  );
}
