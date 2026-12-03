(function () {
  'use strict';
  var I18N = window.BarnyardI18n;
  var inviteToken = '';
  var appLoadPromise = null;

  function t(k, vars) { return I18N.t(k, vars); }
  function localizeErr(msg) { return I18N.translateApiError(msg); }
  function $(id) { return document.getElementById(id); }

  function applyTheme() {
    var theme = localStorage.getItem('barnyard-theme');
    if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
    else document.documentElement.removeAttribute('data-theme');
  }

  function bindLangShell() {
    document.querySelectorAll('[data-lang-set]').forEach(function (btn) {
      btn.onclick = function () {
        I18N.setLang(btn.getAttribute('data-lang-set'));
        I18N.applyDocument();
      };
    });
  }

  function showAuthTab(which) {
    var login = which === 'login';
    $('authTabLogin').setAttribute('aria-selected', login ? 'true' : 'false');
    $('authTabSignup').setAttribute('aria-selected', login ? 'false' : 'true');
    $('authTabLogin').tabIndex = login ? 0 : -1;
    $('authTabSignup').tabIndex = login ? -1 : 0;
    $('loginPanel').classList.toggle('hidden', !login);
    $('loginPanel').hidden = !login;
    $('signupPanel').classList.toggle('hidden', login);
    $('signupPanel').hidden = login;
    $('acceptPanel').classList.add('hidden');
    $('acceptPanel').hidden = true;
    $('authTabs').classList.remove('hidden');
    setAuthError('');
  }

  function setAuthError(msg) {
    var el = $('authError');
    if (!el) return;
    el.textContent = msg ? localizeErr(msg) : '';
    el.classList.toggle('hidden', !msg);
  }

  function showAuthShell() {
    if ($('appScreen')) $('appScreen').classList.add('hidden');
    if ($('authScreen')) $('authScreen').classList.remove('hidden');
  }

  async function apiAuth(path, opts) {
    opts = opts || {};
    var headers = { 'X-Barnyard': '1' };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    var res;
    try {
      res = await fetch(path, {
        method: opts.method || 'GET',
        headers: headers,
        credentials: 'same-origin',
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
      });
    } catch (e) {
      var off = new Error('offline');
      off.offline = true;
      throw off;
    }
    var data = {};
    try { data = await res.json(); } catch (e2) { data = {}; }
    if (!res.ok) {
      var err = new Error((data && data.error) || 'Request failed');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.defer = true;
      s.onload = function () { resolve(); };
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function loadAppBundle() {
    if (appLoadPromise) return appLoadPromise;
    appLoadPromise = loadScript('/merge.js').then(function () { return loadScript('/app.js'); });
    return appLoadPromise;
  }

  async function beginSession(user, offline) {
    await loadAppBundle();
    await window.BarnyardApp.start(user, offline);
  }

  function bindAuth(form, path, fields) {
    form.onsubmit = async function (e) {
      e.preventDefault();
      setAuthError('');
      var btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        var body = {};
        fields.forEach(function (f) { body[f.key] = $(f.id).value.trim(); });
        if (path === '/api/auth/accept-invite') {
          body.token = inviteToken || new URLSearchParams(location.search).get('invite') || '';
        }
        if (fields.some(function (f) { return f.key === 'password'; })) {
          var pw = body.password;
          body.password = $(fields.filter(function (f) { return f.key === 'password'; })[0].id).value;
          if (pw && !body.password) body.password = pw;
        }
        var me = await apiAuth(path, { method: 'POST', body: body });
        if (inviteToken) history.replaceState({}, '', '/');
        await beginSession(me.user, false);
      } catch (err) {
        setAuthError(err.offline ? t('err.offline') : err.message);
      } finally {
        btn.disabled = false;
      }
    };
  }

  async function sessionProbe() {
    try {
      return await apiAuth('/api/auth/me');
    } catch (e) {
      if (e.offline) throw e;
      return { user: null };
    }
  }

  async function bootShell() {
    var invite = new URLSearchParams(location.search).get('invite');
    showAuthShell();
    try {
      var me = await sessionProbe();
      if (me.user) {
        await beginSession(me.user, false);
        return;
      }
    } catch (e) {
      if (e.offline) {
        var cached = null;
        try { cached = JSON.parse(localStorage.getItem('barnyard-profile') || 'null'); } catch (err) { /* ignore */ }
        if (cached && cached.id && !invite) {
          await beginSession(cached, true);
          return;
        }
        setAuthError(invite ? t('err.offlineInvite') : t('err.offlineBoot'));
        return;
      }
    }
    if (invite) {
      await loadAppBundle();
      await window.BarnyardApp.prepareInvite(invite);
      return;
    }
  }

  $('authTabLogin').onclick = function () { showAuthTab('login'); };
  $('authTabSignup').onclick = function () { showAuthTab('signup'); };
  $('inviteBack').onclick = function () {
    inviteToken = '';
    history.replaceState({}, '', '/');
    showAuthTab('login');
  };
  $('authTabs').addEventListener('keydown', function (e) {
    if ($('authTabs').classList.contains('hidden')) return;
    var login = $('authTabLogin').getAttribute('aria-selected') === 'true';
    var next = login ? 'signup' : 'login';
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      showAuthTab(next);
      (login ? $('authTabSignup') : $('authTabLogin')).focus();
    } else if (e.key === 'Home') { e.preventDefault(); showAuthTab('login'); $('authTabLogin').focus(); }
    else if (e.key === 'End') { e.preventDefault(); showAuthTab('signup'); $('authTabSignup').focus(); }
  });

  bindAuth($('loginForm'), '/api/auth/login', [{ id: 'liEmail', key: 'email' }, { id: 'liPassword', key: 'password' }]);
  bindAuth($('signupForm'), '/api/auth/signup', [{ id: 'suName', key: 'name' }, { id: 'suEmail', key: 'email' }, { id: 'suPassword', key: 'password' }, { id: 'suOrg', key: 'orgName' }]);
  bindAuth($('acceptForm'), '/api/auth/accept-invite', [{ id: 'acName', key: 'name' }, { id: 'acPassword', key: 'password' }]);

  applyTheme();
  I18N.applyDocument();
  bindLangShell();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () { /* ignore */ });
  }
  bootShell();
})();