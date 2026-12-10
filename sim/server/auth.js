// Sign-in for Deck Lab.
// discord mode: Cognito hosted UI with the Discord provider, PKCE, code exchanged on this server,
//               ID token verified against the pool's JWKS, then a signed session cookie.
// local mode:   no Cognito client configured yet; people pick their KTL player name.
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { JsonStore } = require('./store');

const b64u = b => Buffer.from(b).toString('base64url');

function settings(env = process.env) {
  const s = {
    clientId: env.COGNITO_CLIENT_ID || '',
    domain: (env.COGNITO_DOMAIN || '').replace(/\/$/, ''),
    region: env.COGNITO_REGION || 'us-east-1',
    poolId: env.COGNITO_USER_POOL_ID || '',
    publicUrl: (env.PUBLIC_URL || '').replace(/\/$/, ''),
    issuerOverride: env.COGNITO_ISSUER || '',
    admins: String(env.ADMIN_DISCORD_IDS || '1174175901014032457').split(',').map(s => s.trim()).filter(Boolean),
    localAdmins: String(env.LOCAL_ADMIN_PLAYERS || 'Uncle T').split(',').map(s => s.trim()).filter(Boolean)
  };
  s.issuer = s.issuerOverride || `https://cognito-idp.${s.region}.amazonaws.com/${s.poolId}`;
  s.mode = s.clientId && s.domain && s.poolId && s.publicUrl ? 'discord' : 'local';
  s.redirectUri = s.publicUrl + '/api/auth/callback';
  return s;
}

class Auth {
  constructor(dataDir, env = process.env) {
    this.cfg = settings(env);
    this.users = new JsonStore(path.join(dataDir, 'users.json'), {});
    const keyFile = path.join(dataDir, 'session.key');
    if (env.SESSION_SECRET) this.key = env.SESSION_SECRET;
    else {
      try { this.key = fs.readFileSync(keyFile, 'utf8').trim(); } catch { this.key = ''; }
      if (!this.key) { this.key = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(keyFile, this.key, { mode: 0o600 }); }
    }
    this.jwks = null; this.jwksAt = 0;
    this.secure = this.cfg.publicUrl.startsWith('https://');
  }

