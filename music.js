/* Ambient music for the wedding site.
   ------------------------------------------------------------------
   Browsers refuse to play sound until the visitor has interacted with
   the page, so we never "autoplay" in the literal sense · playback is
   *started* from a gesture the guest already makes: the first tap or
   click on any page.
   To the guest it feels automatic; to the browser it's a blessed gesture.

   The site is multi-page (every nav link reloads), so this module also
   carries the music across pages: it remembers whether the music is on
   and where it left off in sessionStorage, and resumes seamlessly.

   TO ADD YOUR TRACK: drop an mp3 at the path in SRC below
   (default: /audio/theme.mp3). A soft, looping instrumental works best.
   ------------------------------------------------------------------ */
(function () {
  'use strict';

  var SRC = '/audio/theme.mp3'; // ← your music file goes here
  var VOLUME = 0.35;            // gentle by default (0–1)
  var FADE_MS = 1400;           // fade-in when the music first starts
  var ON_KEY = 'bk_music_on';   // '1' = playing, '0' = muted by the guest
  var TIME_KEY = 'bk_music_time'; // last playback position, in seconds

  function read(key) { try { return sessionStorage.getItem(key); } catch (e) { return null; } }
  function write(key, val) { try { sessionStorage.setItem(key, val); } catch (e) {} }

  // "started" once the guest has engaged the music at all (on OR muted).
  function hasStarted() { return read(ON_KEY) !== null; }
  function wantsOn() { return read(ON_KEY) === '1'; }

  /* ----------------------------- audio ---------------------------- */
  var audio = new Audio();
  audio.loop = true;
  audio.preload = 'auto';
  audio.src = SRC;
  audio.volume = VOLUME;

  var savedTime = parseFloat(read(TIME_KEY));
  if (!isNaN(savedTime) && savedTime > 0) {
    audio.addEventListener('loadedmetadata', function () {
      try { if (savedTime < audio.duration) audio.currentTime = savedTime; } catch (e) {}
    });
  }

  // Remember where we are so the next page picks up here, not at zero.
  audio.addEventListener('timeupdate', function () {
    if (!audio.paused) write(TIME_KEY, audio.currentTime);
  });
  window.addEventListener('pagehide', function () {
    if (!audio.paused) write(TIME_KEY, audio.currentTime);
  });

  function fadeIn() {
    if (FADE_MS <= 0) { audio.volume = VOLUME; return; }
    audio.volume = 0;
    var steps = 24, i = 0;
    var timer = setInterval(function () {
      i++;
      audio.volume = Math.min(VOLUME, (i / steps) * VOLUME);
      if (i >= steps) clearInterval(timer);
    }, FADE_MS / 24);
  }

  function play(fade) {
    var p = audio.play();
    if (p && typeof p.then === 'function') {
      p.then(function () { if (fade) fadeIn(); reflect(); })
       .catch(function () { resumeOnGesture(); });
    } else {
      if (fade) fadeIn();
      reflect();
    }
  }

  // If the browser blocks a resume on page load (no gesture yet), wait for
  // the very next tap/scroll/key anywhere and start then. Removes itself.
  var armed = false;
  function resumeOnGesture() {
    if (armed) return;
    armed = true;
    var events = ['pointerdown', 'touchstart', 'keydown', 'scroll'];
    function go() {
      events.forEach(function (ev) { document.removeEventListener(ev, go, true); });
      armed = false;
      if (wantsOn()) play(false);
    }
    events.forEach(function (ev) { document.addEventListener(ev, go, true); });
  }

  /* ---------------------------- toggle ---------------------------- */
  // A spinning record in the bottom left corner, with a big pause / play
  // symbol on its gold label and a "Pause music" tag beside it, so every
  // guest can see at a glance how to stop the music. The record spins
  // while the music plays and stops when it is paused.
  var btn, tag;
  function buildToggle() {
    var style = document.createElement('style');
    style.textContent =
      '.bk-music{position:fixed;z-index:60;left:calc(14px + env(safe-area-inset-left));' +
      'bottom:calc(14px + env(safe-area-inset-bottom));display:flex;align-items:center;gap:0;' +
      'padding:0;margin:0;border:0;background:none;cursor:pointer;-webkit-tap-highlight-color:transparent;' +
      'opacity:0;transform:translateY(8px);pointer-events:none;transition:opacity 360ms ease,transform 360ms ease;}' +
      '.bk-music.show{opacity:1;transform:none;pointer-events:auto;}' +
      '.bk-disc{position:relative;flex:none;width:64px;height:64px;border-radius:50%;' +
      'background:repeating-radial-gradient(circle at 50% 50%,#0a0a0a 0 2px,#1d1d1d 2px 3px);' +
      'box-shadow:0 0 0 2px #b89149,0 8px 22px rgba(0,0,0,0.45);}' +
      '.bk-disc::before{content:"";position:absolute;inset:0;border-radius:50%;' +
      'background:conic-gradient(from 30deg,transparent 0 40deg,rgba(255,255,255,0.16) 60deg,transparent 80deg 220deg,rgba(255,255,255,0.12) 240deg,transparent 260deg);}' +
      '.bk-spin{position:absolute;inset:0;border-radius:50%;animation:bk-spin 2.4s linear infinite;animation-play-state:paused;}' +
      '.bk-spin::after{content:"";position:absolute;left:50%;top:7px;width:3px;height:9px;margin-left:-1.5px;' +
      'border-radius:2px;background:rgba(184,145,73,0.85);}' +
      '.bk-music.playing .bk-spin{animation-play-state:running;}' +
      '.bk-label{position:absolute;inset:17px;border-radius:50%;background:#b89149;color:#0a0a0a;' +
      'display:flex;align-items:center;justify-content:center;box-shadow:inset 0 0 0 1px rgba(0,0,0,0.35);}' +
      '.bk-label svg{width:16px;height:16px;}' +
      '.bk-music .i-play{display:none;}' +
      '.bk-music.paused .i-play{display:block;}' +
      '.bk-music.paused .i-pause{display:none;}' +
      '.bk-tag{margin-left:-10px;padding:9px 16px 9px 20px;border-radius:0 999px 999px 0;' +
      'background:#0a0a0a;color:#f0f0f0;border:1px solid #b89149;border-left:0;' +
      'font:600 13px/1 var(--serif,Georgia,serif);letter-spacing:0.08em;text-transform:uppercase;white-space:nowrap;' +
      'box-shadow:0 6px 16px rgba(0,0,0,0.35);position:relative;z-index:-1;}' +
      '.bk-music:hover .bk-tag,.bk-music:focus-visible .bk-tag{background:#1a1a1a;}' +
      '.bk-music:focus-visible{outline:none;}' +
      '.bk-music:focus-visible .bk-disc{box-shadow:0 0 0 2px #b89149,0 0 0 5px #f0f0f0;}' +
      '@keyframes bk-spin{to{transform:rotate(360deg);}}' +
      '@media (prefers-reduced-motion:reduce){.bk-spin{animation:none;}}';
    document.head.appendChild(style);

    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bk-music paused';
    btn.innerHTML =
      '<span class="bk-disc" aria-hidden="true"><span class="bk-spin"></span>' +
      '<span class="bk-label">' +
      '<svg class="i-pause" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>' +
      '<svg class="i-play" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z"/></svg>' +
      '</span></span><span class="bk-tag"></span>';
    tag = btn.querySelector('.bk-tag');
    btn.addEventListener('click', function () {
      if (audio.paused) { write(ON_KEY, '1'); play(false); }
      else { audio.pause(); write(ON_KEY, '0'); reflect(); }
    });
    audio.addEventListener('play', reflect);
    audio.addEventListener('pause', reflect);
    document.body.appendChild(btn);
    reflect();
  }

  function reflect() {
    if (!btn) return;
    var on = !audio.paused;
    btn.classList.toggle('playing', on);
    btn.classList.toggle('paused', !on);
    tag.textContent = on ? 'Pause music' : 'Play music';
    btn.setAttribute('aria-label', on ? 'Pause music' : 'Play music');
    // Show the control once music is in play. The root path check is kept
    // for safety even though "/" now redirects to /home.
    var isStart = location.pathname === '/' || location.pathname === '/index.html';
    if (hasStarted() || !isStart) btn.classList.add('show');
  }

  // With the save-the-date retired there is no envelope tap to start the
  // music, so a brand-new guest's very first gesture on any page starts it.
  // Once the guest has engaged at all (playing or muted) this stands down.
  function startOnFirstGesture() {
    if (hasStarted()) return;
    var events = ['pointerdown', 'touchstart', 'keydown'];
    function go() {
      events.forEach(function (ev) { document.removeEventListener(ev, go, true); });
      if (!hasStarted()) window.BKMusic.start();
    }
    events.forEach(function (ev) { document.addEventListener(ev, go, true); });
  }

  /* --------------------------- lifecycle -------------------------- */
  function init() {
    buildToggle();
    if (wantsOn()) play(true); // resume across a page navigation
    else startOnFirstGesture(); // new guest: begin on their first tap
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Public hook, called from a real user gesture (the first-tap starter
  // above), which is what lets the sound actually begin.
  window.BKMusic = {
    start: function () {
      if (read(ON_KEY) === '0') return; // guest muted on purpose; respect it
      write(ON_KEY, '1');
      play(true);
      if (btn) btn.classList.add('show');
    },
    toggle: function () { if (btn) btn.click(); }
  };
})();
