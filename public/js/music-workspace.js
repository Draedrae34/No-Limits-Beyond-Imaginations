/* Music Workspace v1 — Lil Mystic's studio bench, private workshop only.
 * What it is: a real beat machine that runs in the browser. A 16-step
 * sequencer (kick / snare / hi-hat / 808 bass) built on the Web Audio API,
 * with tempo, presets, save-to-browser, and a real WAV export — the loop
 * is rendered offline and downloaded as a .wav file you can use anywhere.
 * What it is NOT: it does not sing, clone a voice, make a music video,
 * beat Suno, or release to Spotify / YouTube / Apple Music. Releasing is
 * a separate step — the checklist at the bottom is what that takes.
 * No new serverless functions, no network calls, no meditation-app files
 * touched. Patterns save in this browser only (localStorage).
 */
(function () {
  'use strict';

  var TRACKS = ['kick', 'snare', 'hat', 'bass'];
  var TRACK_LABELS = { kick: 'Kick', snare: 'Snare', hat: 'Hi-hat', bass: '808 Bass' };
  var PRESETS = {
    trap: { bpm: 140, pattern: { kick: [0, 7, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14, 15], bass: [0, 7, 10] } },
    boombap: { bpm: 92, pattern: { kick: [0, 7, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], bass: [0, 10] } },
    afrobeat: { bpm: 112, pattern: { kick: [0, 3, 6, 10, 12], snare: [4, 12], hat: [0, 2, 4, 5, 8, 10, 12, 14], bass: [0, 6, 12] } },
  };
  var STORAGE_KEY = 'nlbl-music-patterns-v1';

  var state = {
    bpm: 140,
    title: '',
    key: 'C minor',
    pattern: { kick: [], snare: [], hat: [], bass: [] },
    playing: false,
    currentStep: 0,
  };
  var audioCtx = null, noiseBuf = null, timer = null, nextNoteTime = 0;

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function stepDur() { return 60 / state.bpm / 4; }

  function emptyPattern() { return { kick: [], snare: [], hat: [], bass: [] }; }
  function applyPreset(name) {
    var p = PRESETS[name];
    if (!p) return;
    state.bpm = p.bpm;
    state.pattern = JSON.parse(JSON.stringify(p.pattern));
    renderGrid();
    var bpmEl = el('mw-bpm');
    if (bpmEl) bpmEl.value = state.bpm;
    var bpmOut = el('mw-bpm-out');
    if (bpmOut) bpmOut.textContent = state.bpm + ' BPM';
    setStatus('Loaded the ' + name + ' preset at ' + state.bpm + ' BPM. Press Play to hear it.');
  }

  /* ---------- instruments (shared by live playback and WAV export) ---------- */
  function ensureAudio() {
    if (audioCtx) return audioCtx;
    var AC = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AC();
    var len = audioCtx.sampleRate * 1;
    noiseBuf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return audioCtx;
  }

  function playKick(ctx, t, dest) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + 0.3);
  }
  function playSnare(ctx, t, dest, noise) {
    var n = ctx.createBufferSource(); n.buffer = noise;
    var f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    n.connect(f); f.connect(g); g.connect(dest);
    n.start(t); n.stop(t + 0.2);
    var o = ctx.createOscillator(), g2 = ctx.createGain();
    o.type = 'triangle'; o.frequency.value = 180;
    g2.gain.setValueAtTime(0.3, t);
    g2.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(g2); g2.connect(dest);
    o.start(t); o.stop(t + 0.12);
  }
  function playHat(ctx, t, dest, noise) {
    var n = ctx.createBufferSource(); n.buffer = noise;
    var f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    n.connect(f); f.connect(g); g.connect(dest);
    n.start(t); n.stop(t + 0.06);
  }
  function playBass(ctx, t, dest) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = 55;
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + 0.45);
  }
  function scheduleStep(ctx, step, t, dest, noise) {
    if (state.pattern.kick.indexOf(step) !== -1) playKick(ctx, t, dest);
    if (state.pattern.snare.indexOf(step) !== -1) playSnare(ctx, t, dest, noise);
    if (state.pattern.hat.indexOf(step) !== -1) playHat(ctx, t, dest, noise);
    if (state.pattern.bass.indexOf(step) !== -1) playBass(ctx, t, dest);
  }

  /* ---------- live scheduler ---------- */
  function schedulerTick() {
    if (!state.playing) return;
    while (nextNoteTime < audioCtx.currentTime + 0.12) {
      var step = state.currentStep;
      scheduleStep(audioCtx, step, nextNoteTime, audioCtx.destination, noiseBuf);
      highlightStep(step);
      state.currentStep = (step + 1) % 16;
      nextNoteTime += stepDur();
    }
  }
  function togglePlay() {
    var btn = el('mw-play');
    if (state.playing) {
      state.playing = false;
      clearInterval(timer); timer = null;
      clearHighlight();
      if (btn) btn.textContent = 'Play';
      setStatus('Stopped.');
      return;
    }
    ensureAudio();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    state.playing = true;
    state.currentStep = 0;
    nextNoteTime = audioCtx.currentTime + 0.06;
    timer = setInterval(schedulerTick, 25);
    if (btn) btn.textContent = 'Stop';
    setStatus('Playing at ' + state.bpm + ' BPM. Tap a square to add or remove a hit while it plays.');
  }
  function highlightStep(step) {
    document.querySelectorAll('.mw-step').forEach(function (c) {
      c.classList.toggle('mw-now', parseInt(c.getAttribute('data-step'), 10) === step);
    });
  }
  function clearHighlight() {
    document.querySelectorAll('.mw-step').forEach(function (c) { c.classList.remove('mw-now'); });
  }

  /* ---------- WAV export: render 2 bars offline, encode 16-bit PCM ---------- */
  function encodeWav(channelData, sampleRate) {
    var n = channelData.length;
    var buf = new ArrayBuffer(44 + n * 2);
    var v = new DataView(buf);
    function str(off, s) { for (var i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); }
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) {
      var s = Math.max(-1, Math.min(1, channelData[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return buf;
  }

  function exportWav() {
    var btn = el('mw-export');
    setStatus('Rendering your WAV…');
    if (btn) btn.disabled = true;
    var bars = 2, steps = 16 * bars, dur = steps * stepDur();
    var sr = 44100;
    var off = new OfflineAudioContext(1, Math.ceil(sr * dur), sr);
    var len = sr;
    var noise = off.createBuffer(1, len, sr);
    var d = noise.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    for (var s = 0; s < steps; s++) {
      scheduleStep(off, s % 16, s * stepDur(), off.destination, noise);
    }
    off.startRendering().then(function (rendered) {
      var wav = encodeWav(rendered.getChannelData(0), rendered.sampleRate);
      var blob = new Blob([wav], { type: 'audio/wav' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (state.title || 'nlbl-beat') .replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() + '.wav';
      a.click();
      setStatus('WAV exported — ' + bars + ' bars at ' + state.bpm + ' BPM. That file is yours to use anywhere.');
      if (btn) btn.disabled = false;
    }).catch(function (err) {
      setStatus('WAV export failed: ' + err.message);
      if (btn) btn.disabled = false;
    });
  }

  /* ---------- save / load / song sheet ---------- */
  function loadSaved() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); } catch (e) { return []; }
  }
  function savePattern() {
    var title = (el('mw-title') && el('mw-title').value.trim()) || 'Untitled beat';
    state.title = title;
    var list = loadSaved();
    list = list.filter(function (p) { return p.title !== title; });
    list.push({ title: title, bpm: state.bpm, key: state.key, pattern: state.pattern, savedAt: new Date().toISOString() });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    renderSavedList();
    setStatus('Saved "' + title + '" in this browser.');
  }
  function downloadSongSheet() {
    var lyricsEl = el('ws-music-lyrics');
    var sheet = {
      title: (el('mw-title') && el('mw-title').value.trim()) || 'Untitled beat',
      bpm: state.bpm, key: state.key, pattern: state.pattern,
      lyrics: lyricsEl ? lyricsEl.value : '',
      note: 'Beat made in the NLBL workshop. WAV export is the master audio; this file is the pattern + lyrics sheet.',
      exportedAt: new Date().toISOString(),
    };
    var blob = new Blob([JSON.stringify(sheet, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = sheet.title.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() + '-song-sheet.json';
    a.click();
    setStatus('Song sheet downloaded — pattern, BPM, key and lyrics in one file.');
  }

  /* ---------- UI ---------- */
  function renderGrid() {
    var host = el('mw-grid');
    if (!host) return;
    host.innerHTML = TRACKS.map(function (track) {
      var cells = [];
      for (var s = 0; s < 16; s++) {
        var on = state.pattern[track].indexOf(s) !== -1;
        cells.push('<button type="button" class="mw-step' + (on ? ' mw-on' : '') + (s % 4 === 0 ? ' mw-beat' : '') +
          '" data-track="' + track + '" data-step="' + s + '" aria-label="' + TRACK_LABELS[track] + ' step ' + (s + 1) + '"></button>');
      }
      return '<div class="mw-row"><span class="mw-track-label">' + TRACK_LABELS[track] + '</span>' + cells.join('') + '</div>';
    }).join('');
    host.querySelectorAll('.mw-step').forEach(function (c) {
      c.addEventListener('click', function () {
        var track = c.getAttribute('data-track');
        var step = parseInt(c.getAttribute('data-step'), 10);
        var idx = state.pattern[track].indexOf(step);
        if (idx === -1) { state.pattern[track].push(step); c.classList.add('mw-on'); }
        else { state.pattern[track].splice(idx, 1); c.classList.remove('mw-on'); }
      });
    });
  }
  function renderSavedList() {
    var sel = el('mw-saved');
    if (!sel) return;
    var list = loadSaved();
    sel.innerHTML = '<option value="">Load a saved beat…</option>' + list.map(function (p) {
      return '<option value="' + esc(p.title) + '">' + esc(p.title) + ' — ' + p.bpm + ' BPM</option>';
    }).join('');
  }
  function setStatus(msg) {
    var s = el('mw-status');
    if (s) s.textContent = msg;
  }

  var CHECKLIST = [
    'Finish the track first — the WAV export is the master. Do not upload a phone recording.',
    'Cover art: 3000×3000, your N.L.B.L.I.T.M.W.I branding, no other artist\'s logo.',
    'Pick a distributor (DistroKid, TuneCore or similar) — that is what actually puts music on Spotify, Apple Music and YouTube Music. This workspace does not release anything by itself.',
    'Register the songwriting split and keep the lyrics sheet with the track.',
    'Do not use another artist\'s beat, vocal or sample without a licence — that is how releases get taken down.',
    'Avatar videos and a clone of your voice are later steps, not in this build. Do not promise a video until the track is mixed.',
  ];

  function inject() {
    var container = el('music-studio-container');
    if (!container) return;
    if (el('mw-beat-machine')) return;
    if (!container.querySelector('.studio-grid') && !container.children.length) return;
    var div = document.createElement('div');
    div.innerHTML =
      '<section id="mw-beat-machine" class="studio-card" style="margin-bottom:1rem;">' +
      '<h3>Beat Machine — make a real beat, export a real WAV</h3>' +
      '<p id="mw-status" class="studio-meta">Tap a square to add a hit. Presets below, or build your own.</p>' +
      '<div class="studio-meta-grid">' +
      '<input id="mw-title" class="studio-input" placeholder="Track title" />' +
      '<input id="mw-bpm" class="studio-input" type="number" min="60" max="180" value="140" />' +
      '<span id="mw-bpm-out" class="studio-meta">140 BPM</span>' +
      '</div>' +
      '<div id="mw-grid" style="margin:1rem 0;"></div>' +
      '<div class="studio-actions" style="display:flex;gap:0.75rem;flex-wrap:wrap;">' +
      '<button id="mw-play" class="action-btn">Play</button>' +
      '<button id="mw-export" class="action-btn accent">Export WAV</button>' +
      '<button id="mw-save" class="action-btn secondary">Save beat</button>' +
      '<button id="mw-sheet" class="action-btn tertiary">Download song sheet</button>' +
      '</div>' +
      '<div class="studio-actions" style="display:flex;gap:0.75rem;flex-wrap:wrap;margin-top:0.75rem;">' +
      '<button class="action-btn secondary mw-preset" data-preset="trap">Trap 140</button>' +
      '<button class="action-btn secondary mw-preset" data-preset="boombap">Boom Bap 92</button>' +
      '<button class="action-btn secondary mw-preset" data-preset="afrobeat">Afrobeat 112</button>' +
      '<select id="mw-saved" class="studio-input" style="min-width:200px;"><option value="">Load a saved beat…</option></select>' +
      '</div>' +
      '<h3 style="margin-top:1.25rem;">Before you release anything</h3>' +
      '<div class="studio-meta">' + CHECKLIST.map(function (c) { return '<label style="display:flex;gap:8px;align-items:flex-start;margin-bottom:8px;"><input type="checkbox"> <span>' + esc(c) + '</span></label>'; }).join('') + '</div>' +
      '<p class="studio-meta">Honest limits: this makes beats and exports a WAV. It does not sing, clone your voice, make a music video, or release to Spotify, YouTube or Apple Music — those are later steps, and the checklist above is what they take.</p>' +
      '</section>';
    container.insertBefore(div.firstElementChild, container.firstChild);

    renderGrid();
    renderSavedList();
    applyPreset('trap');

    var playBtn = el('mw-play');
    if (playBtn) playBtn.addEventListener('click', togglePlay);
    var exportBtn = el('mw-export');
    if (exportBtn) exportBtn.addEventListener('click', exportWav);
    var saveBtn = el('mw-save');
    if (saveBtn) saveBtn.addEventListener('click', savePattern);
    var sheetBtn = el('mw-sheet');
    if (sheetBtn) sheetBtn.addEventListener('click', downloadSongSheet);
    var bpmEl = el('mw-bpm');
    if (bpmEl) bpmEl.addEventListener('input', function () {
      state.bpm = Math.max(60, Math.min(180, parseInt(bpmEl.value, 10) || 140));
      var out = el('mw-bpm-out');
      if (out) out.textContent = state.bpm + ' BPM';
    });
    var titleEl = el('mw-title');
    if (titleEl) titleEl.addEventListener('input', function () { state.title = titleEl.value; });
    document.querySelectorAll('.mw-preset').forEach(function (b) {
      b.addEventListener('click', function () { applyPreset(b.getAttribute('data-preset')); });
    });
    var savedSel = el('mw-saved');
    if (savedSel) savedSel.addEventListener('change', function () {
      var list = loadSaved();
      var found = list.find(function (p) { return p.title === savedSel.value; });
      if (!found) return;
      state.bpm = found.bpm; state.key = found.key || state.key;
      state.pattern = JSON.parse(JSON.stringify(found.pattern));
      if (titleEl) titleEl.value = found.title;
      if (bpmEl) bpmEl.value = found.bpm;
      var out = el('mw-bpm-out');
      if (out) out.textContent = found.bpm + ' BPM';
      renderGrid();
      setStatus('Loaded "' + found.title + '".');
    });
  }

  function init() {
    var container = el('music-studio-container');
    if (!container) return;
    // initMusicStudio() rebuilds the container each time the tab opens,
    // so watch for it and re-inject the beat machine (state survives).
    var obs = new MutationObserver(function () { inject(); });
    obs.observe(container, { childList: true });
    inject();
    var style = document.createElement('style');
    style.textContent =
      '#mw-grid .mw-row{display:flex;align-items:center;gap:4px;margin-bottom:6px;}' +
      '#mw-grid .mw-track-label{width:74px;flex:none;font-size:0.85rem;opacity:0.9;}' +
      '#mw-grid .mw-step{flex:1;height:30px;min-width:14px;border:1px solid var(--workshop-border,#444);border-radius:4px;background:rgba(255,255,255,0.06);cursor:pointer;padding:0;}' +
      '#mw-grid .mw-step.mw-beat{border-color:rgba(255,255,255,0.35);}' +
      '#mw-grid .mw-step.mw-on{background:#b48cff;}' +
      '#mw-grid .mw-step.mw-now{outline:2px solid #ffd27a;}';
    document.head.appendChild(style);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  window.musicWorkspace = { encodeWav: encodeWav, applyPreset: applyPreset, state: state };
})();
