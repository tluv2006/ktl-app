// Discord -> OIDC bridge. Makes Discord look like a standard OIDC provider so Cognito can federate with it.
// Stateless: auth codes and state are HMAC-signed blobs; id tokens are RS256 signed with a key kept in SSM.
const crypto = require('crypto');
const { SSMClient, GetParameterCommand, PutParameterCommand } = require('@aws-sdk/client-ssm');

const ssm = new SSMClient({});
const E = process.env;
const b64u = (b) => Buffer.from(b).toString('base64url');
let KEY; // { priv, pub, kid, hmac }

async function loadKey() {
  if (KEY) return KEY;
  let pem;
  try { pem = (await ssm.send(new GetParameterCommand({ Name: E.KEY_PARAM, WithDecryption: true }))).Parameter.Value; }
  catch (e) {
    if (e.name !== 'ParameterNotFound') throw e;
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const fresh = privateKey.export({ type: 'pkcs8', format: 'pem' });
    try { await ssm.send(new PutParameterCommand({ Name: E.KEY_PARAM, Value: fresh, Type: 'SecureString', Overwrite: false })); } catch (_) { /* raced */ }
    pem = (await ssm.send(new GetParameterCommand({ Name: E.KEY_PARAM, WithDecryption: true }))).Parameter.Value;
  }
  const priv = crypto.createPrivateKey(pem);
  const pub = crypto.createPublicKey(priv);
  const jwk = pub.export({ format: 'jwk' });
  const kid = crypto.createHash('sha256').update(jwk.n).digest('base64url').slice(0, 16);
  KEY = { priv, jwk: { ...jwk, kid, use: 'sig', alg: 'RS256' }, kid, hmac: crypto.createHash('sha256').update(pem + 'hmac').digest() };
  return KEY;
}

const sign = (k, obj) => { const p = b64u(JSON.stringify(obj)); return p + '.' + crypto.createHmac('sha256', k.hmac).update(p).digest('base64url'); };
function unsign(k, s) {
  const [p, sig] = String(s || '').split('.');
  const want = crypto.createHmac('sha256', k.hmac).update(p || '').digest('base64url');
  if (!p || !sig || sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) throw new Error('bad signature');
  const o = JSON.parse(Buffer.from(p, 'base64url').toString());
  if (o.exp < Date.now() / 1000) throw new Error('expired');
  return o;
}
const jwt = (k, claims) => {
  const h = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: k.kid }));
  const p = b64u(JSON.stringify(claims));
  return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), k.priv).toString('base64url')}`;
};

const json = (code, body) => ({ statusCode: code, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) });
const redirect = (url) => ({ statusCode: 302, headers: { location: url }, body: '' });
const allowedRedirect = (u) => typeof u === 'string' && u.startsWith(E.COGNITO_DOMAIN + '/');

exports.handler = async (event) => {
  const k = await loadKey();
  const iss = 'https://' + event.requestContext.domainName;
  const path = event.rawPath;
  const q = event.queryStringParameters || {};
  try {
    if (path === '/.well-known/openid-configuration') return json(200, {
      issuer: iss, authorization_endpoint: iss + '/authorize', token_endpoint: iss + '/token', userinfo_endpoint: iss + '/userinfo', jwks_uri: iss + '/jwks',
      response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'],
      scopes_supported: ['openid', 'email', 'profile'], token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
      claims_supported: ['sub', 'email', 'email_verified', 'name', 'preferred_username', 'picture'] });
    if (path === '/jwks') return json(200, { keys: [k.jwk] });

    if (path === '/authorize') {
      if (q.client_id !== E.BRIDGE_CLIENT_ID || !allowedRedirect(q.redirect_uri)) return json(400, { error: 'invalid_request' });
      const state = sign(k, { redirect_uri: q.redirect_uri, state: q.state, nonce: q.nonce, exp: Math.floor(Date.now() / 1000) + 600 });
      return redirect('https://discord.com/oauth2/authorize?' + new URLSearchParams({ client_id: E.DISCORD_CLIENT_ID, response_type: 'code', scope: 'identify email', redirect_uri: iss + '/callback', state, prompt: 'none' }));
    }

    if (path === '/callback') {
      if (q.error) return json(400, { error: q.error, detail: q.error_description });
      const st = unsign(k, q.state);
      const tr = await fetch('https://discord.com/api/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: E.DISCORD_CLIENT_ID, client_secret: E.DISCORD_CLIENT_SECRET, grant_type: 'authorization_code', code: q.code, redirect_uri: iss + '/callback' }) });
      const tok = await tr.json();
      if (!tr.ok) return json(400, { error: 'discord_token_failed' });
      const ur = await fetch('https://discord.com/api/users/@me', { headers: { authorization: 'Bearer ' + tok.access_token, 'user-agent': 'ktl-bridge (https://ktl, 1.0)' } });
      const u = await ur.json();
      if (!ur.ok || !u.id) return json(400, { error: 'discord_user_failed' });
      const verified = !!(u.email && u.verified);
      const code = sign(k, { t: 'code', redirect_uri: st.redirect_uri, nonce: st.nonce, exp: Math.floor(Date.now() / 1000) + 300,
        user: { sub: u.id, email: verified ? u.email : `${u.id}@discord.invalid`, email_verified: true, name: u.global_name || u.username, preferred_username: u.username,
          picture: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${u.avatar.startsWith('a_') ? 'gif' : 'png'}?size=128` : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(u.id) >> 22n) % 6n)}.png` } });
      return redirect(st.redirect_uri + '?' + new URLSearchParams({ code, state: st.state || '' }));
    }

    if (path === '/token') {
      const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : (event.body || '');
      const f = Object.fromEntries(new URLSearchParams(raw));
      let id = f.client_id, secret = f.client_secret;
      const basic = (event.headers || {}).authorization;
      if (basic && basic.startsWith('Basic ')) { const [a, b] = Buffer.from(basic.slice(6), 'base64').toString().split(':'); id = decodeURIComponent(a); secret = decodeURIComponent(b || ''); }
      if (id !== E.BRIDGE_CLIENT_ID || secret !== E.BRIDGE_CLIENT_SECRET) return json(401, { error: 'invalid_client' });
      const c = unsign(k, f.code);
      if (c.t !== 'code' || c.redirect_uri !== f.redirect_uri) return json(400, { error: 'invalid_grant' });
      const now = Math.floor(Date.now() / 1000);
      const idToken = jwt(k, { iss, aud: id, iat: now, exp: now + 3600, nonce: c.nonce, ...c.user });
      const access = sign(k, { t: 'at', user: c.user, exp: now + 3600 });
      return json(200, { access_token: access, id_token: idToken, token_type: 'Bearer', expires_in: 3600 });
    }

    if (path === '/userinfo') {
      const a = ((event.headers || {}).authorization || '').replace(/^Bearer /i, '');
      const t = unsign(k, a);
      if (t.t !== 'at') throw new Error('bad token');
      return json(200, t.user);
    }
    return json(404, { error: 'not_found' });
  } catch (e) {
    console.error(e);
    return json(400, { error: 'invalid_request' });
  }
};
