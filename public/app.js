/* LoyalFlow client: progressive enhancement over server-rendered pages. No framework, no build step. */
(function () {
  'use strict';
  var cfgEl = document.getElementById('lf-config');
  var CFG = cfgEl ? JSON.parse(cfgEl.textContent || '{}') : {};
  var CSRF = CFG.csrf || '';
  var FLASH_KEY = 'lf.flash';
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  /* ---------- toasts, confetti, flash ---------- */
  function toast(o) {
    var root = document.getElementById('toast-root'); if (!root) return;
    var kind = o.kind || 'info';
    var colour = kind === 'success' ? '#1E8E5A' : kind === 'warn' ? '#A45D00' : kind === 'critical' ? '#C8323B' : '#2F55D4';
    var sym = kind === 'success' ? '✓' : kind === 'warn' ? '!' : kind === 'critical' ? '✕' : 'i';
    var el = document.createElement('div');
    el.className = 'toast'; el.setAttribute('role', 'status');
    el.innerHTML = '<span class="ico" style="background:' + colour + '">' + sym + '</span><span style="min-width:0"><b></b><span></span></span>';
    el.querySelector('b').textContent = o.title || '';
    el.querySelector('span span').textContent = o.body || '';
    root.appendChild(el);
    setTimeout(function () { el.style.transition = 'opacity .4s'; el.style.opacity = '0'; setTimeout(function () { el.remove(); }, 450); }, o.ms || 4200);
  }
  function confetti() {
    var wrap = document.createElement('div'); wrap.className = 'confetti';
    var colours = ['#2F55D4', '#1E8E5A', '#FF6B4A', '#6B4EE6', '#F4B400', '#9DB4FF'];
    for (var i = 0; i < 90; i++) {
      var p = document.createElement('i');
      p.style.left = Math.random() * 100 + 'vw';
      p.style.background = colours[i % colours.length];
      p.style.animationDelay = (Math.random() * 0.6) + 's';
      p.style.animationDuration = (1.3 + Math.random() * 1.2) + 's';
      p.style.transform = 'rotate(' + Math.random() * 360 + 'deg)';
      wrap.appendChild(p);
    }
    document.body.appendChild(wrap);
    setTimeout(function () { wrap.remove(); }, 3200);
  }
  function setFlash(data) { try { sessionStorage.setItem(FLASH_KEY, JSON.stringify(data)); } catch (e) { /* private mode */ } }
  function playFlash() {
    var raw; try { raw = sessionStorage.getItem(FLASH_KEY); sessionStorage.removeItem(FLASH_KEY); } catch (e) { return; }
    if (!raw) return;
    try { var f = JSON.parse(raw); if (f.toast) toast(f.toast); if (f.confetti) confetti(); } catch (e) { /* ignore */ }
  }

  /* ---------- network ---------- */
  function post(url, body) {
    return fetch(url, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-Requested-With': 'LoyalFlow', 'X-CSRF': CSRF },
      body: JSON.stringify(body || {})
    }).then(function (r) { return r.json().catch(function () { return { ok: false, error: 'Unexpected response (' + r.status + ')' }; }).then(function (j) { if (!r.ok && !j.error) j.error = 'Request failed (' + r.status + ')'; return j; }); })
      .catch(function (e) { return { ok: false, error: 'Network problem: ' + (e && e.message || e) }; });
  }
  // A link the administrator passes on personally: shown in a dialog with Copy and WhatsApp, never in a toast that disappears.
  function showLink(l) {
    var d = document.createElement('dialog'); d.className = 'board-dlg link-dlg';
    var h = document.createElement('h2'); h.textContent = 'Sign-in link for ' + l.name; d.appendChild(h);
    var p = document.createElement('p'); p.className = 'small muted'; p.textContent = l.note + ' The link works once, for ' + l.valid + '.'; d.appendChild(p);
    var inp = document.createElement('input'); inp.readOnly = true; inp.value = l.url; inp.className = 'input'; inp.setAttribute('aria-label', 'Sign-in link'); inp.addEventListener('focus', function () { inp.select(); }); d.appendChild(inp);
    var row = document.createElement('div'); row.className = 'row right'; row.style.gap = '8px'; row.style.marginTop = '14px';
    var copy = document.createElement('button'); copy.type = 'button'; copy.className = 'btn btn-primary'; copy.textContent = 'Copy link';
    copy.addEventListener('click', function () {
      var ok = function () { copy.textContent = 'Copied'; }; inp.select();
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(l.url).then(ok, function () { try { document.execCommand('copy'); ok(); } catch (x) { /* the link is selected; Ctrl+C works */ } });
      else { try { document.execCommand('copy'); ok(); } catch (x) { /* selected for manual copy */ } }
    });
    var wa = document.createElement('a'); wa.className = 'btn'; wa.target = '_blank'; wa.rel = 'noopener'; wa.textContent = 'WhatsApp';
    var digits = String(l.mobile || '').replace(/\D/g, ''); if (digits.length === 10) digits = '91' + digits;
    wa.href = 'https://wa.me/' + (digits.length >= 11 ? digits : '') + '?text=' + encodeURIComponent('Hello ' + l.name + ', this is your LoyalFlow sign-in link. Open it and choose a password (works for ' + l.valid + '): ' + l.url);
    var close = document.createElement('button'); close.type = 'button'; close.className = 'btn btn-ghost'; close.textContent = 'Close'; close.addEventListener('click', function () { d.close(); });
    row.appendChild(close); row.appendChild(wa); row.appendChild(copy); d.appendChild(row);
    d.addEventListener('close', function () { d.remove(); }); document.body.appendChild(d); d.showModal(); inp.focus();
  }
  function handle(res, origin) {
    if (!res) return;
    if (res.error && !res.ok) { toast({ kind: 'critical', title: 'That did not work', body: res.error }); return; }
    if (res.html && res.target) { var t = $(res.target); if (t) { t.innerHTML = res.html; animateRings(t); initMotion(t); } }
    if (res.close) closeDrawer();
    if (res.redirect) { setFlash({ toast: res.toast, confetti: res.confetti }); window.location.href = res.redirect; return; }
    if (res.reload) { setFlash({ toast: res.toast, confetti: res.confetti }); window.location.reload(); return; }
    if (res.open) { var w = null; try { w = window.open(res.open, '_blank', 'noopener'); } catch (e) { /* blocked */ } if (!w && res.reload) { setFlash({ toast: res.toast }); window.location.href = res.open; return; } }
    if (res.link) showLink(res.link);
    if (res.toast) toast(res.toast);
    if (res.confetti) confetti();
    if (res.drawer) openDrawerHtml(res.drawer);
    if (origin && res.ok && origin.hasAttribute('data-burst')) {
      var br = origin.getBoundingClientRect();
      burst(br.left + br.width / 2, br.top + br.height / 2, origin.getAttribute('data-burst') || 'var(--good)');
    }
    if (origin && origin.getAttribute('data-remove-on-success') && res.ok) {
      var row = origin.closest(origin.getAttribute('data-remove-on-success'));
      if (row) { row.classList.add('lf-leaving'); setTimeout(function () { row.remove(); }, 360); }
    }
  }

  /* ---------- drawer & modal ---------- */
  var drawerRoot = document.getElementById('drawer-root'), drawerEl = document.getElementById('drawer');
  var modalRoot = document.getElementById('modal-root'), modalEl = document.getElementById('modal');
  function openDrawerHtml(h) { if (!drawerEl) return; drawerEl.innerHTML = h; drawerRoot.classList.add('open'); drawerRoot.setAttribute('aria-hidden', 'false'); document.body.style.overflow = 'hidden'; animateRings(drawerEl); var f = $('[autofocus]', drawerEl); if (f) f.focus(); }
  /* A panel closed while its content is still loading must stay closed: on a slow
     connection the late response used to pop the panel back open under the user. */
  var drawerSeq = 0, modalSeq = 0;
  function openDrawer(url) {
    if (!drawerEl) { window.location.href = url.replace(/[?&]partial=1/, ''); return; }
    var u = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'partial=1';
    var mine = ++drawerSeq;
    drawerEl.innerHTML = '<div class="drawer-body"><div class="empty">Loading…</div></div>';
    drawerRoot.classList.add('open'); drawerRoot.setAttribute('aria-hidden', 'false'); document.body.style.overflow = 'hidden';
    fetch(u, { credentials: 'same-origin', headers: { 'X-Requested-With': 'LoyalFlow-partial' } }).then(function (r) { return r.text(); })
      .then(function (h) { if (mine === drawerSeq) openDrawerHtml(h); })
      .catch(function () { if (mine === drawerSeq) drawerEl.innerHTML = '<div class="drawer-body"><div class="notice notice-crit">Could not load. Check your connection.</div></div>'; });
  }
  function closeDrawer() { if (!drawerRoot) return; drawerSeq++; drawerRoot.classList.remove('open'); drawerRoot.setAttribute('aria-hidden', 'true'); document.body.style.overflow = ''; }
  function openModal(url) {
    if (!modalEl) { window.location.href = url; return; }
    var u = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'partial=1';
    var mine = ++modalSeq;
    modalEl.innerHTML = '<div class="empty">Loading…</div>'; modalRoot.classList.add('open'); modalRoot.setAttribute('aria-hidden', 'false');
    fetch(u, { credentials: 'same-origin', headers: { 'X-Requested-With': 'LoyalFlow-partial' } }).then(function (r) { return r.text(); })
      .then(function (h) { if (mine !== modalSeq) return; modalEl.innerHTML = h; var f = $('input:not([type=hidden]),select,textarea', modalEl); if (f) f.focus(); startPunch(modalEl); });
  }
  /* ---------- punching in or out: a photo from the camera and the position ---------- */
  var camStream = null;
  function stopCamera() { if (camStream) { try { camStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* already stopped */ } camStream = null; } }
  function startPunch(root) {
    var form = $('[data-punch-form]', root); if (!form) return;
    var status = $('[data-gps-status]', form), box = $('[data-camera]', form), fallback = $('[data-camera-fallback]', form), note = $('[data-camera-note]', form);
    if (status && form.getAttribute('data-gps') === 'required') getPosition(12000).then(function (pos) { if (!status.isConnected) return; status.textContent = pos ? 'Location found, accurate to about ' + Math.round(pos.accuracy || 0) + ' metres.' : 'Location not found. Allow location for LoyalFlow in your browser or phone settings, then press the button.'; status.className = 'small ' + (pos ? 'c-good' : 'c-crit'); });
    var useFile = function (why) { if (box) box.hidden = true; if (fallback) fallback.hidden = false; if (why && fallback) { var h = $('.hint,.small', fallback); if (h) h.textContent = why; } };
    if (box) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) useFile('This browser cannot open the camera here, so take the photo with this button.');
      else navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }).then(function (s) {
        if (!box.isConnected) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        stopCamera(); camStream = s; var v = $('video', box); v.srcObject = s; if (note) note.textContent = 'Look at the camera, then press the button.';
      }).catch(function () { useFile('The camera is blocked or missing. Allow the camera for LoyalFlow, or take the photo with this button.'); });
    }
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest ? ev.target.closest('[data-punch]') : null; if (!b) return; var form = b.closest('form'); if (!form) return; ev.preventDefault();
    var v = $('[data-camera] video', form), hidden = $('input[name=photo]', form);
    if (camStream && v && v.videoWidth && hidden) {
      var k = Math.min(1, 480 / Math.max(v.videoWidth, v.videoHeight)); var c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); hidden.value = c.toDataURL('image/jpeg', 0.72);
    }
    if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  });
  /* "Use where I am now" on the office locations page */
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest ? ev.target.closest('[data-fill-gps]') : null; if (!b) return; var form = b.closest('form'); if (!form) return; ev.preventDefault(); b.disabled = true; var label = b.textContent; b.textContent = 'Finding…';
    getPosition(15000).then(function (pos) { b.disabled = false; b.textContent = label; if (!pos) { toast({ title: 'Location not found', body: 'Allow location for LoyalFlow and try again.', kind: 'warn' }); return; }
      $('input[name=lat]', form).value = pos.lat.toFixed(6); $('input[name=lng]', form).value = pos.lng.toFixed(6); toast({ title: 'Position filled in', body: 'Accurate to about ' + Math.round(pos.accuracy || 0) + ' metres. Press Save.', kind: 'success' }); });
  });
  function closeModal() { if (!modalRoot) return; stopCamera(); modalSeq++; modalRoot.classList.remove('open'); modalRoot.setAttribute('aria-hidden', 'true'); }

  /* ---------- parts of a page that arrive a moment later (the written answer in the knowledge base) ---------- */
  // ----- A call that is ringing or in progress: a small card in the corner, asked for every few seconds while the page is in front -----
  if (document.body.hasAttribute('data-calls')) {
    var callBox = document.createElement('div'); callBox.id = 'call-pop-root'; document.body.appendChild(callBox); var callLast = '';
    var callHidden = function () { try { return sessionStorage.getItem('lf-call-hide') || ''; } catch (e) { return ''; } };
    var callAsk = function () {
      if (document.hidden) return;
      fetch('/calls/live', { credentials: 'same-origin', headers: { 'X-Requested-With': 'fetch' } }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
        var m = /data-call="(\d+)"/.exec(t || ''); if (m && callHidden() === m[1]) t = '';
        if (t !== callLast) { callLast = t; callBox.innerHTML = t || ''; }
      }).catch(function () {});
    };
    callBox.addEventListener('click', function (ev) { var x = ev.target.closest ? ev.target.closest('[data-call-hide]') : null; if (!x) return; try { sessionStorage.setItem('lf-call-hide', x.getAttribute('data-call-hide')); } catch (e) {} callLast = ''; callBox.innerHTML = ''; });
    callAsk(); setInterval(callAsk, 5000);
  }
  // ----- A short tone for new alerts. Made in the browser (no sound file). On by default; each person can switch it off on their own device. -----
  var soundOn = function () { try { return localStorage.getItem('lf-sound') !== 'off'; } catch (e) { return true; } };
  var audioCtx = null;
  var audio = function () { try { if (!audioCtx) { var AC = window.AudioContext || window.webkitAudioContext; if (AC) audioCtx = new AC(); } if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) { /* no sound on this device */ } return audioCtx; };
  ['click', 'keydown', 'touchstart'].forEach(function (t) { document.addEventListener(t, function () { audio(); }, { once: true, passive: true }); });
  function chime(kind, force) {
    if (!force && !soundOn()) return; var ac = audio(); if (!ac || ac.state !== 'running') return;
    var notes = kind === 'critical' ? [[988, 0], [988, 0.2], [740, 0.4]] : kind === 'success' ? [[659, 0], [880, 0.14]] : [[880, 0], [1175, 0.16]];
    notes.forEach(function (n) {
      var o = ac.createOscillator(), g = ac.createGain(), t0 = ac.currentTime + n[1];
      o.type = 'sine'; o.frequency.value = n[0]; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.18, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.32);
      o.connect(g); g.connect(ac.destination); o.start(t0); o.stop(t0 + 0.35);
    });
  }
  function soundLabels() { $$('[data-sound-toggle]').forEach(function (b) { b.textContent = soundOn() ? 'Sound is on. Turn off' : 'Sound is off. Turn on'; }); }
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('[data-sound-toggle],[data-sound-test]') : null; if (!t) return;
    if (t.hasAttribute('data-sound-toggle')) { try { localStorage.setItem('lf-sound', soundOn() ? 'off' : 'on'); } catch (e) { /* private window */ } soundLabels(); if (soundOn()) chime('info'); }
    else chime('info', true);
  });
  soundLabels();
  // ----- New things without a refresh: every few seconds the page asks for new notifications, shows them, and updates the bell. Lists reload themselves when the person is idle. -----
  if (document.body.hasAttribute('data-path') && !/^\/(login|logout)/.test(location.pathname)) {
    var pulseAfter = null, pulseBusy = false;
    var pulseBadges = function (n) {
      $$('a[href="/notifications"]').forEach(function (a) {
        var b = a.querySelector('.badge');
        if (!n) { if (b) b.remove(); return; }
        if (!b && a.classList.contains('shellbar-icon')) { b = document.createElement('span'); b.className = 'badge'; a.appendChild(b); }
        if (b) b.textContent = String(n);
      });
    };
    var pulseIdle = function () { return !$('#drawer-root.open') && !$('#modal-root.open') && !/input|textarea|select/i.test((document.activeElement || {}).tagName || ''); };
    var pulse = function () {
      if (document.hidden || pulseBusy) return; pulseBusy = true;
      fetch('/api/pulse' + (pulseAfter === null ? '' : '?after=' + pulseAfter), { credentials: 'same-origin', headers: { 'X-Requested-With': 'fetch' } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          pulseBusy = false; if (!d || !d.ok) return;
          var first = pulseAfter === null; pulseAfter = d.max; pulseBadges(d.unread);
          if (first || !d.items.length) return;
          chime(d.items.some(function (n) { return n.kind === 'critical'; }) ? 'critical' : 'info');
          d.items.forEach(function (n) { toast({ title: n.title, body: n.body, kind: n.kind === 'critical' ? 'critical' : n.kind === 'warn' ? 'warn' : n.kind === 'success' ? 'success' : 'info', ms: 8000 }); });
          var listy = /^\/(?:$|my-day|desk|tasks|waiting|approvals)/.test(location.pathname) && d.items.some(function (n) { return /^\/(desk|tickets|tasks|approvals|waiting)/.test(n.link || ''); });
          if (listy) setTimeout(function () { if (pulseIdle() && !document.hidden) window.location.reload(); }, 3000);
        }).catch(function () { pulseBusy = false; });
    };
    pulse(); setInterval(pulse, 8000); document.addEventListener('visibilitychange', function () { if (!document.hidden) pulse(); });
  }
  // ----- The look: glass (the standard), dark or classic. Each person's choice is kept on their own device. -----
  var setLook = function (k) { try { localStorage.setItem('lf-look', k); } catch (e) {} var d = document.documentElement; d.classList.toggle('look-glass', k !== 'classic'); $$('[data-look]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-look') === k ? 'true' : 'false'); }); };
  var getLook = function () { try { return localStorage.getItem('lf-look') === 'classic' ? 'classic' : 'glass'; } catch (e) { return 'glass'; } };
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('[data-look],[data-look-toggle]') : null;
    if (t) { setLook(t.hasAttribute('data-look') ? t.getAttribute('data-look') : (getLook() === 'classic' ? 'glass' : 'classic')); return; }
    // The quick "New" menu closes after a choice, or when you press anywhere else.
    $$('details.quick-add[open]').forEach(function (d) { var inside = d.contains(ev.target); if (!inside || (ev.target.closest && ev.target.closest('.quick-add-menu a, .quick-add-menu button'))) d.removeAttribute('open'); });
  });
  $$('[data-look]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-look') === getLook() ? 'true' : 'false'); });
  // ----- Headline numbers count up once when the page opens (not when the person prefers no motion) -----
  if (document.documentElement.classList.contains('look-glass') && window.matchMedia && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    $$('.kpi-value').forEach(function (el) {
      var txt = (el.textContent || '').trim(); if (!/^\d{1,6}$/.test(txt) || el.children.length) return; var to = Number(txt); if (to < 2) return; var t0 = null;
      var step = function (ts) { if (t0 === null) t0 = ts; var f = Math.min(1, (ts - t0) / 600); el.textContent = String(Math.round(to * (1 - Math.pow(1 - f, 3)))); if (f < 1) requestAnimationFrame(step); else el.textContent = txt; };
      requestAnimationFrame(step);
    });
  }
  $$('[data-load]').forEach(function (el) { fetch(el.getAttribute('data-load'), { credentials: 'same-origin', headers: { 'X-Requested-With': 'fetch' } }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) { if (t.trim()) el.innerHTML = t; else el.remove(); }).catch(function () { el.remove(); }); });

  /* ---------- forms ---------- */
  function fileToBase64(file) { return new Promise(function (resolve, reject) { var r = new FileReader(); r.onload = function () { resolve(String(r.result).split(',')[1] || ''); }; r.onerror = reject; r.readAsDataURL(file); }); }
  function serialize(form) {
    var out = {}, waits = [];
    $$('input,select,textarea', form).forEach(function (el) {
      if (!el.name || el.disabled) return;
      if (el.type === 'checkbox') {
        if (el.name.slice(-2) === '[]') { (out[el.name.slice(0, -2)] = out[el.name.slice(0, -2)] || []); if (el.checked) out[el.name.slice(0, -2)].push(el.value); }
        // Several checkboxes sharing one name (a panel, a list of applicants) are a list of the ticked values.
        else if (form.querySelectorAll('input[type=checkbox][name="' + el.name + '"]').length > 1) { out[el.name] = out[el.name] || []; if (el.checked) out[el.name].push(el.value); }
        else out[el.name] = el.checked;
        return;
      }
      if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; return; }
      if (el.type === 'file') { if (el.files && el.files[0]) { var f = el.files[0]; var max = Number(el.getAttribute('data-shrink')) || 0; waits.push((max && /^image\//.test(f.type) ? shrinkImage(f, max) : fileToBase64(f)).then(function (b) { out[el.name] = b; out[el.name + 'Name'] = f.name; })); } return; }
      // A name ending in [] is one line of a list (the items on a purchase): every line is kept, in order, empty ones too, so the columns stay in step.
      if (el.name.slice(-2) === '[]') { var k = el.name.slice(0, -2); (out[k] = out[k] || []).push(el.value); return; }
      if (el.type === 'number') { out[el.name] = el.value === '' ? null : Number(el.value); return; }
      out[el.name] = el.value;
    });
    return Promise.all(waits).then(function () { return out; });
  }
  // A phone photo is several MB; a visiting card is perfectly readable at 1400 px and about 200 KB.
  function shrinkImage(file, max) {
    return new Promise(function (resolve) {
      var img = new Image(); var src = URL.createObjectURL(file);
      img.onload = function () { try { var k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)); var c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(src); resolve(c.toDataURL('image/jpeg', 0.8).split(',')[1] || ''); } catch (e) { URL.revokeObjectURL(src); fileToBase64(file).then(resolve); } };
      img.onerror = function () { URL.revokeObjectURL(src); fileToBase64(file).then(resolve); };
      img.src = src;
    });
  }
  function getPosition(timeoutMs) {
    return new Promise(function (resolve) {
      if (!navigator.geolocation) { resolve(null); return; }
      var done = false; var t = setTimeout(function () { if (!done) { done = true; resolve(null); } }, timeoutMs || 6000);
      navigator.geolocation.getCurrentPosition(function (p) { if (done) return; done = true; clearTimeout(t); resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }); }, function () { if (done) return; done = true; clearTimeout(t); resolve(null); }, { enableHighAccuracy: true, timeout: timeoutMs || 6000, maximumAge: 30000 });
    });
  }
  function submitAjax(form) {
    var btn = $('[type=submit]', form); if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'Saving…'; }
    var needsGps = form.hasAttribute('data-gps');
    return serialize(form).then(function (body) {
      if (!needsGps) return body;
      return getPosition().then(function (pos) { if (pos) { body.lat = pos.lat; body.lng = pos.lng; body.accuracy = pos.accuracy; } else if (form.getAttribute('data-gps') === 'required') { throw new Error(form.hasAttribute('data-punch-form') ? 'Your location is needed to punch. Allow location for LoyalFlow, then try again, or punch on the office machine.' : 'Location is required for a visit. Please allow location access and try again.'); } return body; });
    }).then(function (body) { return post(form.getAttribute('action') || form.getAttribute('data-post'), body); })
      .then(function (res) { handle(res, form); if (res && res.ok && form.hasAttribute('data-reset')) form.reset(); })
      .catch(function (e) { toast({ kind: 'critical', title: 'Could not submit', body: e.message || String(e) }); })
      .then(function () { if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label; } });
  }

  /* ---------- rings & misc animation ---------- */
  function animateRings(root) {
    $$('.ring-fg', root).forEach(function (c) {
      var target = c.getAttribute('data-target-offset'); if (target === null) return;
      requestAnimationFrame(function () { setTimeout(function () { c.style.strokeDashoffset = target; }, 60); });
    });
    $$('.bar > span[data-width]', root).forEach(function (b) { setTimeout(function () { b.style.width = b.getAttribute('data-width'); }, 60); });
  }

  /* ---------- event delegation ---------- */
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('[data-post],[data-drawer],[data-modal],[data-close-drawer],[data-close-modal],.js-close-modal,[data-chips] .chip,[data-toggle],[data-lang],[data-copy]') : null;
    if (!t) return;
    // A form that carries data-post is sent by its submit event (below), with its fields. A click inside it is just a click.
    if (t.tagName === 'FORM') return;
    if (t.classList.contains('js-close-modal')) { ev.preventDefault(); closeModal(); return; }
    if (t.hasAttribute('data-close-drawer')) { ev.preventDefault(); closeDrawer(); return; }
    if (t.hasAttribute('data-close-modal')) { ev.preventDefault(); closeModal(); return; }
    if (t.hasAttribute('data-drawer')) { ev.preventDefault(); openDrawer(t.getAttribute('data-drawer')); return; }
    if (t.hasAttribute('data-modal')) { ev.preventDefault(); openModal(t.getAttribute('data-modal')); return; }
    if (t.hasAttribute('data-toggle')) { ev.preventDefault(); var tg = $(t.getAttribute('data-toggle')); if (tg) tg.hidden = !tg.hidden; return; }
    if (t.hasAttribute('data-copy')) { ev.preventDefault(); navigator.clipboard && navigator.clipboard.writeText(t.getAttribute('data-copy')).then(function () { toast({ kind: 'success', title: 'Copied' }); }); return; }
    if (t.hasAttribute('data-lang')) { ev.preventDefault(); post('/me/lang', { lang: t.getAttribute('data-lang') }).then(function () { window.location.reload(); }); return; }
    if (t.classList.contains('chip')) {
      var group = t.closest('[data-chips]'); var hidden = $('input[type=hidden]', group);
      $$('.chip', group).forEach(function (c) { c.classList.remove('on'); }); t.classList.add('on'); hidden.value = t.getAttribute('data-value');
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (t.hasAttribute('data-post')) {
      ev.preventDefault();
      var msg = t.getAttribute('data-confirm'); if (msg && !window.confirm(msg)) return;
      var body = {}; try { body = JSON.parse(t.getAttribute('data-body') || '{}'); } catch (e) { body = {}; }
      var prompt = t.getAttribute('data-prompt'); if (prompt) { var val = window.prompt(prompt); if (val === null) return; body[t.getAttribute('data-prompt-key') || 'note'] = val; }
      t.disabled = true;
      if (t.tagName === 'BUTTON') t.setAttribute('data-busy', '1');
      var run = function (b) { return post(t.getAttribute('data-post'), b).then(function (res) { t.disabled = false; t.removeAttribute('data-busy'); handle(res, t); }); };
      if (t.hasAttribute('data-gps')) getPosition().then(function (pos) { if (pos) { body.lat = pos.lat; body.lng = pos.lng; } return run(body); }); else run(body);
    }
  });
  document.addEventListener('submit', function (ev) {
    var form = ev.target; if (!form.hasAttribute || !(form.hasAttribute('data-ajax') || form.hasAttribute('data-post'))) return;
    ev.preventDefault(); submitAjax(form);
  });
  document.addEventListener('change', function (ev) {
    var el = ev.target;
    if (el.hasAttribute && el.hasAttribute('data-autosubmit')) { var f = el.closest('form'); if (f) { if (f.hasAttribute('data-ajax')) submitAjax(f); else f.submit(); } }
    if (el.hasAttribute && el.hasAttribute('data-show')) { var target = $(el.getAttribute('data-show')); if (target) target.hidden = !(el.value === el.getAttribute('data-show-when')); }
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') { closeDrawer(); closeModal(); return; }
    if (ev.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName)) { var s = document.getElementById('global-search'); if (s) { ev.preventDefault(); s.focus(); } }
  });
  if (drawerRoot) drawerRoot.addEventListener('click', function (ev) { if (ev.target === drawerRoot) closeDrawer(); });
  if (modalRoot) modalRoot.addEventListener('click', function (ev) { if (ev.target === modalRoot) closeModal(); });

  /* ---------- v1.4 motion layer ---------- */
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Numbers count up to their value. Reads as the figure settling, not a slot machine:
     one easing curve, under a second, and the final frame is always the exact text. */
  function countUp(el) {
    var target = el.getAttribute('data-countup');
    if (target === null) return;
    var end = parseFloat(target);
    if (!isFinite(end) || calm) { return; }
    var prefix = el.getAttribute('data-prefix') || '', suffix = el.getAttribute('data-suffix') || '';
    var dp = Number(el.getAttribute('data-dp') || 0), group = el.getAttribute('data-group') !== 'off';
    var final = el.textContent, t0 = 0, dur = Math.min(1000, 420 + Math.abs(end) % 400);
    var fmt = function (n) {
      var v = dp ? n.toFixed(dp) : String(Math.round(n));
      if (group) { var parts = v.split('.'); parts[0] = Number(parts[0]).toLocaleString('en-IN'); v = parts.join('.'); }
      return prefix + v + suffix;
    };
    var step = function (ts) {
      if (!t0) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      if (p < 1) { el.textContent = fmt(end * e); requestAnimationFrame(step); } else { el.textContent = final; }
    };
    el.textContent = fmt(0);
    requestAnimationFrame(step);
  }

  /* The glow inside a tile follows the pointer. Pure CSS variables, no layout work. */
  function trackPointer(el) {
    el.addEventListener('pointermove', function (ev) {
      var r = el.getBoundingClientRect();
      el.style.setProperty('--mx', ((ev.clientX - r.left) / r.width * 100) + '%');
      el.style.setProperty('--my', ((ev.clientY - r.top) / r.height * 100) + '%');
    });
  }

  /* Eight particles from a point. Used for an approval or a check-in, not for saves. */
  function burst(x, y, colour) {
    if (calm) return;
    for (var i = 0; i < 8; i++) {
      var a = (Math.PI * 2 * i) / 8 + Math.random() * 0.5, dist = 34 + Math.random() * 28;
      var p = document.createElement('span');
      p.className = 'lf-burst';
      p.style.left = x + 'px'; p.style.top = y + 'px';
      p.style.background = colour || 'var(--good)';
      p.style.setProperty('--dx', Math.cos(a) * dist + 'px');
      p.style.setProperty('--dy', Math.sin(a) * dist + 'px');
      p.style.animationDelay = (i * 8) + 'ms';
      document.body.appendChild(p);
      setTimeout(function (n) { return function () { n.remove(); }; }(p), 820);
    }
  }

  /* Things below the fold wait until they are nearly on screen. */
  function revealOnScroll() {
    var items = $$('.reveal');
    if (!items.length) return;
    var showAll = function () { items.forEach(function (el) { el.classList.add('in'); }); };
    if (calm || !('IntersectionObserver' in window)) { showAll(); return; }

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var el = en.target, sibs = Array.prototype.slice.call(el.parentNode.children).indexOf(el);
        setTimeout(function () { el.classList.add('in'); }, Math.min(sibs, 6) * 55);
        io.unobserve(el);
      });
    }, { rootMargin: '140px 0px 140px 0px', threshold: 0.01 });
    items.forEach(function (el) { io.observe(el); });

    /* Three ways a hidden section would otherwise stay hidden: printing, a PDF or
       screenshot that never scrolls, and any browser where the observer misfires.
       Content is never allowed to depend on an animation having run. */
    window.addEventListener('beforeprint', showAll);
    setTimeout(showAll, 2500);
  }

  /* A live clock in the hero, to the minute. */
  function heroClock() {
    var el = $('[data-clock]');
    if (!el) return;
    var tick = function () {
      el.textContent = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
    };
    tick(); setInterval(tick, 15000);
  }

  function initMotion(root) {
    $$('[data-countup]', root).forEach(countUp);
    $$('.tile', root).forEach(trackPointer);
  }

  /* ---------- auto-open drawer from hash, autorefresh, PWA ---------- */
  function boot() {
    playFlash(); animateRings(document);
    initMotion(document); revealOnScroll(); heroClock();
    var open = document.body.getAttribute('data-open-drawer'); if (open) openDrawer(open);
    if (location.hash && /^#open=/.test(location.hash)) openDrawer(decodeURIComponent(location.hash.slice(6)));
    var refresh = document.body.getAttribute('data-autorefresh');
    if (refresh) setInterval(function () { if (!drawerRoot.classList.contains('open') && !modalRoot.classList.contains('open') && !/input|textarea|select/i.test(document.activeElement.tagName) && document.visibilityState === 'visible') window.location.reload(); }, Number(refresh) * 1000);
    $$('[data-countdown]').forEach(function (el) {
      var due = new Date(el.getAttribute('data-countdown')).getTime();
      var tick = function () { var m = Math.round((due - Date.now()) / 60000); el.textContent = (m < 0 ? '-' : '') + (Math.abs(m) < 60 ? Math.abs(m) + ' min' : Math.floor(Math.abs(m) / 60) + ':' + String(Math.abs(m) % 60).padStart(2, '0') + ' h'); };
      tick(); setInterval(tick, 30000);
    });
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('/sw.js').catch(function () { /* optional */ });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.LF = { post: post, toast: toast, confetti: confetti, burst: burst, initMotion: initMotion, openDrawer: openDrawer, closeDrawer: closeDrawer, openModal: openModal, closeModal: closeModal };
})();

