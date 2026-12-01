/**
 * Lil Mystic Voice v1 — talk to her, she speaks back, living hologram.
 *
 * Runs entirely in the browser (Web Speech API + speechSynthesis). It does
 * NOT touch the brain: voice input goes through the existing chat send path
 * (same as typing + SEND), and voice output watches the existing chat log
 * for Lil Mystic's replies. No new serverless functions, no external
 * services, no OpenAI anywhere.
 *
 * The panel is rebuilt by workshop.js (initLilMysticPanel) on every visit
 * to the Lil Mystic tab, so the mic/speaker buttons are (re)injected by a
 * MutationObserver on #lil-mystic-container instead of being hard-coded
 * into the panel template. Every lookup is guarded — a missing hologram,
 * log, or API never throws.
 */
(function () {
  'use strict';

  var SPEAK_PREFIX = 'Lil Mystic: ';
  var CONNECTING_TEXT = 'Lil Mystic is connecting to the studio...';
  var NOTE_TIMEOUT_MS = 4500;

  var state = {
    speakerOn: true,
    userInteracted: false,
    listening: false,
    speaking: false,
    voices: [],
    ringSpeeds: null,
    lastHeard: '',
  };

  /* ---------- small helpers ---------- */

  function $(id) {
    return document.getElementById(id);
  }

  function holoEl() {
    return $('mystic-holo');
  }

  function lilMystic() {
    return window.lilMystic || null;
  }

  function setHoloState(cls, on) {
    var h = holoEl();
    if (h) h.classList.toggle(cls, !!on);
  }

  function safe(fn) {
    try {
      fn();
    } catch (err) {
      console.warn('[LilMystic Voice]', err && err.message ? err.message : err);
    }
  }

  /* ---------- voice selection (female English when available) ---------- */

  function loadVoices() {
    if (!('speechSynthesis' in window)) return;
    try {
      state.voices = window.speechSynthesis.getVoices() || [];
    } catch (err) {
      state.voices = [];
    }
  }

  function pickVoice() {
    if (!state.voices.length) return null;
    var en = state.voices.filter(function (v) {
      return (v.lang || '').toLowerCase().indexOf('en') === 0;
    });
    var pool = en.length ? en : state.voices;
    // Heuristic name match only — voices differ per device/browser.
    var femaleHints = /samantha|zira|google us english|aria|jenny|sonia|female|allison|ava|emma|karen|moira/i;
    var match = null;
    for (var i = 0; i < pool.length; i++) {
      if (femaleHints.test(pool[i].name || '')) {
        match = pool[i];
        break;
      }
    }
    return match || pool[0] || null;
  }

  if ('speechSynthesis' in window) {
    loadVoices();
    try {
      window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    } catch (err) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }

  /* ---------- speaking state: hologram reacts while she talks ---------- */

  function setSpeaking(on) {
    // Round 3: the off-transition must ALWAYS tell the hologram to
    // settle. The old guard (return early when state.speaking === on)
    // skipped onListen() when TTS errored before onstart ever fired —
    // or when voice was off — so state.intensity stuck at 0.9 and the
    // brain stayed flared forever after one reply.
    var changed = state.speaking !== on;
    state.speaking = on;
    setHoloState('mystic-speaking', on);
    var lm = lilMystic();
    if (!lm) return;
    safe(function () {
      if (on) {
        if (!changed) return; // already speaking; don't re-trigger
        // Orbit rings spin faster while she speaks.
        if (Array.isArray(lm.rings) && state.ringSpeeds === null) {
          state.ringSpeeds = lm.rings.map(function (r) { return r.speed; });
          lm.rings.forEach(function (r) { r.speed = r.speed * 2.4; });
        }
        if (typeof lm.onSpeak === 'function') lm.onSpeak(0.55);
        if (typeof lm.performGesture === 'function') lm.performGesture('affirm');
      } else {
        if (Array.isArray(lm.rings) && state.ringSpeeds !== null) {
          lm.rings.forEach(function (r, i) { r.speed = state.ringSpeeds[i]; });
          state.ringSpeeds = null;
        }
        if (typeof lm.onListen === 'function') lm.onListen();
        else if (typeof lm.onSpeak === 'function') lm.onSpeak(0);
      }
    });
  }

  function speak(text) {
    if (!state.speakerOn || !('speechSynthesis' in window)) return;
    if (!text) return;
    var clean = text.replace(/^Lil Mystic:\s*/i, '').trim();
    if (!clean) return;
    var synth = window.speechSynthesis;
    safe(function () { synth.cancel(); }); // never queue up replies
    var utter = new SpeechSynthesisUtterance(clean);
    var voice = pickVoice();
    if (voice) utter.voice = voice;
    utter.rate = 1.02;
    utter.pitch = 1.05;
    utter.volume = 1;
    utter.onstart = function () { setSpeaking(true); };
    utter.onend = function () { setSpeaking(false); };
    utter.onerror = function () { setSpeaking(false); };
    utter.onboundary = function () {
      // Small pulse as she talks (fired in Chrome; harmless elsewhere).
      var lm = lilMystic();
      if (lm && typeof lm.onSpeak === 'function') {
        safe(function () { lm.onSpeak(0.35 + Math.random() * 0.35); });
      }
    };
    try {
      synth.speak(utter);
    } catch (err) {
      setSpeaking(false);
    }
  }

  /* ---------- voice output: watch the chat log for her replies ---------- */

  var logObserver = null;
  var observedLog = null;
  var speakTimer = null;

  function scanLogForReply() {
    var log = $('mystic-chat-log');
    if (!log) return;
    var lines = log.querySelectorAll('.mystic-system');
    Array.prototype.forEach.call(lines, function (line) {
      if (line.getAttribute('data-voice-spoken')) return;
      var text = (line.textContent || '').trim();
      if (text.indexOf(SPEAK_PREFIX) !== 0) return; // user lines, timestamps, etc.
      if (text.indexOf(CONNECTING_TEXT) !== -1) return; // placeholder, not final
      line.setAttribute('data-voice-spoken', '1');
      // Speech only ever follows a user interaction (a reply only exists
      // because the user sent a message), so this never autoplays cold.
      if (state.userInteracted) speak(text);
      // Visual speak reaction: the brain reacts while she replies even
      // when voice is off or TTS never fires (canned replies).
      var lm = lilMystic();
      if (lm && typeof lm.speakReply === 'function') safe(function () { lm.speakReply(Math.min(9000, Math.max(2500, text.length * 90))); });
    });
  }

  function watchChatLog() {
    var log = $('mystic-chat-log');
    if (!log) return;
    if (observedLog === log && logObserver) return; // already watching this log
    if (logObserver) {
      try { logObserver.disconnect(); } catch (err) {}
      logObserver = null;
    }
    observedLog = log;
    // Anything already on screen was said before this script loaded —
    // mark it spoken so a panel rebuild never replays it out loud.
    Array.prototype.forEach.call(log.children, function (el) {
      el.setAttribute('data-voice-spoken', '1');
    });
    logObserver = new MutationObserver(function () {
      clearTimeout(speakTimer);
      speakTimer = setTimeout(scanLogForReply, 350); // let the final text settle
    });
    logObserver.observe(log, { childList: true, characterData: true, subtree: true });
  }

  /* ---------- voice note (small status line under the chat actions) ---------- */

  var noteTimer = null;

  function ensureVoiceNote() {
    var panel = document.querySelector('.mystic-chat-panel');
    if (!panel || $('mystic-voice-note')) return;
    var note = document.createElement('div');
    note.id = 'mystic-voice-note';
    note.setAttribute('aria-live', 'polite');
    panel.appendChild(note);
  }

  function showVoiceNote(msg, sticky) {
    ensureVoiceNote();
    var note = $('mystic-voice-note');
    if (!note) return;
    note.textContent = msg || '';
    clearTimeout(noteTimer);
    if (msg && !sticky) {
      noteTimer = setTimeout(function () {
        if (note) note.textContent = '';
      }, NOTE_TIMEOUT_MS);
    }
  }

  /* ---------- mic + speaker buttons ---------- */

  function updateMicButton() {
    var btn = $('mystic-voice-talk');
    if (!btn) return;
    btn.textContent = state.listening ? 'Listening…' : 'Talk';
    btn.classList.toggle('mystic-listening', state.listening);
    btn.title = state.listening
      ? 'Tap again to stop listening'
      : 'Tap and speak — Lil Mystic will hear you';
  }

  function updateSpeakerButton() {
    var btn = $('mystic-voice-speaker');
    if (!btn) return;
    btn.textContent = state.speakerOn ? 'Voice: On' : 'Voice: Off';
    btn.classList.toggle('mystic-speaker-on', state.speakerOn);
    btn.classList.toggle('mystic-speaker-off', !state.speakerOn);
    btn.title = state.speakerOn
      ? 'Voice replies on — tap to mute'
      : 'Voice replies muted — tap to turn back on';
  }

  function injectVoiceControls() {
    var actions = document.querySelector('.mystic-chat-actions');
    if (!actions || $('mystic-voice-talk')) return;
    var input = $('mystic-chat-input');
    var sendBtn = $('mystic-chat-send');
    if (!input || !sendBtn) return;

    var talk = document.createElement('button');
    talk.id = 'mystic-voice-talk';
    talk.type = 'button';
    talk.className = 'action-btn mystic-voice-btn';
    talk.textContent = 'Talk';
    talk.setAttribute('aria-label', 'Talk to Lil Mystic');
    talk.addEventListener('click', function (e) {
      e.preventDefault();
      state.userInteracted = true;
      toggleListening();
    });

    var speaker = document.createElement('button');
    speaker.id = 'mystic-voice-speaker';
    speaker.type = 'button';
    speaker.className = 'ghost-btn mystic-voice-btn';
    speaker.textContent = 'Voice: On';
    speaker.setAttribute('aria-label', 'Toggle Lil Mystic voice replies');
    speaker.addEventListener('click', function (e) {
      e.preventDefault();
      state.userInteracted = true;
      state.speakerOn = !state.speakerOn;
      if (!state.speakerOn) {
        safe(function () { window.speechSynthesis.cancel(); });
        setSpeaking(false);
      }
      updateSpeakerButton();
    });

    actions.appendChild(talk);
    actions.appendChild(speaker);

    // Any typed send counts as interaction, so the reply may be spoken.
    sendBtn.addEventListener('click', function () { state.userInteracted = true; });
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') state.userInteracted = true;
    });

    ensureVoiceNote();
    updateMicButton();
    updateSpeakerButton();
  }

  /* ---------- voice input (Web Speech API) ---------- */

  var recognition = null;

  function speechRecognitionCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function toggleListening() {
    if (state.listening) {
      stopListening();
      return;
    }
    var SR = speechRecognitionCtor();
    if (!SR) {
      showVoiceNote('Voice input needs Chrome — typing still works.');
      return;
    }
    try {
      recognition = new SR();
      recognition.lang = 'en-US';
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onresult = function (event) {
        var input = $('mystic-chat-input');
        var interim = '';
        var finalText = '';
        for (var i = event.resultIndex; i < event.results.length; i++) {
          var res = event.results[i];
          if (res.isFinal) finalText += res[0].transcript;
          else interim += res[0].transcript;
        }
        if (input) {
          // Interim words show live in the input; the final result replaces them.
          if (finalText) input.value = finalText.trim();
          else if (interim) input.value = interim;
        }
        if (finalText) state.lastHeard = finalText.trim();
      };

      recognition.onend = function () {
        state.listening = false;
        setHoloState('mystic-listening', false);
        updateMicButton();
        showVoiceNote('');
        // Send what she heard through the EXISTING send path.
        var input = $('mystic-chat-input');
        var sendBtn = $('mystic-chat-send');
        if (state.lastHeard && input && sendBtn) {
          state.userInteracted = true;
          input.value = state.lastHeard;
          state.lastHeard = '';
          sendBtn.click();
        }
      };

      recognition.onerror = function (event) {
        state.listening = false;
        setHoloState('mystic-listening', false);
        updateMicButton();
        var code = event && event.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          showVoiceNote('Microphone blocked — allow mic access in the browser, or keep typing.');
        } else if (code === 'no-speech') {
          showVoiceNote('Didn\u2019t catch that — try again or type it.');
        } else if (code === 'aborted') {
          showVoiceNote('');
        } else {
          showVoiceNote('Voice input hit a snag — typing still works.');
        }
      };

      recognition.start();
      state.listening = true;
      state.userInteracted = true;
      setHoloState('mystic-listening', true);
      updateMicButton();
      showVoiceNote('Listening… speak now.', true);
    } catch (err) {
      state.listening = false;
      setHoloState('mystic-listening', false);
      updateMicButton();
      showVoiceNote('Voice input isn\u2019t available here — typing still works.');
    }
  }

  function stopListening() {
    safe(function () { if (recognition) recognition.stop(); });
    state.listening = false;
    setHoloState('mystic-listening', false);
    updateMicButton();
    showVoiceNote('');
  }

  /* ---------- boot: panel rebuilds on every tab visit, so re-bind ---------- */

  function boot() {
    injectVoiceControls();
    watchChatLog();
    var container = $('lil-mystic-container');
    if (container && !container.dataset.voiceBound) {
      container.dataset.voiceBound = 'true';
      var obs = new MutationObserver(function () {
        injectVoiceControls();
        watchChatLog();
      });
      obs.observe(container, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
  // workshop.js builds the panel at load; if it hasn't run yet, retry.
  setTimeout(boot, 500);
  setTimeout(boot, 1500);

  // Public handle for debugging / future hooks (read-only state).
  window.LilMysticVoice = {
    get speakerOn() { return state.speakerOn; },
    get listening() { return state.listening; },
    get speaking() { return state.speaking; },
    toggleListening: toggleListening,
    speak: speak,
  };
})();