  // ---- signed cookies ----
  sign(obj) { const p = b64u(JSON.stringify(obj)); return p + '.' + crypto.createHmac('sha256', this.key).update(p).digest('base64url'); }
  unsign(v) {
    if (!v || !v.includes('.')) return null;
    const [p, sig] = v.split('.');
    const want = crypto.createHmac('sha256', this.key).update(p).digest('base64url');
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
    try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp && o.exp < Date.now() ? null : o; } catch { return null; }
  }
  cookie(res, name, value, maxAgeSec) {
    const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
    if (this.secure) parts.push('Secure');
    res.append('Set-Cookie', parts.join('; '));
  }
  readCookie(req, name) {
    const m = new RegExp('(?:^|;\\s*)' + name + '=([^;]+)').exec(req.headers.cookie || '');
    return m ? m[1] : null;
  }

  // ---- users ----
  publicUser(u) { return u && { id: u.id, name: u.name, picture: u.picture || '', player: u.player || '', admin: !!u.admin, discordId: u.discordId || '', via: u.via }; }
  upsert(u) {
    const prev = this.users.data[u.id] || {};
    const next = { ...prev, ...u, player: prev.player || u.player || '', created: prev.created || new Date().toISOString(), lastSeen: new Date().toISOString() };
    this.users.data[u.id] = next; this.users.save();
    return next;
  }
  get(id) { return this.users.data[id] || null; }
  list() { return Object.values(this.users.data).map(u => this.publicUser(u)); }
  setPlayer(id, player) { const u = this.users.data[id]; if (!u) return null; u.player = player; this.users.save(); return u; }
  startSession(res, user) { this.cookie(res, 'kdl_session', this.sign({ uid: user.id, exp: Date.now() + 30 * 864e5 }), 30 * 86400); }

  middleware() {
    return (req, res, next) => {
      const s = this.unsign(this.readCookie(req, 'kdl_session'));
      req.user = s ? this.get(s.uid) : null;
      next();
    };
  }

  // ---- Cognito ----
  async keys() {
    if (this.jwks && Date.now() - this.jwksAt < 3600e3) return this.jwks;
    const r = await fetch(this.cfg.issuer + '/.well-known/jwks.json');
    if (!r.ok) throw new Error('Could not load the sign-in keys');
    this.jwks = (await r.json()).keys; this.jwksAt = Date.now();
    return this.jwks;
  }
  async verify(idToken) {
    const [h, p, sig] = String(idToken).split('.');
    const header = JSON.parse(Buffer.from(h, 'base64url'));
    const claims = JSON.parse(Buffer.from(p, 'base64url'));
    if (header.alg !== 'RS256') throw new Error('Unexpected token type');
    let jwk = (await this.keys()).find(k => k.kid === header.kid);
    if (!jwk) { this.jwks = null; jwk = (await this.keys()).find(k => k.kid === header.kid); }
    if (!jwk) throw new Error('Unknown signing key');
    const ok = crypto.verify('RSA-SHA256', Buffer.from(h + '.' + p), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(sig, 'base64url'));
    if (!ok) throw new Error('Bad token signature');
    if (claims.iss !== this.cfg.issuer) throw new Error('Wrong token issuer');
    if (claims.aud !== this.cfg.clientId) throw new Error('Token is for another app');
    if (claims.token_use !== 'id') throw new Error('Not an ID token');
    if (claims.exp * 1000 < Date.now() - 60e3) throw new Error('Token expired');
    return claims;
  }
  userFromClaims(c) {
    let discordId = '';
    const m = /^discord_(\d+)$/i.exec(c['cognito:username'] || '');
    if (m) discordId = m[1];
    if (!discordId && c.identities) { try { const ids = typeof c.identities === 'string' ? JSON.parse(c.identities) : c.identities; const d = ids.find(i => /discord/i.test(i.providerName)); if (d) discordId = d.userId; } catch { /* ignore */ } }
    const groups = [].concat(c['cognito:groups'] || []);
    return {
      id: discordId ? 'discord:' + discordId : 'cognito:' + c.sub, sub: c.sub, discordId,
      name: c.name || c.nickname || c.preferred_username || c.email || 'Player', picture: c.picture || '',
      admin: groups.includes('admin') || (discordId && this.cfg.admins.includes(discordId)), via: 'discord'
    };
  }

  routes(app) {
    const cfg = this.cfg;
    app.get('/api/auth/login', (req, res) => {
      if (cfg.mode !== 'discord') return res.redirect('/#signin');
      const state = b64u(crypto.randomBytes(18));
      const verifier = b64u(crypto.randomBytes(48));
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      this.cookie(res, 'kdl_oauth', this.sign({ state, verifier, exp: Date.now() + 10 * 60e3 }), 600);
      const q = new URLSearchParams({ response_type: 'code', client_id: cfg.clientId, redirect_uri: cfg.redirectUri, scope: 'openid profile email', state, code_challenge: challenge, code_challenge_method: 'S256', identity_provider: 'Discord' });
      res.redirect(`${cfg.domain}/oauth2/authorize?${q}`);
    });
    app.get('/api/auth/callback', async (req, res) => {
      const fail = msg => res.redirect('/#signin?error=' + encodeURIComponent(msg));
      try {
        const st = this.unsign(this.readCookie(req, 'kdl_oauth'));
        this.cookie(res, 'kdl_oauth', '', 0);
        if (req.query.error) return fail(String(req.query.error_description || req.query.error));
        if (!st || !req.query.state || st.state !== req.query.state) return fail('Sign-in expired. Please try again.');
        const r = await fetch(`${cfg.domain}/oauth2/token`, {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'authorization_code', client_id: cfg.clientId, code: String(req.query.code || ''), redirect_uri: cfg.redirectUri, code_verifier: st.verifier })
        });
        const tok = await r.json().catch(() => ({}));
        if (!r.ok || !tok.id_token) return fail(tok.error_description || tok.error || 'Sign-in failed');
        const user = this.upsert(this.userFromClaims(await this.verify(tok.id_token)));
        this.startSession(res, user);
        res.redirect(user.player ? '/#home' : '/#home?pick=1');
      } catch (e) { fail(e.message); }
    });
    // Local mode: pick a KTL player name (only while Discord sign-in isn't configured).
    app.post('/api/auth/local', (req, res) => {
      if (cfg.mode !== 'local') return res.status(400).json({ error: 'Use Discord sign-in.' });
      const player = String((req.body && req.body.player) || '').trim().slice(0, 40);
      if (!player) return res.status(400).json({ error: 'Pick a player.' });
      const user = this.upsert({ id: 'local:' + player.toLowerCase(), name: player, player, admin: cfg.localAdmins.includes(player), via: 'local' });
      this.startSession(res, user);
      res.json(this.publicUser(user));
    });
    app.post('/api/auth/logout', (req, res) => {
      this.cookie(res, 'kdl_session', '', 0);
      const logoutUrl = cfg.mode === 'discord' ? `${cfg.domain}/logout?${new URLSearchParams({ client_id: cfg.clientId, logout_uri: cfg.publicUrl + '/' })}` : '';
      res.json({ ok: true, logoutUrl });
    });
    app.get('/api/me', (req, res) => res.json({ mode: cfg.mode, user: this.publicUser(req.user) }));
    // Pick or change your KTL player name. Players set their own once; admin can change anyone's.
    app.put('/api/me/player', (req, res) => {
      if (!req.user) return res.status(401).json({ error: 'Sign in first.' });
      const player = String((req.body && req.body.player) || '').trim().slice(0, 40);
      if (!player) return res.status(400).json({ error: 'Pick a player.' });
      if (req.user.player && req.user.player !== player && !req.user.admin) return res.status(403).json({ error: 'Ask Tluv to change your player name.' });
      res.json(this.publicUser(this.setPlayer(req.user.id, player)));
    });
    app.get('/api/users', this.need('admin'), (req, res) => res.json(this.list()));
    app.put('/api/users/:id', this.need('admin'), (req, res) => {
      const u = this.setPlayer(req.params.id, String((req.body && req.body.player) || '').trim());
      u ? res.json(this.publicUser(u)) : res.status(404).json({ error: 'No such user' });
    });
  }

  need(level) {
    return (req, res, next) => {
      if (!req.user) return res.status(401).json({ error: 'Sign in first.' });
      if (level === 'admin' && !req.user.admin) return res.status(403).json({ error: 'Only Tluv can do that.' });
      next();
    };
  }
}

module.exports = { Auth, settings };