/* ---------- Boards: drag a tile to another column, or write a remark on the tile ---------- */
(function () {
  var dlg = null, state = null;
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function open(board, card, to) {
    var cols = [].slice.call(board.querySelectorAll('[data-drop]')); var from = card.getAttribute('data-col');
    state = { url: board.getAttribute('data-board') + encodeURIComponent(card.getAttribute('data-card')) + '/move' };
    if (!dlg) { dlg = document.createElement('dialog'); dlg.className = 'board-dlg'; document.body.appendChild(dlg); dlg.addEventListener('close', function () { state = null; }); }
    dlg.innerHTML = '<form method="dialog" class="form"><h2>' + (to ? 'Move' : 'Remark') + '</h2><p class="small muted" style="margin:0">' + esc(card.getAttribute('data-card-title') || '') + '</p>' +
      '<label class="field"><span>Move to</span><select class="input" name="to"><option value="">Leave where it is</option>' + cols.filter(function (c) { return c.getAttribute('data-drop') !== from; }).map(function (c) { var k = c.getAttribute('data-drop'); return '<option value="' + esc(k) + '"' + (k === to ? ' selected' : '') + '>' + esc(c.getAttribute('data-drop-label')) + '</option>'; }).join('') + '</select></label>' +
      '<label class="field"><span>Remark' + (to ? ' (optional)' : '') + '</span><textarea class="input" name="note" rows="3" maxlength="1000" placeholder="What was done, or what is needed next"></textarea></label>' +
      '<div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" type="button" data-x>Cancel</button><button class="btn btn-primary" type="submit">' + (to ? 'Move' : 'Save') + '</button></div></form>';
    dlg.querySelector('[data-x]').addEventListener('click', function () { dlg.close(); });
    dlg.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault(); if (!state) return; var f = e.target; var body = { to: f.to.value, note: f.note.value }; var btn = f.querySelector('[type=submit]');
      if (!body.to && !body.note.trim()) { f.note.focus(); return; }
      btn.disabled = true;
      window.LF.post(state.url, body).then(function (res) {
        if (res && res.ok) { dlg.close(); window.location.reload(); }
        else { btn.disabled = false; window.LF.toast({ kind: 'critical', title: 'Not moved', body: (res && res.error) || 'Try again.' }); }
      });
    });
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    var n = dlg.querySelector(to ? 'textarea' : 'textarea'); if (n) n.focus();
  }
  var dragging = null;
  document.addEventListener('dragstart', function (e) { var c = e.target.closest && e.target.closest('[data-card]'); if (!c || !c.closest('[data-board]')) return; dragging = c; c.classList.add('is-dragging'); try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.getAttribute('data-card')); } catch (x) {} });
  document.addEventListener('dragend', function () { if (dragging) dragging.classList.remove('is-dragging'); dragging = null; document.querySelectorAll('.drop-on').forEach(function (c) { c.classList.remove('drop-on'); }); });
  document.addEventListener('dragover', function (e) { if (!dragging) return; var col = e.target.closest && e.target.closest('[data-drop]'); document.querySelectorAll('.drop-on').forEach(function (c) { if (c !== col) c.classList.remove('drop-on'); }); if (!col || col.closest('[data-board]') !== dragging.closest('[data-board]')) return; e.preventDefault(); if (col.getAttribute('data-drop') !== dragging.getAttribute('data-col')) col.classList.add('drop-on'); });
  document.addEventListener('drop', function (e) { if (!dragging) return; var col = e.target.closest && e.target.closest('[data-drop]'); var card = dragging; if (!col) return; e.preventDefault(); col.classList.remove('drop-on'); if (col.getAttribute('data-drop') === card.getAttribute('data-col')) return; open(card.closest('[data-board]'), card, col.getAttribute('data-drop')); });
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-card-remark]'); if (!b) return; e.preventDefault(); e.stopPropagation(); var card = b.closest('[data-card]'); if (card) open(card.closest('[data-board]'), card, ''); });
})();


