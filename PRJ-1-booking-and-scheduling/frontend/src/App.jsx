import { useEffect } from 'react';
import { Route, Routes, useLocation, useMatch } from 'react-router-dom';
import { ChatProvider } from './chat.jsx';
import { SessionProvider } from './session.jsx';
import ChatWidget from './components/ChatWidget.jsx';
import Header from './components/Header.jsx';
import Bookings from './pages/Bookings.jsx';
import Clinic from './pages/Clinic.jsx';
import Flowers from './pages/Flowers.jsx';
import Home from './pages/Home.jsx';
import Pay from './pages/Pay.jsx';

function NotFound() {
  return <main className="wrap page"><h1>Page not found</h1><p className="muted">Use the menu above to find what you need.</p></main>;
}

// A new page starts at the top, the way a separate page would.
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

export default function App() {
  // The payment page is its own page, like the provider's would be: no site header, no assistant.
  const paying = useMatch('/pay/:ref');
  if (paying) return <Pay paymentRef={paying.params.ref} />;
  return (
    <SessionProvider>
      <ChatProvider>
        <a className="skip" href="#content">Skip to content</a>
        <ScrollToTop />
        <Header />
        <div id="content">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/clinic" element={<Clinic />} />
            <Route path="/flowers" element={<Flowers />} />
            <Route path="/bookings" element={<Bookings />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </div>
        <footer className="site-footer wrap">
          <p>Maple Street Clinic &amp; Flowers. Sample site: every name, time and price is made up, and nothing is really sent or charged.</p>
        </footer>
        <ChatWidget />
      </ChatProvider>
    </SessionProvider>
  );
}
