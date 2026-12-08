async function call(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}
export const api = {
  get: u => call('GET', u),
  post: (u, b) => call('POST', u, b || {}),
  put: (u, b) => call('PUT', u, b),
  del: u => call('DELETE', u)
};