/* ---------- Notifications on this device (web push) ---------- */
(function () {
  var supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && (location.protocol === 'https:' || location.hostname === 'localhost');
  var ios = /iPhone|iPad|iPod/.test(navigator.userAgent); var standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  var cfg = {}; try { cfg = JSON.parse(document.getElementById('lf-config').textContent || '{}'); } catch (e) {}
  if (!cfg.user) return;
  function key(b64) { var pad = '='.repeat((4 - (b64.length % 4)) % 4); var raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/')); var out = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i); return out; }
  function current() { return navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription().then(function (sub) { return { reg: reg, sub: sub }; }); }); }
  function turnOn() {
    return Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error(p === 'denied' ? 'Notifications are blocked for LoyalFlow in this browser. Allow them in the browser\'s site settings, then try again.' : 'Notifications were not allowed.');
      return fetch('/push/key', { credentials: 'same-origin' }).then(function (r) { return r.json(); });
    }).then(function (k) { return current().then(function (c) { return c.sub || c.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(k.key) }); }); })
      .then(function (sub) { return window.LF.post('/push/subscribe', sub.toJSON()); })
      .then(function (res) { if (!res || !res.ok) throw new Error((res && res.error) || 'Could not save this device.'); try { localStorage.setItem('lf-push', 'on'); } catch (e) {} return res; });
  }
  function turnOff() { return current().then(function (c) { if (!c.sub) return; var ep = c.sub.endpoint; return c.sub.unsubscribe().then(function () { return window.LF.post('/push/unsubscribe', { endpoint: ep }); }); }).then(function () { try { localStorage.setItem('lf-push', 'off'); } catch (e) {} }); }
  function fail(e) { window.LF.toast({ kind: 'critical', title: 'Notifications not turned on', body: e && e.message ? e.message : String(e) }); }

  // The card on the Notifications page.
  var card = document.querySelector('[data-push-card]');
  if (card) {
    var state = card.querySelector('[data-push-state]'), help = card.querySelector('[data-push-help]'), on = card.querySelector('[data-push-on]'), off = card.querySelector('[data-push-off]'), test = card.querySelector('[data-push-test]');
    var paint = function () {
      if (!supported) { state.textContent = 'Not available here'; help.textContent = ios && !standalone ? 'On an iPhone or iPad: open LoyalFlow in Safari, tap Share, choose "Add to Home Screen", then open LoyalFlow from the new icon and come back to this page.' : location.protocol !== 'https:' ? 'Notifications work on the hosted LoyalFlow address (https), not on this address.' : 'This browser does not support notifications. Use Chrome, Edge or Safari.'; return; }
      if (Notification.permission === 'denied') { state.textContent = 'Blocked in this browser'; help.textContent = 'Notifications are blocked for LoyalFlow. Open the browser\'s site settings (the lock icon next to the address), allow notifications, and reload this page.'; return; }
      current().then(function (c) { var isOn = !!c.sub && Notification.permission === 'granted'; state.textContent = isOn ? 'On' : 'Off'; on.hidden = isOn; off.hidden = !isOn; test.hidden = !isOn; });
    };
    on.addEventListener('click', function () { on.disabled = true; turnOn().then(function () { window.LF.toast({ kind: 'success', title: 'Notifications are on for this device' }); }).catch(fail).then(function () { on.disabled = false; paint(); }); });
    off.addEventListener('click', function () { turnOff().then(function () { window.LF.toast({ kind: 'info', title: 'Notifications are off for this device' }); }).catch(fail).then(paint); });
    paint();
  }
  // If the browser renewed the subscription, tell the server; and offer once to people who have not decided.
  if (!supported) return;
  if (Notification.permission === 'granted') { current().then(function (c) { var want = ''; try { want = localStorage.getItem('lf-push') || ''; } catch (e) {} if (c.sub && want !== 'off') window.LF.post('/push/subscribe', c.sub.toJSON()); }).catch(function () {}); return; }
  var asked = ''; try { asked = localStorage.getItem('lf-push-asked') || ''; } catch (e) {}
  if (card || Notification.permission !== 'default' || asked) return;
  var bar = document.createElement('div'); bar.className = 'push-bar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Notifications');
  bar.innerHTML = '<span><b>Get LoyalFlow notifications on this device?</b> New tasks, approvals and payments, even when LoyalFlow is closed.</span><span class="row" style="gap:8px;flex-wrap:nowrap"><button class="btn btn-primary btn-sm" type="button" data-y>Turn on</button><button class="btn btn-sm" type="button" data-n>Not now</button></span>';
  var done = function () { try { localStorage.setItem('lf-push-asked', '1'); } catch (e) {} bar.remove(); };
  bar.querySelector('[data-y]').addEventListener('click', function () { turnOn().then(function () { window.LF.toast({ kind: 'success', title: 'Notifications are on for this device', body: 'Change this any time under Notifications.' }); }).catch(fail).then(done); });
  bar.querySelector('[data-n]').addEventListener('click', done);
  setTimeout(function () { document.body.appendChild(bar); }, 1500);
})();


