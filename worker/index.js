/* Every request comes through here first (assets.run_worker_first), so no file
   of the app is served and no data is read without a valid session.         */
import { clearedCookie, isLoggedIn, login, logout, setupProblem } from './auth.js';
import { loginPage, messagePage } from './pages.js';
import { MAX_BODY, sync } from './sync.js';

/* Needed before login and free of personal data: the Android app checks
   assetlinks.json, browsers fetch the manifest and icons without cookies, and
   an installed service worker must always be able to update itself. */
const PUBLIC = new Set(['/.well-known/assetlinks.json', '/manifest.webmanifest', '/sw.js',
  '/icon-192.png', '/icon-512.png', '/icon-512-mask.png']);

/* the only other server the app talks to is the product search, see SHOP PRODUCTS in index.html */
const CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; " +
  "img-src 'self' data:; connect-src 'self' https://search.openfoodfacts.org; manifest-src 'self'; worker-src 'self'; form-action 'self'; " +
  "base-uri 'none'; frame-ancestors 'none'";
const CSP_NO_SCRIPT = CSP.replace("script-src 'self' 'unsafe-inline'; ", '');

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let response;
    try {
      response = await route(request, env, url);
    } catch (e) {
      console.error('request failed:', url.pathname, e && e.message);
      response = url.pathname.startsWith('/api/')
        ? json(500, { error: 'server error' })
        : page(500, messagePage('Something went wrong', 'Please try again in a moment.'));
    }
    return secured(response);
  },
};

async function route(request, env, url) {
  const path = url.pathname, method = request.method, read = method === 'GET' || method === 'HEAD';
  if (read && PUBLIC.has(path)) return env.ASSETS.fetch(request);

  const problem = setupProblem(env);
  if (problem) {
    return path.startsWith('/api/') ? json(503, { error: 'not set up' })
      : page(503, messagePage('Almost ready', problem + ' Until then nobody can log in.'));
  }

  /* other websites must not be able to send anything on the user's behalf */
  if (!read && request.headers.get('Origin') !== url.origin) return json(403, { error: 'wrong origin' });

  if (path === '/login') {
    if (method === 'POST') return submitLogin(request, env);
    if (!read) return json(405, { error: 'method not allowed' });
    return (await isLoggedIn(env, request)) ? redirect('/') : page(200, loginPage());
  }

  if (!(await isLoggedIn(env, request))) {
    if (read && (path === '/' || path === '/index.html')) return redirect('/login');
    return json(401, { error: 'login required' });
  }

  if (path === '/api/sync' || path === '/api/logout') {
    if (method !== 'POST') return json(405, { error: 'method not allowed' });
    const text = await bodyText(request, MAX_BODY);
    if (text === null) return json(413, { error: 'too large' });
    let body;
    try { body = JSON.parse(text || '{}'); } catch { return json(400, { error: 'not JSON' }); }
    if (path === '/api/sync') {
      const result = await sync(env, body);
      return json(result.status, result.body);
    }
    await logout(env, request, !!(body && body.everywhere));
    return json(200, { ok: true }, { 'Set-Cookie': clearedCookie() });
  }

  if (!read) return json(405, { error: 'method not allowed' });
  /* the installed app starts at /index.html; serve it directly, because a
     service worker cannot replay a redirect while offline */
  return env.ASSETS.fetch(path === '/index.html' ? new Request(new URL('/', url), request) : request);
}

async function submitLogin(request, env) {
  const text = await bodyText(request, 8192);
  const form = new URLSearchParams(text || '');
  const user = (form.get('username') || '').trim(), pass = (form.get('password') || '').trim();
  const result = await login(env, request, user, pass);
  if (result.cookie) return redirect('/', { 'Set-Cookie': result.cookie });
  if (result.error === 'limited') {
    return page(429, loginPage('Too many tries. Wait 15 minutes, then try again.'), { 'Retry-After': '900' });
  }
  return page(401, loginPage('Wrong username or password.'));
}

/* the body as text, or null when it is larger than allowed */
async function bodyText(request, max) {
  if (Number(request.headers.get('Content-Length')) > max) return null;
  if (!request.body) return '';
  const parts = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > max) return null;
    parts.push(chunk);
  }
  return new Blob(parts).text();
}

const json = (status, body, headers) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const page = (status, html, headers) => new Response(html, {
  status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP_NO_SCRIPT, ...headers } });
const redirect = (to, headers) => new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store', ...headers } });

function secured(response) {
  const r = new Response(response.body, response);
  const set = (name, value) => { if (!r.headers.has(name)) r.headers.set(name, value); };
  set('Content-Security-Policy', CSP);
  set('X-Content-Type-Options', 'nosniff');
  set('X-Frame-Options', 'DENY');
  set('Referrer-Policy', 'same-origin');
  set('X-Robots-Tag', 'noindex, nofollow');
  set('Strict-Transport-Security', 'max-age=31536000');
  if (!r.headers.get('Cache-Control')?.includes('no-store')) r.headers.set('Cache-Control', 'private, no-cache');
  return r;
}
