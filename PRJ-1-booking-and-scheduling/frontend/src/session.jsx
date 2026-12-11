import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from './api.js';

// Who is signed in (demo sign-in only), what the server says about itself, and a counter that tells every
// screen to reload its data after something changed, whether a button or the chat assistant changed it.
const Ctx = createContext(null);
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children }) {
  const [info, setInfo] = useState(null);
  const [token, setTokenState] = useState(getToken());
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    api('/dev/info', { token: '' })
      .then((d) => live && setInfo(d))
      .catch(() => live && setInfo({ unavailable: true, identities: [], mode: 'unknown', limits: null }));
    return () => { live = false; };
  }, []);

  const person = useMemo(() => info?.identities?.find((i) => i.token === token) ?? null, [info, token]);

  // A token the server no longer offers is dropped, so the page never pretends to be signed in.
  useEffect(() => {
    if (info && token && !person) { setToken(''); setTokenState(''); }
  }, [info, token, person]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const signIn = useCallback((t) => { setToken(t); setTokenState(t); }, []);
  const signOut = useCallback(() => { setToken(''); setTokenState(''); }, []);

  // Until the server has said who the demo people are, the stored token is used as it is. Reporting '' for that
  // moment and the token afterwards would look like a change of person and wipe a chat that had already started.
  const activeToken = info ? (person ? token : '') : token;
  const value = useMemo(
    () => ({ info, token: activeToken, person, signedIn: Boolean(person), signIn, signOut, version, refresh }),
    [info, activeToken, person, signIn, signOut, version, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