/* ---------- App menu: find a page, pin it, and drag the cards into your own order ---------- */
(function () {
  var box = document.querySelector('[data-launcher]'); if (!box) return;
  var details = box.closest('details'), grid = box.querySelector('[data-lm-grid]'), pinsEl = box.querySelector('[data-lm-pins]'), search = box.querySelector('[data-lm-search]'), none = box.querySelector('[data-lm-none]');
  var initial = [].map.call(grid.querySelectorAll('.lm-card'), function (c) { return c.getAttribute('data-mod'); }).sort();
  function cards() { return [].slice.call(grid.querySelectorAll('.lm-card')); }
  function pins() { return [].map.call(pinsEl.querySelectorAll('.lm-pin'), function (a) { return a.getAttribute('data-pin'); }); }
  var timer = null;
  function save() { clearTimeout(timer); timer = setTimeout(function () { window.LF.post('/me/menu', { order: cards().map(function (c) { return c.getAttribute('data-mod'); }), pins: pins() }); }, 300); }
  function close() { details.removeAttribute('open'); }
  details.addEventListener('toggle', function () { if (details.open) { search.value = ''; filter(); setTimeout(function () { if (window.matchMedia('(pointer:fine)').matches) search.focus(); }, 30); } });
  document.addEventListener('click', function (e) { if (details.open && !details.contains(e.target)) close(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && details.open) { close(); details.querySelector('summary').focus(); } });
  box.querySelector('[data-lm-close]').addEventListener('click', close);

  // Find a page by name.
  function filter() {
    var q = search.value.trim().toLowerCase(), any = false;
    cards().forEach(function (c) { var shown = 0; c.querySelectorAll('.lm-row').forEach(function (r) { var hit = !q || r.getAttribute('data-label').toLowerCase().indexOf(q) >= 0; r.hidden = !hit; if (hit) shown++; }); c.hidden = !shown; if (shown) any = true; });
    none.hidden = any;
  }
  search.addEventListener('input', filter);
  search.addEventListener('keydown', function (e) { if (e.key !== 'Enter') return; var first = grid.querySelector('.lm-card:not([hidden]) .lm-row:not([hidden]) .lm-link'); if (first) { e.preventDefault(); window.location.href = first.getAttribute('href'); } });

  // Pin and unpin.
  function hint() { var h = pinsEl.querySelector('[data-lm-pinhint]'); if (h) h.hidden = pins().length > 0; }
  box.addEventListener('click', function (e) {
    var star = e.target.closest('[data-lm-star]'); if (!star) return; e.preventDefault();
    var row = star.closest('.lm-row'), key = row.getAttribute('data-key'), link = row.querySelector('.lm-link'), on = !star.classList.contains('on');
    if (on && pins().length >= 12) { window.LF.toast({ kind: 'info', title: 'Twelve pages can be pinned', body: 'Unpin one first.' }); return; }
    star.classList.toggle('on', on); star.setAttribute('aria-pressed', on ? 'true' : 'false');
    var cur = pinsEl.querySelector('.lm-pin[data-pin="' + key + '"]');
    if (on && !cur) { var a = document.createElement('a'); a.className = 'lm-pin'; a.href = link.getAttribute('href'); a.setAttribute('data-pin', key); var ico = link.querySelector('.lm-ico').cloneNode(true); ico.className = 'lm-ico sq-' + star.getAttribute('data-tone'); var svg = ico.querySelector('svg'); if (svg) { svg.setAttribute('width', '13'); svg.setAttribute('height', '13'); } a.appendChild(ico); a.appendChild(document.createTextNode(link.querySelector('.lm-label').textContent)); pinsEl.insertBefore(a, pinsEl.querySelector('[data-lm-pinhint]')); }
    if (!on && cur) cur.remove();
    hint(); save();
  });

  // Rearrange: drag a card by its handle, or use the arrows on a touch screen.
  var dragging = null;
  grid.addEventListener('dragstart', function (e) { var g = e.target.closest && e.target.closest('.lm-grip'); if (!g) return; dragging = g.closest('.lm-card'); try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragging.getAttribute('data-mod')); e.dataTransfer.setDragImage(dragging, 30, 20); } catch (x) {} setTimeout(function () { if (dragging) dragging.classList.add('is-dragging'); }, 0); });
  grid.addEventListener('dragover', function (e) {
    if (!dragging) return; e.preventDefault(); var over = e.target.closest && e.target.closest('.lm-card'); if (!over || over === dragging) return;
    var r = over.getBoundingClientRect(); var after = e.clientY > r.top + r.height / 2;
    if (after) { if (over.nextSibling !== dragging) grid.insertBefore(dragging, over.nextSibling); } else if (over.previousSibling !== dragging) grid.insertBefore(dragging, over);
  });
  grid.addEventListener('drop', function (e) { if (dragging) e.preventDefault(); });
  grid.addEventListener('dragend', function () { if (!dragging) return; dragging.classList.remove('is-dragging'); dragging = null; save(); });
  grid.addEventListener('click', function (e) {
    var up = e.target.closest('[data-lm-up]'), down = e.target.closest('[data-lm-down]'); if (!up && !down) return; e.preventDefault(); var card = (up || down).closest('.lm-card');
    if (up && card.previousElementSibling) grid.insertBefore(card, card.previousElementSibling); if (down && card.nextElementSibling) grid.insertBefore(card.nextElementSibling, card);
    save();
  });
  box.querySelector('[data-lm-reset]').addEventListener('click', function () { window.LF.post('/me/menu', { order: [], pins: pins() }).then(function () { window.location.reload(); }); });
})();

