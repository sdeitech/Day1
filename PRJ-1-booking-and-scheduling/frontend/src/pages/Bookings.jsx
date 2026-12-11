import { Link } from 'react-router-dom';
import { AppointmentList, MessageList, OrderList } from '../components/Lists.jsx';

export default function Bookings() {
  return (
    <main className="wrap page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Account</p>
          <h1>My bookings</h1>
          <p className="muted">Everything you have booked or ordered, whether you used the screens or the assistant.</p>
        </div>
      </header>
      <div className="two-col">
        <section className="panel theme-clinic" aria-labelledby="appts">
          <h2 id="appts">Appointments</h2>
          <AppointmentList />
          <p><Link to="/clinic" className="link">Book another appointment</Link></p>
        </section>
        <section className="panel theme-shop" aria-labelledby="orders">
          <h2 id="orders">Flower orders</h2>
          <OrderList />
          <p><Link to="/flowers" className="link">Order flowers</Link></p>
        </section>
      </div>
      <section className="panel" aria-labelledby="msgs">
        <h2 id="msgs">Messages we sent you</h2>
        <MessageList />
      </section>
    </main>
  );
}
