import { useRef } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useSession } from '../session.jsx';
import { useChat } from '../chat.jsx';

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <circle cx="16" cy="16" r="16" fill="currentColor" />
      <path d="M14 8h4v6h6v4h-6v6h-4v-6H8v-4h6z" fill="#fff" />
    </svg>
  );
}

function AccountMenu() {
  const { info, person, signIn, signOut } = useSession();
  const menu = useRef(null);
  const close = () => { if (menu.current) menu.current.open = false; };
  const people = info?.identities ?? [];

  return (
    <details className="menu" ref={menu}>
      <summary className="btn ghost">{person ? person.label : 'Sign in'}</summary>
      <div className="menu-panel" role="group" aria-label="Demo sign-in">
        <p className="menu-note">Demo sign-in. Pick a made-up person.</p>
        {people.map((p) => (
          <button key={p.token} type="button" className="menu-item" aria-pressed={person?.token === p.token} onClick={() => { signIn(p.token); close(); }}>
            {p.label}{person?.token === p.token ? ' ✓' : ''}
          </button>
        ))}
        {!people.length && <p className="menu-note">Sign-in is not available.</p>}
        {person && <button type="button" className="menu-item" onClick={() => { signOut(); close(); }}>Sign out</button>}
      </div>
    </details>
  );
}

export default function Header() {
  const { setOpen } = useChat();
  return (
    <header className="site-header">
      <div className="wrap bar">
        <Link to="/" className="brand" aria-label="Maple Street, home">
          <Logo />
          <span>Maple Street<small>Clinic &amp; Flowers</small></span>
        </Link>
        <nav aria-label="Main">
          <NavLink to="/" end>Home</NavLink>
          <NavLink to="/clinic">Clinic</NavLink>
          <NavLink to="/flowers">Flowers</NavLink>
          <NavLink to="/bookings">My bookings</NavLink>
        </nav>
        <div className="bar-actions">
          <button type="button" className="btn assistant" onClick={() => setOpen(true)}>Ask the assistant</button>
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