/* ---------- Hiring: apply page, interview calendar, message templates ---------- */
(function () {
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(m) { return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  // Apply page: show the chosen file's name.
  document.addEventListener('change', function (e) {
    var drop = e.target.closest && e.target.closest('.apply-drop'); if (!drop) return;
    var f = e.target.files && e.target.files[0]; var label = drop.querySelector('b'); if (!label) return;
    if (f && f.size > 5 * 1024 * 1024) { e.target.value = ''; label.textContent = 'That file is larger than 5 MB. Choose a smaller one.'; drop.classList.remove('has'); return; }
    label.textContent = f ? f.name : 'Choose a file, or drop it here'; drop.classList.toggle('has', !!f);
  });

  // Calendar: drag an interview to move it, drag a waiting candidate to book, click an empty time to book.
  var drag = null, ghost = null;
  function calOf(el) { return el && el.closest ? el.closest('[data-cal]') : null; }
  function slot(col, clientY, step) {
    var cal = calOf(col); var start = Number(cal.getAttribute('data-start') || 480), ppm = Number(cal.getAttribute('data-ppm') || 1);
    var y = clientY - col.getBoundingClientRect().top; var m = start + Math.round(y / ppm / step) * step;
    return Math.max(start, Math.min(start + col.offsetHeight / ppm - 30, m));
  }
  function clearGhost() { if (ghost) { ghost.remove(); ghost = null; } Array.prototype.forEach.call(document.querySelectorAll('.cal-over'), function (x) { x.classList.remove('cal-over'); }); }
  document.addEventListener('dragstart', function (e) {
    var ev = e.target.closest && e.target.closest('[data-ev][draggable]'); var person = e.target.closest && e.target.closest('.cal-person[data-app]');
    if (!ev && !person) return;
    drag = ev ? { kind: 'ev', id: ev.getAttribute('data-ev'), min: Number(ev.getAttribute('data-min') || 45), time: ev.getAttribute('data-time') || '' } : { kind: 'app', id: person.getAttribute('data-app'), min: 45, time: '' };
    try { e.dataTransfer.setData('text/plain', drag.id); e.dataTransfer.effectAllowed = 'move'; } catch (x) { /* some browsers refuse */ }
    (ev || person).classList.add('dragging');
  });
  document.addEventListener('dragend', function () { drag = null; clearGhost(); Array.prototype.forEach.call(document.querySelectorAll('.dragging'), function (x) { x.classList.remove('dragging'); }); });
  document.addEventListener('dragover', function (e) {
    if (!drag) return; var col = e.target.closest && e.target.closest('.cal-col,.cal-cell'); if (!col) return;
    e.preventDefault(); clearGhost(); col.classList.add('cal-over');
    if (col.classList.contains('cal-col')) {
      var cal = calOf(col); var m = slot(col, e.clientY, 15);
      ghost = document.createElement('div'); ghost.className = 'cal-ghost'; ghost.textContent = hhmm(m);
      ghost.style.top = ((m - Number(cal.getAttribute('data-start'))) * Number(cal.getAttribute('data-ppm'))) + 'px'; ghost.style.height = Math.max(24, drag.min * Number(cal.getAttribute('data-ppm'))) + 'px';
      col.appendChild(ghost);
    }
  });
  document.addEventListener('drop', function (e) {
    if (!drag) return; var col = e.target.closest && e.target.closest('.cal-col,.cal-cell'); if (!col) return;
    e.preventDefault(); var d = drag; var day = col.getAttribute('data-day');
    var time = col.classList.contains('cal-col') ? hhmm(slot(col, e.clientY, 15)) : (d.time || '11:00');
    clearGhost(); drag = null;
    if (d.kind === 'ev') window.LF.openModal('/hire/interview/' + encodeURIComponent(d.id) + '/reschedule?at=' + day + 'T' + time);
    else window.LF.openModal('/hire/calendar/new?at=' + day + 'T' + time + '&app=' + encodeURIComponent(d.id));
  });
  document.addEventListener('click', function (e) {
    var col = e.target.closest && e.target.closest('.cal-col,.cal-cell'); if (!col) return;
    var cal = calOf(col); if (!cal || !cal.getAttribute('data-edit')) return;
    if (e.target.closest('[data-ev],a')) return;
    var time = col.classList.contains('cal-col') ? hhmm(slot(col, e.clientY, 30)) : '11:00';
    window.LF.openModal('/hire/calendar/new?at=' + col.getAttribute('data-day') + 'T' + time);
  });

  // Template editor: click a field to drop it in; the preview fills in a sample candidate as you type.
  var tplForm = document.querySelector('form[data-tpl]');
  if (tplForm) {
    var cfg = {}; try { cfg = JSON.parse(document.getElementById('tpl-samples').textContent); } catch (x) { cfg = { samples: {}, labels: {} }; }
    var subj = document.getElementById('tpl-subject'), body = document.getElementById('tpl-body'), last = body;
    [subj, body].forEach(function (el) { el.addEventListener('focus', function () { last = el; }); el.addEventListener('input', preview); });
    function fillIn(text, bad) {
      return esc(text).replace(/\{\{\s*([\w ]+?)\s*\}\}/g, function (_m, k) { k = k.trim(); if (cfg.samples[k] === undefined) { bad.push(k); return '<mark class="bad">{{' + esc(k) + '}}</mark>'; } return '<mark>' + esc(cfg.samples[k]) + '</mark>'; });
    }
    function preview() {
      var bad = [];
      document.getElementById('tpl-psub').innerHTML = fillIn(subj.value || 'Subject', bad);
      document.getElementById('tpl-pbody').innerHTML = fillIn(body.value || 'Your message will show here.', bad).replace(/\n/g, '<br>');
      document.getElementById('tpl-pwarn').textContent = bad.length ? 'LoyalFlow does not know: ' + bad.map(function (b) { return '{{' + b + '}}'; }).join(', ') + '. Pick fields from the list.' : 'Highlighted words change for each candidate.';
    }
    document.addEventListener('click', function (e) {
      var chip = e.target.closest && e.target.closest('.tpl-chip[data-field]'); if (!chip) return;
      var el = last || body; var tok = '{{' + chip.getAttribute('data-field') + '}}'; var s = el.selectionStart == null ? el.value.length : el.selectionStart, en = el.selectionEnd == null ? s : el.selectionEnd;
      el.value = el.value.slice(0, s) + tok + el.value.slice(en); el.focus(); el.selectionStart = el.selectionEnd = s + tok.length; preview();
      chip.classList.add('used'); setTimeout(function () { chip.classList.remove('used'); }, 500);
    });
    preview();
  }

  // Message to a candidate: changing the template or the interview writes the message again.
  document.addEventListener('change', function (e) {
    var form = e.target.closest && e.target.closest('form[data-msg]'); if (!form) return;
    if (e.target.name !== 'templateKey' && e.target.name !== 'interviewId') return;
    var iv = form.querySelector('[name=interviewId]');
    fetch(form.getAttribute('data-msg') + '?t=' + encodeURIComponent(form.querySelector('[name=templateKey]').value) + '&interview=' + encodeURIComponent(iv ? iv.value : ''), { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); }).then(function (j) {
        if (!j.ok) { window.LF.toast({ kind: 'critical', title: 'That did not work', body: j.error }); return; }
        form.querySelector('[name=subject]').value = j.subject; form.querySelector('[name=body]').value = j.body;
        var box = form.querySelector('[data-msg-missing]');
        box.innerHTML = j.missing.length ? '<div class="notice notice-warn"><div>Some details are not known yet. They are shown in [square brackets]; type them in before sending.</div></div>' : '';
      });
  });
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-msg-mailto]'); if (!a) return; var form = a.closest('form');
    a.href = 'mailto:' + encodeURIComponent(a.getAttribute('data-to')) + '?subject=' + encodeURIComponent(form.querySelector('[name=subject]').value) + '&body=' + encodeURIComponent(form.querySelector('[name=body]').value);
  });
})();

