import { createContext, useContext, useEffect, useState } from 'react';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rand = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const redirectUri = () => window.location.origin + '/';
const KEY = 'ktl.tokens';

function parse(idToken) {
  const c = JSON.parse(atob(idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  let groups = c['cognito:groups'] || [];
  if (typeof groups === 'string') groups = groups.replace(/[\[\]]/g, '').split(/[ ,]+/).filter(Boolean);
  return { email: c.email || c['cognito:username'], name: c.name || c.preferred_username || c.email, picture: c.picture || '', groups, isAdmin: groups.includes('admin'), exp: c.exp, sub: c.sub };
}

function load() {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!t) return null;
    const u = parse(t.id_token);
    if (u.exp * 1000 < Date.now()) { localStorage.removeItem(KEY); return null; }
    return { ...t, user: u };
  } catch { return null; }
}

export function AuthProvider({ children }) {
  const [cfg, setCfg] = useState(null);
  const [session, setSession] = useState(load);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const config = await (await fetch('/config.json', { cache: 'no-store' })).json();
        setCfg(config);
        const q = new URLSearchParams(window.location.search);
        const code = q.get('code');
        if (code) {
          const verifier = sessionStorage.getItem('ktl.verifier');
          const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: config.clientId, code, redirect_uri: redirectUri(), code_verifier: verifier || '' });
          const r = await fetch(config.hostedUi + '/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
          const t = await r.json();
          if (!r.ok) throw new Error(t.error || 'Sign-in failed');
          localStorage.setItem(KEY, JSON.stringify(t));
          setSession({ ...t, user: parse(t.id_token) });
          window.history.replaceState({}, '', window.location.pathname + window.location.hash);
        } else if (q.get('error')) {
          setError(q.get('error_description') || q.get('error'));
          window.history.replaceState({}, '', window.location.pathname + window.location.hash);
        }
      } catch (e) { setError(String(e.message || e)); }
      setBusy(false);
    })();
  }, []);

  async function signIn(signup = false, provider = '') {
    const verifier = rand(48);
    sessionStorage.setItem('ktl.verifier', verifier);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const p = new URLSearchParams({ client_id: cfg.clientId, response_type: 'code', scope: 'openid email profile', redirect_uri: redirectUri(), code_challenge: challenge, code_challenge_method: 'S256', state: rand(12), ...(provider ? { identity_provider: provider } : {}) });
    window.location.href = cfg.hostedUi + (signup ? '/signup?' : '/oauth2/authorize?') + p;
  }
  function signOut() {
    localStorage.removeItem(KEY);
    setSession(null);
    window.location.href = cfg.hostedUi + '/logout?' + new URLSearchParams({ client_id: cfg.clientId, logout_uri: redirectUri() });
  }
  async function api(path, opts = {}) {
    const r = await fetch(cfg.apiUrl + path, { ...opts, headers: { 'content-type': 'application/json', authorization: session.id_token, ...(opts.headers || {}) } });
    if (!r.ok) throw new Error((await r.text()) || r.status);
    return r.json();
  }

  return <Ctx.Provider value={{ cfg, user: session && session.user, ready: !busy, error, signIn, signOut, api }}>{children}</Ctx.Provider>;
}
