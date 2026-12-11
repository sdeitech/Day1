import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useSession } from './session.jsx';

// Load a path, and again whenever the path, the signed-in person or the shared data version changes.
// The old data stays on screen while the new data loads, so lists do not flash empty.
export function useFetch(path, { enabled = true } = {}) {
  const { version, token } = useSession();
  const [state, setState] = useState({ data: null, error: null, loading: Boolean(enabled && path) });

  useEffect(() => {
    if (!enabled || !path) {
      setState({ data: null, error: null, loading: false });
      return undefined;
    }
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    api(path, { token })
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((error) => live && setState({ data: null, error, loading: false }));
    return () => { live = false; };
  }, [path, enabled, version, token]);

  return state;
}

const secondsLeft = (iso) => (iso ? Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000)) : 0);

// Whole seconds until a time, counting down once a second.
export function useCountdown(iso) {
  const [left, setLeft] = useState(() => secondsLeft(iso));
  useEffect(() => {
    const tick = () => setLeft(secondsLeft(iso));
    tick();
    if (!iso) return undefined;
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [iso]);
  return left;
}