/* ---------- Reporting: the floating department panel and chart tooltips ---------- */
(function () {
  var pop = document.getElementById('rx-pop'); var body = document.getElementById('rx-pop-body'); var opener = null;
  function close() {
    if (!pop || !pop.open) return; pop.classList.add('rx-closing');
    setTimeout(function () { pop.classList.remove('rx-closing'); pop.close(); body.innerHTML = ''; if (opener && opener.focus) opener.focus(); if (location.hash.indexOf('#dept-') === 0) history.replaceState(null, '', location.pathname + location.search); }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 190);
  }
  function open(href, from, ev) {
    if (!pop) { location.href = href; return; }
    opener = from || null;
    // The panel grows out of the place that was clicked.
    var x = ev && ev.clientX ? ev.clientX : window.innerWidth / 2, y = ev && ev.clientY ? ev.clientY : window.innerHeight * 0.4;
    pop.style.setProperty('--rx-ox', Math.round((x / window.innerWidth) * 100) + '%'); pop.style.setProperty('--rx-oy', Math.round((y / window.innerHeight) * 100) + '%');
    body.innerHTML = '<div class="rx rx-loading" aria-busy="true"><div class="rx-sk" style="width:38%;height:34px"></div><div class="rx-sk" style="height:150px"></div><div class="rx-sk" style="width:72%"></div><div class="rx-sk" style="height:220px"></div></div>';
    if (!pop.open) pop.showModal();
    fetch(href + (href.indexOf('?') < 0 ? '?' : '&') + 'panel=1', { credentials: 'same-origin', headers: { Accept: 'text/html' } }).then(function (r) { return r.text().then(function (t) { return { ok: r.ok, t: t }; }); }).then(function (r) {
      if (!r.ok) { body.innerHTML = '<div class="rx"><div class="rx-nodata"><b>This report could not be opened</b><span>You may not have access to it, or it could not be worked out. Nothing has been lost.</span></div><div class="rx-acts"><button class="rx-btn" type="button" data-rx-close>Close</button><a class="rx-btn rx-quiet" href="' + href + '">Open as a page</a></div></div>'; return; }
      body.innerHTML = '<div class="rx">' + r.t + '</div>'; body.scrollTop = 0;
      var code = href.split('/').pop().split('?')[0]; history.replaceState(null, '', '#dept-' + code);
      var x2 = body.querySelector('[data-rx-close]'); if (x2) x2.focus();
    }).catch(function () { location.href = href; });
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-rx-pop]');
    if (a && pop && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); open(a.getAttribute('href'), a, e); return; }
    if (e.target.closest && e.target.closest('[data-rx-close]')) { close(); return; }
    if (pop && e.target === pop) close();   // a click on the dimmed area
  });
  if (pop) {
    pop.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
    var m = /^#dept-([A-Za-z]+)$/.exec(location.hash); if (m) open('/reports/dept/' + m[1].toUpperCase(), null, null);
  }
  // Chart points: a small card on hover and on keyboard focus.
  var tip = null;
  function show(pt) {
    var chart = pt.closest('.rx-chart'); if (!chart) return; var parts = (pt.getAttribute('data-tip') || '').split('|');
    if (!tip) { tip = document.createElement('div'); tip.className = 'rx-tip'; tip.setAttribute('role', 'status'); }
    tip.textContent = ''; var a = document.createElement('span'); a.textContent = parts[0]; var b = document.createElement('b'); b.textContent = parts[1] || ''; tip.appendChild(a); tip.appendChild(b);
    if (parts[2]) { var c = document.createElement('span'); c.textContent = parts[2]; tip.appendChild(c); }
    chart.appendChild(tip); var cr = chart.getBoundingClientRect(), pr = pt.getBoundingClientRect();
    tip.style.left = Math.max(70, Math.min(cr.width - 70, pr.left - cr.left + pr.width / 2)) + 'px'; tip.style.top = (pr.top - cr.top) + 'px';
  }
  function hide() { if (tip && tip.parentNode) tip.parentNode.removeChild(tip); }
  document.addEventListener('mouseover', function (e) { if (e.target.classList && e.target.classList.contains('rx-pt')) show(e.target); });
  document.addEventListener('mouseout', function (e) { if (e.target.classList && e.target.classList.contains('rx-pt')) hide(); });
  document.addEventListener('focusin', function (e) { if (e.target.classList && e.target.classList.contains('rx-pt')) show(e.target); });
  document.addEventListener('focusout', function (e) { if (e.target.classList && e.target.classList.contains('rx-pt')) hide(); });
})();

