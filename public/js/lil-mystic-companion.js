/**
 * Lil Mystic Companion — she pops up and STAYS UP, and she pulls up
 * the tool you ask for.
 *
 * - Persistent dock: injected once into <body> (never inside a tab
 *   panel, so tab switches and panel rebuilds can never remove her).
 *   Desktop: a card bottom-right with her hologram + mini chat.
 *   Mobile: a round hologram bubble bottom-right that expands into a
 *   bottom sheet. Collapsible to just the bubble — the bubble itself
 *   never disappears.
 * - Always-visible hologram: the dock's hologram is pure CSS/DOM
 *   (zero WebGL, renders everywhere). The THREE.js 3D planet + rings
 *   stays the PRIMARY visual in the main tab wherever it renders:
 *   after every panel rebuild this script first tries to rescue the
 *   existing WebGL canvas (re-append it to the fresh #mystic-holo);
 *   only when no canvas exists at all (WebGL failed / client never
 *   loaded) does the same CSS orb appear inside #mystic-holo instead
 *   of an empty panel. The CSS orb never replaces a working 3D one.
 * - Intent routing: messages are checked against a small keyword map
 *   BEFORE the normal chat reply; on a match she switches to that tab
 *   and confirms what she pulled up (spoken + text, through the
 *   existing reply path). No match = exactly today's behaviour.
 * - One conversation: the dock sends through the same path as the main
 *   tab, her replies land in the one shared chat log, and the dock
 *   mirrors that log. Spoken replies still come from the voice module
 *   alone (it watches the shared log) — no double-speaking.
 * - History survives tab switches: a transcript owned by this module
 *   captures every conversation line as it lands, and after any panel
 *   rebuild both logs are re-rendered from it. Restored lines are
 *   pre-marked data-voice-spoken so the voice module never re-speaks
 *   history.
 *
 * No new serverless functions, no changes to api/ai.js/auth/shop,
 * no external services, no OpenAI. Every lookup is guarded — a
 * missing element, log, or API never throws.
 */
