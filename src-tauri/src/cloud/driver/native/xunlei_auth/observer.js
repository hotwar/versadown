(() => {
  'use strict';
  if (location.origin !== 'https://pan.xunlei.com' || window.__versadownXunleiAuth) return;
  const clientId = 'Xqp0kJBXWhwaTpB6';
  const driveHost = 'api-pan.xunlei.com';
  const authHost = 'xluser-ssl.xunlei.com';
  const text = value => typeof value === 'string' ? value : '';
  const timestamp = value => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : text(value);
  const ticketUser = value => text(value) === '0' ? '' : text(value);
  const json = value => { try { return JSON.parse(value); } catch { return null; } };
  const claims = token => {
    try { return json(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) || {}; }
    catch { return {}; }
  };
  let identity = '', identityDevice = '', generation = 0, candidate = null, signedInAt = 0, phase = 'waiting_login';
  let oauth = null;
  const tickets = new Map();
  window.addEventListener('message', event => {
    if (event.origin === 'https://i.xunlei.com'
      && event.data?.type === 'versadown-xunlei-password'
      && event.data.error === 'plugin_update_required' && !candidate) phase = 'incompatible';
  });
  function begin(url, method, headers, body) {
    try {
      const parsed = new URL(url, location.href);
      if (parsed.protocol !== 'https:' || parsed.port || ![driveHost, authHost].includes(parsed.hostname)) return null;
      const h = new Headers(headers);
      const bearer = (h.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const payload = claims(bearer);
      const sub = text(payload.sub);
      // JWT fields select a candidate only. Both the official response and
      // the native root request must accept it before authorization succeeds.
      if (sub && identity !== sub) {
        identity = sub; generation++; candidate = null;
        identityDevice = h.get('x-device-id') || '';
        if (oauth?.sub !== sub) oauth = null;
        // The official captcha exchange commonly finishes before the first
        // bearer request. Keep its matching ticket when identity is first
        // established; discard every other account's metadata.
        for (const [key, ticket] of tickets) {
          if (ticket.user !== sub && (ticket.user || ticket.device !== identityDevice)) tickets.delete(key);
        }
        signedInAt = 0; phase = 'checking_session';
      }
      return {url:parsed, method:String(method || 'GET').toUpperCase(), headers:h,
        body:typeof body === 'string' ? json(body) : null, bearer, payload, sub, generation};
    } catch { return null; }
  }
  function finish(request, status, value) {
    if (!request) return;
    if (request.generation !== generation
      && !(request.url.hostname === authHost && request.url.pathname === '/v1/shield/captcha/init'
        && (ticketUser(request.body?.meta?.user_id) === identity
          || (!ticketUser(request.body?.meta?.user_id) && request.body?.device_id === identityDevice)))) return;
    const {url, headers, body, bearer, payload, sub, method} = request;
    if (status === 401 && bearer && sub === identity) { candidate = null; phase = 'waiting_login'; return; }
    if (status < 200 || status >= 300 || !value || typeof value !== 'object' || value.error
      || Number(value.error_code || value.code || 0) !== 0) return;
    const now = Math.floor(Date.now() / 1000);
    if (url.hostname === authHost && url.pathname === '/v1/shield/captcha/init') {
      if (body?.client_id !== clientId || body?.meta?.package_name !== 'pan.xunlei.com'
        || !value.captcha_token || value.url || !body.device_id) return;
      tickets.set(value.captcha_token, {user:ticketUser(body.meta.user_id), device:body.device_id,
        captcha_token:value.captcha_token, expires_at:now + Number(value.expires_in || 0),
        captcha_sign:text(body.meta.captcha_sign), timestamp:timestamp(body.meta.timestamp),
        client_version:text(body.meta.client_version), package_name:'pan.xunlei.com'});
      if (tickets.size > 8) tickets.delete(tickets.keys().next().value);
      return;
    }
    if (url.hostname === authHost && /^\/v1\/auth\/(token|signin)$/.test(url.pathname)) {
      const id = text(value.sub || claims(text(value.access_token)).sub);
      if (id && (!identity || id === identity)) oauth = {sub:id, access:text(value.access_token), refresh:text(value.refresh_token)};
      return;
    }
    if (!bearer || !sub || headers.get('x-client-id') !== clientId || !headers.get('x-device-id')) return;
    if (!signedInAt) signedInAt = Date.now();
    if (!candidate) phase = 'waiting_drive';
    if (url.hostname !== driveHost || url.pathname !== '/drive/v1/files' || method !== 'GET'
      || (url.searchParams.get('parent_id') || '') !== '' || !Array.isArray(value.files)) return;
    const device = headers.get('x-device-id');
    const captcha = headers.get('x-captcha-token') || '';
    const ticket = tickets.get(captcha);
    // Login may obtain an anonymous ticket before OAuth has a user id. Only
    // a successful root request with that exact token/device binds it to sub.
    const matched = ticket && (!ticket.user || ticket.user === sub) && ticket.device === device ? ticket : null;
    if (matched && !matched.user) matched.user = sub;
    const version = text(window.PAN_VERSION) || matched?.client_version || '';
    if (!version || !Number.isFinite(payload.exp) || payload.exp <= now) { phase = 'incompatible'; return; }
    // A cached token may precede this document. Its successful root response
    // proves current usability; cap local reuse to two minutes in that case.
    const security = matched ? {...matched} : {captcha_token:captcha, expires_at:now + 120};
    delete security.user; delete security.device;
    security.action = 'GET:/drive/v1/files';
    candidate = {schema:1, user_id:sub, access_token:bearer,
      refresh_token:oauth?.sub === sub && oauth.access === bearer ? oauth.refresh : '',
      expires_at:payload.exp, client_id:clientId, device_id:device, client_version:version,
      package_name:'pan.xunlei.com', user_agent:navigator.userAgent, web_security:security};
    phase = 'ready';
  }
  // Observe the requests the official page already makes. Do not call its
  // private SDK, read its storage, renew captchas, or consume response bodies.
  const nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') window.fetch = function(input, init) {
    const request = begin(typeof input === 'string' || input instanceof URL ? String(input) : input.url,
      init?.method || input?.method, init?.headers || input?.headers, init?.body);
    const bodyReady = request && !request.body && !init?.body
      && typeof Request !== 'undefined' && input instanceof Request
      ? input.clone().text().then(value => { request.body = json(value); }).catch(() => {})
      : Promise.resolve();
    const result = nativeFetch.apply(this, arguments);
    if (request) result.then(response => response.clone().json().then(async value => {
      await bodyReady; finish(request, response.status, value);
    }).catch(() => {}), () => {});
    return result;
  };
  const contexts = new WeakMap();
  const proto = XMLHttpRequest.prototype, open = proto.open, setHeader = proto.setRequestHeader, send = proto.send;
  proto.open = function(method, url) { contexts.set(this,{method,url,headers:new Headers()}); return open.apply(this,arguments); };
  proto.setRequestHeader = function(name,value) { contexts.get(this)?.headers.append(name,value); return setHeader.apply(this,arguments); };
  proto.send = function(body) {
    const context = contexts.get(this);
    const request = context && begin(context.url,context.method,context.headers,body);
    if (request) this.addEventListener('load', () => {
      try { finish(request,this.status,this.responseType === 'json' ? this.response : json(this.responseText)); } catch {}
    }, {once:true});
    return send.apply(this,arguments);
  };
  window.__versadownXunleiAuth = Object.freeze({
    snapshot() {
      if (candidate && candidate.user_id === identity && candidate.expires_at > Date.now()/1000) {
        // clone().json() may finish after the official page has already used
        // that response. Bind late metadata to the root's actual ticket too.
        const ticket = tickets.get(candidate.web_security.captcha_token);
        const matched = ticket && (!ticket.user || ticket.user === candidate.user_id)
          && ticket.device === candidate.device_id && ticket.client_version === candidate.client_version
          ? ticket : null;
        if (matched && !matched.user) matched.user = candidate.user_id;
        const security = matched ? {...matched, action:'GET:/drive/v1/files'} : {...candidate.web_security};
        delete security.user; delete security.device;
        const salts = window.__versadownXunleiSigningSalts?.() || [];
        return JSON.parse(JSON.stringify({...candidate, web_security:security, signing_salts:salts,
          signing_diagnostic:window.__versadownXunleiSigningStatus?.() || {stage:'missing'}}));
      }
      if (phase === 'incompatible' || (signedInAt && Date.now()-signedInAt > 45000)) return {authorization_error:'plugin_update_required'};
      return {pending:true};
    },
    status() { return {phase, captured:Boolean(candidate)}; },
  });
})();