/* ---------- Profile photo: shrink to a small square in the browser, then send ---------- */
(function () {
  document.addEventListener('change', function (e) {
    var inp = e.target; if (!inp.matches || !inp.matches('input[data-photo-upload]')) return;
    var f = inp.files && inp.files[0]; if (!f) return; var url = inp.getAttribute('data-photo-upload');
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { window.LF.toast({ kind: 'critical', title: 'That is not a photo', body: 'Choose a JPG, PNG or WebP picture.' }); inp.value = ''; return; }
    var img = new Image(); var src = URL.createObjectURL(f);
    img.onload = function () {
      // Crop the middle square and bring it down to 320 px: sharp at every size LoyalFlow shows, and only a few tens of KB.
      var side = Math.min(img.naturalWidth, img.naturalHeight), S = 320; var c = document.createElement('canvas'); c.width = S; c.height = S;
      var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, S, S);
      g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S); URL.revokeObjectURL(src);
      window.LF.post(url, { photo: c.toDataURL('image/jpeg', 0.86) }).then(function (r) { if (!r || r.ok === false) window.LF.toast({ kind: 'critical', title: 'The photo was not saved', body: (r && r.error) || '' }); else location.reload(); });
    };
    img.onerror = function () { URL.revokeObjectURL(src); window.LF.toast({ kind: 'critical', title: 'That picture could not be opened', body: 'Try another photo.' }); };
    img.src = src; inp.value = '';
  });
})();

