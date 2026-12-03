(function () {
  'use strict';

  var cover = document.getElementById('cover');
  var doors = document.getElementById('coverDoors');
  var heroVideo = document.getElementById('heroVideo');
  var prefersReducedMotion = window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function playHero() {
    if (!heroVideo || prefersReducedMotion) return;
    try { heroVideo.currentTime = 0; } catch (e) {}
    var p = heroVideo.play();
    if (p && typeof p.catch === 'function') { p.catch(function () {}); }
  }

  var ENTERED_KEY = 'bk_entered';
  function rememberEntered() { try { sessionStorage.setItem(ENTERED_KEY, '1'); } catch (e) {} }
  function enteredBefore() { try { return sessionStorage.getItem(ENTERED_KEY) === '1'; } catch (e) { return false; } }

  function enter() {
    if (!cover || cover.classList.contains('opening')) return;
    rememberEntered();
    cover.classList.add('opening');
    window.scrollTo(0, 0);
    document.body.classList.remove('cover-open');
    setTimeout(function () { document.body.classList.add('entered'); playHero(); }, 200);
    setTimeout(function () { cover.style.display = 'none'; }, 1600);
  }

  if (doors) {
    doors.addEventListener('click', enter);
    doors.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); enter(); }
    });
  }
  if (cover) {
    setTimeout(function () { cover.addEventListener('click', enter); }, 4000);
  }
  // If the user arrives with a hash (deep link), open straight away.
  if (cover && window.location.hash && window.location.hash !== '#top') {
    enter();
  } else if (cover && enteredBefore() && !/[?&]intro=1/.test(window.location.search)) {
    // Already came through the doors this visit: skip straight to the page.
    cover.style.display = 'none';
    document.body.classList.remove('cover-open');
    document.body.classList.add('entered');
    playHero();
  }
  // Subpages have no cover · render entered immediately so nav and content show.
  if (!cover) {
    document.body.classList.add('entered');
  }

  // Replay the chapel intro. On the home page it re-runs in place; from a
  // subpage (no cover present) it returns home where the intro plays fresh.
  function restartCover() {
    if (!cover) {
      window.location.href = '/preview/home?intro=1';
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    cover.style.display = 'block';
    cover.classList.remove('opening');
    document.body.classList.remove('entered');
    document.body.classList.add('cover-open');
    if (heroVideo) { try { heroVideo.pause(); heroVideo.currentTime = 0; } catch (e) {} }
    var animated = [
      cover.querySelector('.cover-art'),
      cover.querySelector('.cover-mono'),
      cover.querySelector('.cover-verse'),
      cover.querySelector('.cover-cue')
    ];
    animated.forEach(function (el) { if (el) el.style.animation = 'none'; });
    void cover.offsetWidth; // force reflow so the animations restart
    animated.forEach(function (el) { if (el) el.style.animation = ''; });
  }

  // Inject the replay control into the footer on every page.
  var footer = document.querySelector('footer');
  if (footer) {
    var replay = document.createElement('button');
    replay.type = 'button';
    replay.className = 'replay-cover';
    replay.innerHTML = '&#8635; Replay the chapel';
    footer.appendChild(replay);
    replay.addEventListener('click', restartCover);
  }

  // Countdown · native ticker, sized by the site's own styles
  var cdUnits = document.getElementById('countdownUnits');
  if (cdUnits) {
    var cdTarget = new Date('2027-03-20T16:00:00-05:00').getTime();
    var cdDays = document.getElementById('cdDays');
    var cdHours = document.getElementById('cdHours');
    var cdMins = document.getElementById('cdMins');
    var cdSecs = document.getElementById('cdSecs');
    var pad2 = function (n) { return n < 10 ? '0' + n : String(n); };
    var cdTick = function () {
      var diff = Math.max(0, cdTarget - Date.now());
      if (cdDays) cdDays.textContent = String(Math.floor(diff / 86400000));
      if (cdHours) cdHours.textContent = pad2(Math.floor(diff / 3600000) % 24);
      if (cdMins) cdMins.textContent = pad2(Math.floor(diff / 60000) % 60);
      if (cdSecs) cdSecs.textContent = pad2(Math.floor(diff / 1000) % 60);
    };
    cdTick();
    setInterval(cdTick, 1000);
  }

  // nav scroll behavior · switches to dark-on-light over any paper section
  var nav = document.getElementById('nav');
  var lightZones = Array.from(document.querySelectorAll(
    '.light-section, .chapel-exterior:not(.reception-exterior), .countdown, .section-strip, .section-portals, .landing-links'
  ));

  function updateNav() {
    if (!nav) return;
    nav.classList.toggle('scrolled', window.scrollY > 60);
    var probe = 80;
    var overLight = lightZones.some(function (el) {
      var r = el.getBoundingClientRect();
      return r.top < probe && r.bottom > probe;
    });
    nav.classList.toggle('light', overLight);
  }
  window.addEventListener('scroll', updateNav, { passive: true });
  window.addEventListener('resize', updateNav, { passive: true });
  updateNav();

  // Mobile menu · hamburger opens a side drawer with a dimmed backdrop.
  var navToggle = document.getElementById('navToggle');
  var navBackdrop = document.getElementById('navBackdrop');
  if (navToggle && nav) {
    function setMenu(open) {
      nav.classList.toggle('menu-open', open);
      navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      document.body.classList.toggle('nav-open', open);
    }
    navToggle.addEventListener('click', function () {
      setMenu(!nav.classList.contains('menu-open'));
    });
    // Close when a link in the drawer is tapped.
    nav.addEventListener('click', function (e) {
      if (e.target.tagName === 'A' && nav.classList.contains('menu-open')) {
        setMenu(false);
      }
    });
    // Close on backdrop tap and on Escape.
    if (navBackdrop) {
      navBackdrop.addEventListener('click', function () { setMenu(false); });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('menu-open')) { setMenu(false); }
    });
  }

  // RSVP · the form on /rsvp is run by rsvp.js and posts to /api/rsvp

  // (blinds reveal removed · the order of the evening sits beside the
  // Crestview details now, no scroll-driven assembly)

  // Wedding party · expandable bio cards (accessible disclosure pattern).
  // The summary is a native <button>, so Enter/Space and focus come for free;
  // we just toggle aria-expanded, swap the cue label, and animate the panel's
  // height + opacity. Collapsed panels keep the `hidden` attribute (so they are
  // hidden from assistive tech); it is removed just before opening and restored
  // once the closing animation finishes.
  document.querySelectorAll('[data-bio-card]').forEach(function (card) {
    var btn = card.querySelector('.bio-summary');
    var panel = card.querySelector('.bio-detail');
    if (!btn || !panel) return;
    var cueText = btn.querySelector('.bio-cue-text');
    var closedLabel = cueText ? cueText.textContent : '';
    var openLabel = 'Tap to close';

    function setLabel(expanded) {
      if (cueText) cueText.textContent = expanded ? openLabel : closedLabel;
    }

    function openPanel() {
      btn.setAttribute('aria-expanded', 'true');
      setLabel(true);
      panel.hidden = false;
      if (prefersReducedMotion) {
        panel.classList.add('open');
        panel.style.maxHeight = 'none';
        return;
      }
      void panel.offsetHeight; // register the collapsed start state
      panel.classList.add('open');
      panel.style.maxHeight = panel.scrollHeight + 'px';
      panel.addEventListener('transitionend', function done(e) {
        if (e.target !== panel || e.propertyName !== 'max-height') return;
        panel.style.maxHeight = 'none'; // let it grow if content reflows
        panel.removeEventListener('transitionend', done);
      });
    }

    function closePanel() {
      btn.setAttribute('aria-expanded', 'false');
      setLabel(false);
      if (prefersReducedMotion) {
        panel.classList.remove('open');
        panel.style.maxHeight = '';
        panel.hidden = true;
        return;
      }
      panel.style.maxHeight = panel.scrollHeight + 'px';
      void panel.offsetHeight; // lock in the current height before collapsing
      panel.classList.remove('open');
      panel.style.maxHeight = '0px';
      panel.addEventListener('transitionend', function done(e) {
        if (e.target !== panel || e.propertyName !== 'max-height') return;
        panel.hidden = true;
        panel.style.maxHeight = '';
        panel.removeEventListener('transitionend', done);
      });
    }

    btn.addEventListener('click', function () {
      if (btn.getAttribute('aria-expanded') === 'true') {
        closePanel();
      } else {
        openPanel();
      }
    });
  });
})();