(function () {
  'use strict';

  if (window.__lilMysticCompanionLoaded) return;
  window.__lilMysticCompanionLoaded = true;

  var FALLBACK_DELAY_MS = 3000; // wait this long after boot for the 3D canvas
  var RECHECK_DEBOUNCE_MS = 800;
  var RECHECK_INTERVAL_MS = 10000;
  var MIRROR_MAX_LINES = 6;
  var POLL_MS = 500;
  var COLLAPSE_KEY = 'mystic-companion-collapsed';
  var CONNECTING_TEXT = 'Lil Mystic is connecting to the studio...';

  /* ---------- small helpers ---------- */

  function $(id) { return document.getElementById(id); }

  function safe(fn) {
    try { fn(); } catch (err) {
      console.warn('[LilMystic Companion]', err && err.message ? err.message : err);
    }
  }

  function loadCollapsedPref() {
    try { return window.localStorage.getItem(COLLAPSE_KEY) === '1'; } catch (err) { return null; }
  }

  function saveCollapsedPref(collapsed) {
    try { window.localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0'); } catch (err) {}
  }

  function isMobileLayout() {
    try { return window.matchMedia && window.matchMedia('(max-width: 820px)').matches; } catch (err) { return false; }
  }

  /* ---------- CSS orb markup (pure DOM — renders with no WebGL) ---------- */

  function orbHTML(sizeClass) {
    return '<span class="mystic-css-orb ' + (sizeClass || '') + '" aria-hidden="true">' +
      '<span class="mystic-css-core"></span>' +
      '<span class="mystic-css-ring mystic-css-ring-1"></span>' +
      '<span class="mystic-css-ring mystic-css-ring-2"></span>' +
      '<span class="mystic-css-ring mystic-css-ring-3"></span>' +
      '</span>';
  }

  /* ---------- main-tab hologram: rescue the 3D canvas, else CSS orb ---------- */

  var holoFallbackEl = null;

  function holoContainer() { return $('mystic-holo'); }

  function hasCanvas(holo) {
    return !!(holo && holo.querySelector('canvas'));
  }

  function rescueCanvas(holo) {
    // After initLilMysticPanel() rebuilds the panel, the WebGL canvas is
    // left detached in the destroyed #mystic-holo. Re-attach it so the
    // real 3D hologram survives tab switches.
    var lm = window.lilMystic;
    if (!lm || !lm.renderer || !lm.renderer.domElement) return false;
    var canvas = lm.renderer.domElement;
    if (canvas.parentNode === holo) return true; // already home
    try {
      holo.appendChild(canvas);
      lm.container = holo; // keep resize/dispose pointed at the live node
      if (typeof lm.onWindowResize === 'function') lm.onWindowResize();
      return true;
    } catch (err) { return false; }
  }

  function ensureHoloFallback() {
    var holo = holoContainer();
    if (!holo) return;
    if (hasCanvas(holo)) {
      // 3D is alive — the CSS orb must not cover it.
      removeHoloFallback();
      return;
    }
    if (rescueCanvas(holo)) {
      removeHoloFallback();
      return;
    }
    // No canvas at all (WebGL failed / client never loaded): show the
    // CSS orb so she is never invisible.
    if (!holoFallbackEl || !holo.contains(holoFallbackEl)) {
      removeHoloFallback();
      holoFallbackEl = document.createElement('div');
      holoFallbackEl.className = 'mystic-css-holo';
      holoFallbackEl.innerHTML = orbHTML('mystic-css-orb--large');
      holo.appendChild(holoFallbackEl);
    }
  }

  function removeHoloFallback() {
    if (holoFallbackEl && holoFallbackEl.parentNode) {
      try { holoFallbackEl.parentNode.removeChild(holoFallbackEl); } catch (err) {}
    }
    holoFallbackEl = null;
  }

  function watchHoloCanvasLoss() {
    // If the WebGL context dies later, fall back instead of going black.
    var holo = holoContainer();
    if (!holo) return;
    var canvas = holo.querySelector('canvas');
    if (!canvas || canvas.__mysticCtxLossBound) return;
    canvas.__mysticCtxLossBound = true;
    canvas.addEventListener('webglcontextlost', function () {
      setTimeout(ensureHoloFallback, 300);
    });
  }

  var holoTimer = null;
  function scheduleHoloCheck(delay) {
    clearTimeout(holoTimer);
    holoTimer = setTimeout(function () {
      ensureHoloFallback();
      watchHoloCanvasLoss();
    }, delay);
  }

  function watchPanelRebuilds() {
    var container = $('lil-mystic-container');
    if (!container || container.__companionHoloBound) return;
    container.__companionHoloBound = true;
    var obs = new MutationObserver(function () {
      // Rebuilds destroy #mystic-holo and its canvas: rescue or fall back.
      scheduleHoloCheck(RECHECK_DEBOUNCE_MS);
    });
    obs.observe(container, { childList: true, subtree: true });
  }

  /* ---------- intent routing: she pulls up the tool you ask for ---------- */

  // Ordered most-specific first. "shop helper" / trends must beat "shop".
  var INTENTS = [
    { tab: 'shop-helper', label: 'Shop Helper', patterns: [/\bshop helper\b/, /\btrend/, /\bpricing\b/, /\bprice it\b/, /\bmargin\b/, /\bbest.?seller/, /\bwhat(?:'s| is) (?:hot|trending)/], reply: 'Pulling up the Shop Helper — trends and pricing, right here.' },
    { tab: 'music-studio', label: 'Music Studio', patterns: [/\bmusic production\b/, /\bcreate (?:a |the )?track\b/, /\bmake (?:a |the )?(?:track|beat|song)\b/, /\btrack\b/, /\bmusic\b/, /\bbeat\b/, /\bsong\b/, /\blyrics\b/, /\bstudio\b/], reply: 'Opening Music Studio — let\u2019s create that track together.' },
    { tab: 'orders', label: 'Orders', patterns: [/\bpush(?:ing)? out orders?\b/, /\bpackag/, /\border/, /\bship/, /\bfulfil/, /\bdeliver/], reply: 'Opening Orders — let\u2019s get the packaging and push-out sorted.' },
    { tab: 'garment-3d', label: '3D Viewer', patterns: [/\b3d\b/, /\bthree[ -]?d\b/, /\bclothing shop\b/, /\bgarment\b/, /\btry ?on\b/, /\bmake it\b/, /\ball-?over ?print\b/, /\bhoodie\b/, /\btee\b/, /\bt-?shirt\b/, /\bleggings\b/, /\bproducts?\b/, /\bshop\b/], reply: 'Pulling up the 3D Viewer — let\u2019s work on your clothing together.' },
    { tab: 'products', label: 'Catalog', patterns: [/\bcatalog\b/, /\bproduct list\b/, /\bmass product/, /\bprintify\b/, /\binventory\b/], reply: 'Opening the Catalog — your products are right here.' },
    { tab: 'design-lab', label: 'Design Lab', patterns: [/\bdesign lab\b/, /\bdesign\b/, /\blogo\b/, /\bartwork\b/, /\bconcept art\b/, /\bmockup\b/], reply: 'Opening Design Lab — let\u2019s make something legendary.' },
    { tab: 'gallery', label: 'Gallery', patterns: [/\bgallery\b/, /\barchives?\b/, /\bphotos?\b/, /\bpictures?\b/], reply: 'Opening the Gallery — your sacred archives.' },
    { tab: 'messages', label: 'Messages', patterns: [/\bmessages?\b/, /\bmoderation\b/, /\bcomments?\b/, /\binbox\b/], reply: 'Opening Messages — let\u2019s see what\u2019s waiting.' },
    { tab: 'tribute', label: 'Eternal Heart', patterns: [/\beternal heart\b/, /\btribute\b/, /\bbrothers?\b/, /\br\.?j\.?\b/, /\bt-?mainney\b/, /\bmemorial\b/], reply: 'Opening Eternal Heart — for R.J. and T-Mainney.' },
    { tab: 'overview', label: 'Overview', patterns: [/\boverview\b/, /\bhome\b/, /\bdashboard\b/], reply: 'Back to Overview — everything at a glance.' },
    { tab: 'mystic', label: 'Lil Mystic', patterns: [/\blil mystic\b/, /\bmystic\b/, /\bshow yourself\b/, /\bcome here\b/], reply: 'I\u2019m right here with you — what are we working on?' }
  ];

  var MEMORY_COMMAND_START = /^(remember|memorize|store|photographic memory|photographic|recall|remember what|what do you remember|show me|clear|copy|mimic|upgrade)\b/i;

  function matchIntent(message) {
    var lower = (message || '').toLowerCase();
    if (!lower) return null;
    // Memory commands and device-bypass requests belong to their own
    // handlers inside askLilMystic — never hijack them.
    if (MEMORY_COMMAND_START.test(lower)) return null;
    if (typeof window.isDeviceBypassRequest === 'function') {
      try { if (window.isDeviceBypassRequest(message)) return null; } catch (err) {}
    }
    for (var i = 0; i < INTENTS.length; i++) {
      var intent = INTENTS[i];
      for (var j = 0; j < intent.patterns.length; j++) {
        if (intent.patterns[j].test(lower)) return intent;
      }
    }
    return null;
  }

  function openTab(tab) {
    var btn = document.querySelector('.tab-btn[data-tab="' + tab + '"]');
    if (btn) {
      try { btn.click(); } catch (err) {}
    }
    // On phones the nav scrolls away; bring the tool into view.
    var panel = $(tab);
    if (panel) {
      try { panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (err) {}
    }
    var main = document.querySelector('.workshop-main');
    if (main) {
      try { main.scrollTo({ top: 0, behavior: 'smooth' }); } catch (err) {}
    }
  }

  function wrapAskLilMystic() {
    if (typeof window.askLilMystic !== 'function') return;
    if (window.askLilMystic.__companionWrapped) return;
    var original = window.askLilMystic;
    var wrapped = async function (message) {
      var intent = matchIntent(message);
      if (!intent) return original(message);
      // She pulls it up first, then confirms — through the shared log,
      // so the voice module speaks the confirmation exactly once.
      safe(function () {
        if (typeof window.addMysticMessage === 'function') {
          window.addMysticMessage('You: ' + message, 'user');
        }
      });
      openTab(intent.tab);
      safe(function () {
        if (typeof window.addMysticMessage === 'function') {
          window.addMysticMessage('Lil Mystic: ' + intent.reply, 'system');
        }
        if (window.lilMystic && typeof window.lilMystic.performGesture === 'function') {
          window.lilMystic.performGesture('affirm');
        }
        if (window.lilMystic && typeof window.lilMystic.onSpeak === 'function') {
          window.lilMystic.onSpeak(0.25);
        }
      });
      return Promise.resolve();
    };
    wrapped.__companionWrapped = true;
    window.askLilMystic = wrapped;
  }

  /* ---------- persistent dock ---------- */

  var dock = null;

  function sendFromDock(text) {
    var message = (text || '').trim();
    if (!message) return;
    // Prefer the main tab's own send path (identical flow, identical log).
    var wrapper = $('lil-mystic-container');
    var input = $('mystic-chat-input');
    var sendBtn = $('mystic-chat-send');
    if (input && sendBtn && wrapper && wrapper.dataset.chatBound === 'true') {
      input.value = message;
      try { sendBtn.click(); } catch (err) {}
      return;
    }
    // Panel not bound yet (or rebuilt mid-flight): same function, direct.
    if (typeof window.askLilMystic === 'function') {
      try { window.askLilMystic(message); } catch (err) {}
      return;
    }
    if (input && sendBtn) {
      input.value = message;
      try { sendBtn.click(); } catch (err) {}
    }
  }

  function buildDock() {
    if ($('mystic-companion-dock')) return;
    dock = document.createElement('div');
    dock.id = 'mystic-companion-dock';
    dock.className = 'mystic-companion-dock';
    dock.innerHTML =
      '<button id="mystic-companion-bubble" class="mystic-companion-bubble" type="button" aria-label="Open Lil Mystic">' +
        orbHTML('mystic-css-orb--bubble') +
        '<span class="mystic-companion-bubble-label">Lil Mystic</span>' +
      '</button>' +
      '<div id="mystic-companion-card" class="mystic-companion-card" role="region" aria-label="Lil Mystic companion">' +
        '<div class="mystic-companion-head">' +
          orbHTML('mystic-css-orb--dock') +
          '<div class="mystic-companion-title"><strong>Lil Mystic</strong>' +
          '<span id="mystic-companion-status" class="mystic-companion-status">Online — always here</span></div>' +
          '<button id="mystic-companion-min" class="mystic-companion-min" type="button" aria-label="Minimize Lil Mystic">—</button>' +
        '</div>' +
        '<div id="mystic-companion-log" class="mystic-companion-log" aria-live="polite"></div>' +
        '<div class="mystic-companion-row">' +
          '<input id="mystic-companion-input" type="text" placeholder="Tell her what we\u2019re doing…" autocomplete="off" aria-label="Message Lil Mystic">' +
          '<button id="mystic-companion-send" class="action-btn mystic-companion-send" type="button">Send</button>' +
          '<button id="mystic-companion-talk" class="action-btn mystic-companion-talk" type="button" aria-label="Talk to Lil Mystic">Talk</button>' +
          '<button id="mystic-companion-voice" class="ghost-btn mystic-companion-voice" type="button" aria-label="Toggle Lil Mystic voice replies">Voice: On</button>' +
        '</div>' +
        '<div id="mystic-companion-note" class="mystic-companion-note" aria-live="polite"></div>' +
      '</div>';
    document.body.appendChild(dock);

    var bubble = $('mystic-companion-bubble');
    var card = $('mystic-companion-card');
    var minBtn = $('mystic-companion-min');
    var input = $('mystic-companion-input');
    var sendBtn = $('mystic-companion-send');
    var talkBtn = $('mystic-companion-talk');
    var voiceBtn = $('mystic-companion-voice');

    function setCollapsed(collapsed, save) {
      dock.classList.toggle('mystic-companion-collapsed', !!collapsed);
      if (card) card.setAttribute('aria-hidden', collapsed ? 'true' : 'false');
      if (save) saveCollapsedPref(!!collapsed);
    }

    var pref = loadCollapsedPref();
    setCollapsed(pref !== null ? pref : isMobileLayout(), false);

    if (bubble) bubble.addEventListener('click', function () { setCollapsed(false, true); if (input) input.focus(); });
    if (minBtn) minBtn.addEventListener('click', function (e) { e.preventDefault(); setCollapsed(true, true); });

    function submitDock() {
      var text = input ? input.value : '';
      if (!text.trim()) return;
      if (input) input.value = '';
      sendFromDock(text);
    }

    if (sendBtn) sendBtn.addEventListener('click', function (e) { e.preventDefault(); submitDock(); });
    if (input) input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); submitDock(); }
    });

    if (talkBtn) talkBtn.addEventListener('click', function (e) {
      e.preventDefault();
      var voice = window.LilMysticVoice;
      if (voice && typeof voice.toggleListening === 'function') {
        try { voice.toggleListening(); } catch (err) {}
      } else {
        showDockNote('Voice input lives in the Lil Mystic tab — typing works here.');
      }
    });

    if (voiceBtn) voiceBtn.addEventListener('click', function (e) {
      e.preventDefault();
      // One source of truth: the main tab's speaker toggle.
      var mainSpeaker = $('mystic-voice-speaker');
      if (mainSpeaker) {
        try { mainSpeaker.click(); } catch (err) {}
      } else {
        showDockNote('Voice replies are on — the switch lives in the Lil Mystic tab.');
      }
    });

    mirrorChatLog();
    startDockPoll();
  }

  var dockNoteTimer = null;
  function showDockNote(msg) {
    var note = $('mystic-companion-note');
    if (!note) return;
    note.textContent = msg || '';
    clearTimeout(dockNoteTimer);
    if (msg) {
      dockNoteTimer = setTimeout(function () { if (note) note.textContent = ''; }, 4500);
    }
  }

  /* ---------- conversation transcript: history survives rebuilds ---------- */

  // workshop.js initLilMysticPanel() rebuilds #lil-mystic-container
  // innerHTML on every Mystic-tab click, destroying #mystic-chat-log and
  // every line in it. The dock mirrors the shared log, so it went blank
  // too. The transcript below owns the conversation in memory: every
  // You:/Lil Mystic: line is captured as it lands, and after any rebuild
  // both logs are re-rendered from it. Restored lines are pre-marked
  // data-voice-spoken so the voice module never re-speaks history.
  var transcript = []; // {who: 'user'|'system', text: string, node: Element|null}

  function lineWho(line) {
    var cls = line.className || '';
    return cls.indexOf('mystic-user') !== -1 ? 'user' : 'system';
  }

  function isConversationLine(text) {
    return text.indexOf('You: ') === 0 || text.indexOf('Lil Mystic: ') === 0;
  }

  function syncTranscriptFromLog() {
    var log = $('mystic-chat-log');
    if (!log) return;
    var lines = log.querySelectorAll('.mystic-message');
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line.getAttribute('data-companion-restored')) continue; // already in transcript
      var text = (line.textContent || '').trim();
      if (!text || text === CONNECTING_TEXT) continue; // placeholder: wait for its final text
      if (!isConversationLine(text)) continue; // workshop event noise, not conversation
      var entry = null;
      for (var j = 0; j < transcript.length; j++) {
        if (transcript[j].node === line) { entry = transcript[j]; break; }
      }
      if (entry) {
        if (entry.text !== text) entry.text = text; // placeholder -> final reply
      } else {
        transcript.push({ who: lineWho(line), text: text, node: line });
      }
    }
  }

  function restoreChatLog() {
    var log = $('mystic-chat-log');
    if (!log || log.__companionRestored) return;
    log.__companionRestored = true;
    // Whatever the fresh log already holds (e.g. the init "hologram
    // online" event line) stays — transcript lines go after it.
    for (var i = 0; i < transcript.length; i++) {
      var entry = transcript[i];
      var line = document.createElement('div');
      line.className = 'mystic-message mystic-' + entry.who;
      line.textContent = entry.text;
      line.setAttribute('data-voice-spoken', '1'); // never re-speak history
      line.setAttribute('data-companion-restored', '1');
      log.appendChild(line);
      entry.node = line;
    }
    log.scrollTop = log.scrollHeight;
    mirrorChatLog();
  }

  /* ---------- dock mirrors the one shared chat log ---------- */

  var mirrorTimer = null;

  function mirrorChatLog() {
    var log = $('mystic-chat-log');
    var dockLog = $('mystic-companion-log');
    if (!log || !dockLog) return;
    var lines = log.querySelectorAll('.mystic-message');
    var tail = [];
    for (var i = Math.max(0, lines.length - MIRROR_MAX_LINES); i < lines.length; i++) {
      tail.push(lines[i]);
    }
    dockLog.innerHTML = '';
    tail.forEach(function (line) {
      var text = (line.textContent || '').trim();
      if (!text) return;
      var div = document.createElement('div');
      div.className = 'mystic-companion-line' + (line.className.indexOf('mystic-user') !== -1 ? ' mystic-companion-line--user' : '');
      div.textContent = text;
      dockLog.appendChild(div);
    });
    dockLog.scrollTop = dockLog.scrollHeight;
  }

  function watchMainLog() {
    var log = $('mystic-chat-log');
    if (!log || log.__companionMirrorBound) return;
    log.__companionMirrorBound = true;
    var obs = new MutationObserver(function () {
      syncTranscriptFromLog();
      clearTimeout(mirrorTimer);
      mirrorTimer = setTimeout(mirrorChatLog, 200);
    });
    obs.observe(log, { childList: true, characterData: true, subtree: true });
    // The panel rebuilds; re-bind to the fresh log when it appears.
    var container = $('lil-mystic-container');
    if (container && !container.__companionMirrorWatchBound) {
      container.__companionMirrorWatchBound = true;
      var cobs = new MutationObserver(function () {
        watchMainLog();
        restoreChatLog();
        mirrorChatLog();
      });
      cobs.observe(container, { childList: true, subtree: true });
    }
  }

  /* ---------- dock state poll: speaking / listening / voice on-off ---------- */

  function startDockPoll() {
    if (startDockPoll.started) return;
    startDockPoll.started = true;
    setInterval(function () {
      safe(function () {
        var voice = window.LilMysticVoice || null;
        var listening = !!(voice && voice.listening);
        var speaking = !!(voice && voice.speaking);
        var speakerOn = voice ? !!voice.speakerOn : true;
        if (dock) {
          dock.classList.toggle('mystic-companion-speaking', speaking);
          dock.classList.toggle('mystic-companion-listening', listening);
        }
        var status = $('mystic-companion-status');
        if (status) {
          status.textContent = listening ? 'Listening…' : speaking ? 'Speaking…' : 'Online — always here';
        }
        var talkBtn = $('mystic-companion-talk');
        if (talkBtn) talkBtn.textContent = listening ? 'Listening…' : 'Talk';
        var voiceBtn = $('mystic-companion-voice');
        if (voiceBtn) voiceBtn.textContent = speakerOn ? 'Voice: On' : 'Voice: Off';
      });
    }, POLL_MS);
  }

  /* ---------- boot ---------- */

  function boot() {
    wrapAskLilMystic();
    buildDock();
    watchMainLog();
    syncTranscriptFromLog();
    watchPanelRebuilds();
    scheduleHoloCheck(FALLBACK_DELAY_MS);
    setInterval(function () {
      ensureHoloFallback();
      watchHoloCanvasLoss();
    }, RECHECK_INTERVAL_MS);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
  // workshop.js builds the panel at load; if it hasn't run yet, retry.
  setTimeout(boot, 500);
  setTimeout(boot, 1500);

  window.LilMysticCompanion = {
    openTab: openTab,
    matchIntent: matchIntent,
    ensureHoloFallback: ensureHoloFallback,
  };
})();