/* ---------- Wins: celebrate once for each new win, and congratulate ---------- */
(function () {
  function start() {
    var el = document.querySelector('[data-win-key]'); var key = el && el.getAttribute('data-win-key');
    if (key) {
      var seen = ''; try { seen = localStorage.getItem('lf-wins-seen') || ''; } catch (e) { /* private mode */ }
      if (seen !== key) { try { localStorage.setItem('lf-wins-seen', key); } catch (e) { /* private mode */ } setTimeout(function () { window.LF.confetti(); }, 350); }
    }
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-cheer]'); if (!b || b.disabled) return;
    b.disabled = true;
    window.LF.post('/wins/cheer', { key: b.getAttribute('data-cheer') }).then(function (res) {
      if (!res || !res.ok) { b.disabled = false; window.LF.toast({ title: (res && res.error) || 'That did not go through', kind: 'warn' }); return; }
      b.classList.add('is-on', 'pop'); var l = b.querySelector('[data-cheer-label]'); if (l) l.textContent = 'Congratulated';
      var by = b.parentNode.querySelector('[data-cheer-by]'); if (by) by.textContent = res.by;
      var r = b.getBoundingClientRect(); var cols = ['#D4B45A', '#2E6B4A', '#5B4B9E', '#0B5CAB'];
      for (var i = 0; i < 3; i++) window.LF.burst(r.left + r.width / 2, r.top + r.height / 2, cols[i % cols.length]);
    }, function () { b.disabled = false; });
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

/* ---------- Pre-sales: quick follow-up dates ---------- */
document.addEventListener('click', function (ev) {
  var b = ev.target.closest && ev.target.closest('[data-set-date]'); if (!b) return;
  var f = b.closest('form'); var i = f && f.querySelector('input[type=date]'); if (i) i.value = b.getAttribute('data-set-date');
});

/* ---------- Quick visit: one-tap location ---------- */
document.addEventListener('click', function (ev) {
  var b = ev.target.closest && ev.target.closest('[data-set-value]'); if (!b) return;
  var f = b.closest('form'); var i = f && f.querySelector('[name="' + b.getAttribute('data-set-value') + '"]'); if (i) i.value = b.getAttribute('data-value');
});

/* ---------- Places: the phone's position while LoyalFlow is open, the trail map, and Near me ---------- */
(function () {
  var cfg = {}; try { cfg = JSON.parse((document.getElementById('lf-config') || {}).textContent || '{}'); } catch (e) { /* no config on public pages */ }
  function where(ms) { return new Promise(function (resolve) { if (!navigator.geolocation) { resolve(null); return; } var done = false; var t = setTimeout(function () { if (!done) { done = true; resolve(null); } }, ms || 10000);
    navigator.geolocation.getCurrentPosition(function (p) { if (done) return; done = true; clearTimeout(t); resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }); }, function () { if (done) return; done = true; clearTimeout(t); resolve(null); }, { enableHighAccuracy: true, timeout: ms || 10000, maximumAge: 60000 }); }); }

  // Tracked field staff: send the position every five minutes while this page is on screen. The server keeps it only
  // between check-in and check-out, and tells the phone to stop asking when the person is off duty.
  if (cfg.track && navigator.geolocation) {
    var KEY = 'lf-ping', quietUntil = 0;
    var ping = function () {
      if (document.visibilityState !== 'visible' || Date.now() < quietUntil) return;
      var last = 0; try { last = Number(localStorage.getItem(KEY)) || 0; } catch (e) { /* private mode */ }
      if (Date.now() - last < 4.5 * 60000) return;
      try { localStorage.setItem(KEY, String(Date.now())); } catch (e) { /* private mode */ }
      where(15000).then(function (p) { if (!p) return; window.LF.post('/track/ping', p).then(function (r) { if (r && r.ok && !r.on) quietUntil = Date.now() + 20 * 60000; }); });
    };
    setTimeout(ping, 4000); setInterval(ping, 60000); document.addEventListener('visibilitychange', ping);
  }

  // The map needs the internet for its tiles. If it cannot load, the empty box is taken away and the list below still tells everything.
  function whenLeaflet(fn, tries) { if (window.L) { fn(); return; } if ((tries || 0) > 50) { document.querySelectorAll('.geo-map').forEach(function (m) { var s = m.closest('section'); if (s) s.hidden = true; }); return; } setTimeout(function () { whenLeaflet(fn, (tries || 0) + 1); }, 150); }
  function baseMap(el) { var m = window.L.map(el, { scrollWheelZoom: false }); window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(m); return m; }
  var dotIcon = function (colour, size) { return window.L.divIcon({ className: '', iconSize: [size, size], html: '<span style="display:block;width:' + size + 'px;height:' + size + 'px;border-radius:50%;background:' + colour + ';border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35)"></span>' }); };

  // The day's trail: a line through the positions, larger dots for check-in, visits and check-out.
  var trail = document.getElementById('trail-map'), tdata = document.getElementById('trail-data');
  if (trail && tdata) whenLeaflet(function () {
    var pts = []; try { pts = JSON.parse(tdata.textContent || '[]'); } catch (e) { return; } if (!pts.length) return;
    var m = baseMap(trail); var line = pts.map(function (p) { return [p.lat, p.lng]; });
    if (line.length > 1) window.L.polyline(line, { color: '#0B5CAB', weight: 3, opacity: 0.8 }).addTo(m);
    pts.forEach(function (p, i) { var mk = window.L.marker([p.lat, p.lng], { icon: dotIcon(i === 0 ? '#2E6B4A' : i === pts.length - 1 ? '#181818' : p.stop ? '#0B5CAB' : '#8FBBE6', p.stop || i === 0 || i === pts.length - 1 ? 16 : 10) }).addTo(m); var d = document.createElement('div'); var b = document.createElement('b'); b.textContent = p.t + ' · ' + p.s; d.appendChild(b); if (p.n) { d.appendChild(document.createElement('br')); d.appendChild(document.createTextNode(p.n)); } mk.bindPopup(d); });
    if (line.length > 1) m.fitBounds(line, { padding: [30, 30], maxZoom: 16 }); else m.setView(line[0], 15);
  });

  // Near me: read the position, ask the server what is around, show the list and a small map.
  var near = document.querySelector('[data-near]');
  if (near) {
    var out = document.getElementById('near-out'), radius = 5, pos = null;
    var draw = function () {
      var el = document.getElementById('near-map'), dj = document.getElementById('near-data'); if (!el || !dj) return;
      whenLeaflet(function () { var d; try { d = JSON.parse(dj.textContent || '{}'); } catch (e) { return; } var m = baseMap(el); var all = [[d.me.lat, d.me.lng]];
        window.L.marker([d.me.lat, d.me.lng], { icon: dotIcon('#B3261E', 18) }).addTo(m).bindPopup('You are here');
        (d.pins || []).forEach(function (p) { var mk = window.L.marker([p.lat, p.lng], { icon: dotIcon(p.k === 'customer' ? '#2E6B4A' : p.k === 'deal' ? '#5B4B9E' : '#0B5CAB', 14) }).addTo(m); var s = document.createElement('span'); s.textContent = p.n; mk.bindPopup(s); all.push([p.lat, p.lng]); });
        if (all.length > 1) m.fitBounds(all, { padding: [28, 28], maxZoom: 16 }); else m.setView(all[0], 14); });
    };
    var load = function () {
      if (!pos) return; out.style.opacity = '0.5';
      fetch('/near/list?lat=' + pos.lat + '&lng=' + pos.lng + '&r=' + radius, { credentials: 'same-origin', headers: { Accept: 'text/html' } }).then(function (r) { return r.text(); }).then(function (t) { out.innerHTML = t; out.style.opacity = '1'; draw(); }, function () { out.style.opacity = '1'; window.LF.toast({ kind: 'warn', title: 'Could not load', body: 'Check the signal and press Find again.' }); });
    };
    var find = function () {
      where(15000).then(function (p) {
        if (!p) { out.innerHTML = ''; var s = document.createElement('section'); s.className = 'card'; var q = document.createElement('p'); q.className = 'small'; q.textContent = 'Your position could not be read. Allow location for LoyalFlow in the phone’s browser settings, go outdoors or near a window, then press Find again.'; s.appendChild(q); out.appendChild(s); return; }
        pos = p; load(); if (cfg.track) window.LF.post('/track/ping', p);
      });
    };
    near.addEventListener('click', function (ev) {
      var c = ev.target.closest && ev.target.closest('[data-r]'); if (c) { radius = Number(c.getAttribute('data-r')) || 5; near.querySelectorAll('[data-r]').forEach(function (x) { x.classList.toggle('on', x === c); }); load(); return; }
      if (ev.target.closest && ev.target.closest('[data-near-refresh]')) find();
    });
    find();
  }
})();

// Left menu: shrink to icons and back (remembered on this device); keep it and the right panel just below the top bar.
(function () {
  var bar = document.querySelector('.shellbar');
  function fit() { if (bar) document.documentElement.style.setProperty('--shell-h', bar.offsetHeight + 'px'); }
  fit(); window.addEventListener('resize', fit); window.addEventListener('load', fit);
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-side-toggle]'); if (!b) return;
    var min = document.documentElement.classList.toggle('side-min');
    try { localStorage.setItem('lf-side', min ? '1' : '0'); } catch (e) { /* private window */ }
  });
})();

/* Date pairs: in a form with a From and a To date, the To calendar will not offer days before From. */
(function () {
  function pair(el) {
    var f = el && el.form; if (!f) return null;
    var from = f.querySelector('input[type=date][name=from]'), to = f.querySelector('input[type=date][name=to]');
    return from && to ? { from: from, to: to } : null;
  }
  function sync(p) {
    if (!p.from.value) { p.to.removeAttribute('min'); return; }
    p.to.min = p.from.value;
    if (p.to.value && p.to.value < p.from.value) p.to.value = p.from.value;
  }
  ['change', 'focusin', 'pointerdown'].forEach(function (t) {
    document.addEventListener(t, function (e) {
      var el = e.target; if (!el || el.type !== 'date' || (el.name !== 'from' && el.name !== 'to')) return;
      var p = pair(el); if (p) sync(p);
    }, true);
  });
})();
