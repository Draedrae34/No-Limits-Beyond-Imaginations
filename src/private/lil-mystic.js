/* Lil Mystic private client bundle - served gated via /api/lil-mystic-client.js */
/* NOTE (fix/lil-mystic-smart): main's src/private/lil-mystic.js was an older,
 * stripped copy missing methods workshop.js calls (summarizeMemory,
 * copyToMemory, clearMemory, selfUpgrade, loadAvatarModel, onSpeak, onListen,
 * animate, onWindowResize) — it even calls onSpeak/animate without defining
 * them. This bundle is the fix branch's complete public/js/lil-mystic.js
 * (a strict superset of main's copy) plus main's window exposure below. */
/**
 * Phase 2: Lil Mystic Core Engine
 * 3D Hologram, Particle Field, Reactive Lighting, Mood + Voice Reactivity
 */

class LilMystic {
  constructor(containerId) {
    this.container = document.getElementById(containerId);
    if (!this.container) return;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      75,
      this.container.clientWidth / this.container.clientHeight,
      0.1,
      1000
    );
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });

    this.particles = null;
    this.rings = []; // kept (empty): callers reference lm.rings, but the
    // planet-orb orbit rings were removed with the orb look (2026-12-01).
    this.avatar = null;
    this.clock = new THREE.Clock();
    this.mixer = null;

    // Speak-reaction latch: a timed, smoothly decaying pulse so the brain
    // visibly reacts for a whole reply and settles back on its own, even
    // if the caller fires onListen (or TTS onend/onerror) right away.
    this.speakLevel = 0;
    this.speakTarget = 0;
    this.speakHoldUntil = 0;
    // Rotation speed eases down while she speaks so the swell reads
    // instead of being swamped by the spin (round 2).
    this.rotSpeed = 0.35;
    // Fit factor: shrinks the brain a little so its full speak swell
    // stays inside a narrow holo column (round 2 — see onWindowResize).
    this.avatarFitScale = 0.9;

    this.state = {
      intensity: 0,
      mood: "neutral",
      colors: {
        neutral: 0x00f2ff,
        remembrance: 0x7000ff,
        talking: 0xff00d4,
      },
    };

    this.memory = {
      snapshots: {},
      keys: [],
      lastCopied: null,
      isUpgraded: false,
    };

    // fallback size if the container has not measured yet
    this.minWidth = 640;
    this.minHeight = 480;

    // bind resize so we can remove it later
    this._onResize = this.onWindowResize.bind(this);

    this.init();
  }

  init() {
    // Renderer
    const width = Math.max(this.container.clientWidth, this.minWidth);
    const height = Math.max(this.container.clientHeight, this.minHeight);
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.toneMapping = THREE.ReinhardToneMapping;
    this.renderer.toneMappingExposure = 2.0;
    this.container.appendChild(this.renderer.domElement);
    // Keep the camera aspect in step with the buffer size above (the
    // constructor's clientWidth/clientHeight can be 0/NaN if the panel
    // hasn't laid out yet); onWindowResize() takes over with the real
    // laid-out size as soon as it exists.
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    // Lighting
    const ambientLight = new THREE.AmbientLight(0x404040, 2);
    this.scene.add(ambientLight);

    this.reactiveLight = new THREE.PointLight(
      this.state.colors.neutral,
      5,
      50
    );
    this.reactiveLight.position.set(0, 2, 2);
    this.scene.add(this.reactiveLight);

    // Core elements (no orbit rings: they were planet-orb leftovers).
    this.createParticleField();
    this.createHologramCore();

    this.camera.position.z = 5;

    this.animate();
    window.addEventListener("resize", this._onResize);
  }

  createParticleField() {
    const geometry = new THREE.BufferGeometry();
    const vertices = [];
    for (let i = 0; i < 5000; i++) {
      vertices.push(
        THREE.MathUtils.randFloatSpread(20),
        THREE.MathUtils.randFloatSpread(20),
        THREE.MathUtils.randFloatSpread(20)
      );
    }
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(vertices, 3)
    );
    const material = new THREE.PointsMaterial({
      color: 0x8888ff,
      size: 0.05,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
    });
    this.particles = new THREE.Points(geometry, material);
    this.scene.add(this.particles);
  }

  /**
   * Brain hologram (2026-12-01, per Aundrae: a breathing 3D brain in real
   * time, not the old breathing planet-orb). The brain is procedural — no
   * model file to download — so it works wherever the old orb worked:
   * a high-detail sphere displaced into folded gyri, a longitudinal
   * fissure down the top midline, a gold wireframe over the folds so the
   * ridges read as a brain, a glowing inner core, and a small brainstem.
   * this.avatar is a Group here; every caller that touches it (setMood,
   * onSpeak/onListen, animate, gestures, loadAvatarModel) already handles
   * Groups as well as Meshes.
   */
  createHologramCore() {
    const brainGeo = new THREE.SphereGeometry(1, 128, 96);
    const pos = brainGeo.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const r = v.length();
      const theta = Math.atan2(v.z, v.x);
      const phi = Math.acos(Math.max(-1, Math.min(1, v.y / (r || 1))));
      // Layered sine folds: reads as gyri from any angle, deterministic.
      const folds =
        0.055 * Math.sin(8 * theta + 2.3 * Math.sin(3 * phi)) * Math.sin(5 * phi) +
        0.035 * Math.sin(13 * theta - 4 * phi) +
        0.02 * Math.sin(21 * phi + 7 * theta);
      const nr = r + folds;
      v.normalize().multiplyScalar(nr);
      // Longitudinal fissure: a valley along the top midline (x ~ 0, y > 0).
      const fissure = Math.exp(-Math.pow(v.x / 0.11, 2));
      if (v.y > 0.05) v.y -= 0.38 * fissure * Math.min(1, (v.y - 0.05) * 2 + 0.2);
      // Brain proportions: slightly elongated front-to-back, flattened top/bottom.
      v.x *= 1.02;
      v.y *= 0.84;
      v.z *= 1.22;
      if (v.y < -0.55) v.y = -0.55 + (v.y + 0.55) * 0.4;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    brainGeo.computeVertexNormals();

    // Brain fill, kept dim on purpose: a bright cyan fill underneath is
    // what washed the gold wireframe out to teal (additive gold over a
    // bright cyan surface reads teal). The fill is a dim glow; the gold
    // wireframe on top does the reading-as-a-brain work.
    const brainMat = new THREE.MeshStandardMaterial({
      color: this.state.colors.neutral,
      emissive: this.state.colors.neutral,
      emissiveIntensity: 0.45,
      metalness: 0.2,
      roughness: 0.25,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.brainMesh = new THREE.Mesh(brainGeo, brainMat);

    // Gold wireframe over the same folds — the gyri ridges. Normal
    // blending (NOT additive): additive gold over the cyan fill below
    // renders teal, which is why the wireframe came out cyan/teal with
    // only a thin gold edge where it poked past the fill silhouette.
    // Opacity 0.85 and a 1.01 lift so the lines sit clearly above the
    // fill instead of z-fighting with it.
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xffd700,
      wireframe: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.NormalBlending,
    });
    wireMat.userData.keepAccent = true;
    this.brainWire = new THREE.Mesh(brainGeo, wireMat);
    this.brainWire.scale.setScalar(1.01);

    // Glowing inner core: the pulse you see through the folds.
    const coreGeo = new THREE.IcosahedronGeometry(0.55, 3);
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: this.state.colors.neutral,
      emissiveIntensity: 1.4,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.brainCore = new THREE.Mesh(coreGeo, coreMat);

    // Brainstem, tucked under the back.
    const stemGeo = new THREE.CylinderGeometry(0.14, 0.2, 0.55, 24);
    const stemMat = new THREE.MeshStandardMaterial({
      color: 0x7000ff,
      emissive: 0x7000ff,
      emissiveIntensity: 0.8,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
    });
    const stem = new THREE.Mesh(stemGeo, stemMat);
    stem.position.set(0, -0.78, -0.5);
    stem.rotation.x = 0.55;

    this.avatar = new THREE.Group();
    this.avatar.add(this.brainMesh);
    this.avatar.add(this.brainWire);
    this.avatar.add(this.brainCore);
    this.avatar.add(stem);
    // Small left bias so the brain reads clear of the chat panel. The
    // real clipping fix is in onWindowResize (round 2): the canvas used
    // to overflow the holo column, so the panel edge sliced the brain —
    // no world-space offset could fix that. -0.8 overshot once the
    // canvas is sized right; -0.35 centers it with margin on both sides.
    this.avatar.position.x = -0.35;
    this.scene.add(this.avatar);
  }

  /**
   * Mood control: 'neutral', 'remembrance', etc.
   */
  setMood(mood) {
    if (!this.state.colors[mood]) return;
    this.state.mood = mood;
    const targetColor = this.state.colors[mood];
    this.applyColorToAvatar(targetColor);
    this.reactiveLight.color.setHex(targetColor);
  }

  applyColorToAvatar(hex) {
    if (!this.avatar) return;

    // If avatar is a Mesh
    if (this.avatar.isMesh && this.avatar.material) {
      this.avatar.material.color.setHex(hex);
      if (this.avatar.material.emissive) {
        this.avatar.material.emissive.setHex(hex);
      }
      return;
    }

    // If avatar is a Group (GLTF / brain hologram)
    this.avatar.traverse((node) => {
      if (node.isMesh && node.material) {
        // The brain's gold gyri wireframe keeps its accent color.
        if (node.material.userData && node.material.userData.keepAccent) return;
        node.material.color.setHex(hex);
        if (node.material.emissive) node.material.emissive.setHex(hex);
      }
    });
  }

  // Photographic memory and copycat capabilities
  rememberSnapshot(label, content) {
    if (!label || !content) return null;
    const key = label.toString().trim().toLowerCase();
    if (!key) return null;

    this.memory.snapshots[key] = {
      label: label.toString().trim(),
      content: content.toString(),
      timestamp: new Date().toISOString(),
    };

    if (!this.memory.keys.includes(key)) {
      this.memory.keys.push(key);
    }

    return this.memory.snapshots[key];
  }

  recallSnapshot(label) {
    if (!label) return null;
    const key = label.toString().trim().toLowerCase();
    return this.memory.snapshots[key] || null;
  }

  listMemoryKeys(limit = 25) {
    return this.memory.keys.slice(-limit).map((key) => this.memory.snapshots[key].label);
  }

  getMemoryEntries(options = {}) {
    const {
      query = '',
      sort = 'newest',
      limit = 50,
    } = options;
    const normalizedQuery = query.toString().trim().toLowerCase();

    let entries = this.memory.keys
      .map((key) => ({ key, ...this.memory.snapshots[key] }))
      .filter((item) => item && item.label && item.content);

    if (normalizedQuery) {
      entries = entries.filter((item) => {
        const haystack = `${item.label} ${item.content} ${item.timestamp}`.toLowerCase();
        return haystack.includes(normalizedQuery);
      });
    }

    entries.sort((a, b) => {
      const aTime = new Date(a.timestamp).getTime();
      const bTime = new Date(b.timestamp).getTime();
      return sort === 'oldest' ? aTime - bTime : bTime - aTime;
    });

    return entries.slice(0, limit);
  }

  searchMemory(query, limit = 25) {
    return this.getMemoryEntries({ query, limit });
  }

  summarizeMemory(limit = 5) {
    return this.memory.keys
      .slice(-limit)
      .map((key) => {
        const item = this.memory.snapshots[key];
        return `${item.label}: ${item.content.slice(0, 120)}${item.content.length > 120 ? '...' : ''}`;
      })
      .join('\n');
  }

  copyToMemory(label, content) {
    const snapshot = this.rememberSnapshot(label, content);
    if (snapshot) {
      this.memory.lastCopied = label.toString().trim().toLowerCase();
    }
    return snapshot;
  }

  forgetSnapshot(label) {
    const key = label?.toString().trim().toLowerCase();
    if (!key) return false;
    delete this.memory.snapshots[key];
    this.memory.keys = this.memory.keys.filter((k) => k !== key);
    return true;
  }

  clearMemory() {
    this.memory.snapshots = {};
    this.memory.keys = [];
    this.memory.lastCopied = null;
  }

  selfUpgrade(level = 'adaptive core') {
    this.state.mood = 'analysis';
    this.setMood('neutral');
    this.reactiveLight.intensity = Math.min(14, this.reactiveLight.intensity + 2);
    this.memory.isUpgraded = true;
    this.memory.lastUpgrade = { level, timestamp: new Date().toISOString() };
    return this.memory.lastUpgrade;
  }

  // Voice hooks.
  // onSpeak latches a visible, timed pulse: the brain reacts for the
  // whole reply and settles back on its own, even if the caller fires
  // onListen (or TTS onend/onerror) right away — that instant reset is
  // why chat replies showed no measurable reaction before. holdMs
  // defaults to 1.8s; pass longer for a long reply. Note animate() owns
  // avatar scale (it rewrites it every frame), so onSpeak only sets the
  // level and the light — the visible swell happens in animate().
  onSpeak(intensity, holdMs) {
    const level = Math.max(0, Math.min(1, intensity || 0));
    // NOTE (round 3): state.intensity is bookkeeping only — animate()
    // drives the visual from the timed speakLevel latch, never from this
    // field, because it is sticky and not every caller pairs onSpeak
    // with onListen.
    this.state.intensity = level;
    if (level > 0) {
      this.speakTarget = Math.max(this.speakTarget, level);
      this.speakHoldUntil = performance.now() + (holdMs || 1800);
    }

    this.reactiveLight.intensity = 5 + level * 10;
    this.reactiveLight.color.setHex(this.state.colors.talking);
  }

  // Call when a reply is rendered as text, so the brain reacts while she
  // replies even when there is no audible speech (voice off, no TTS, or a
  // canned reply). durationMs is roughly the reply length; default 3.5s.
  speakReply(durationMs) {
    const ms = durationMs || 3500;
    // Diagnostic: the next browser check can confirm the hook fired by
    // looking for this line in the console when a reply lands.
    console.log('[LilMystic] speakReply: reacting for ' + ms + 'ms');
    this.onSpeak(0.9, ms);
  }

  onListen() {
    this.state.intensity = 0;
    // Do NOT zero speakTarget here. The speak hold owns the reaction's
    // decay — animate() drops the target once speakHoldUntil passes.
    // Round 1 zeroed the target here, and that is why chat replies
    // showed no reaction: TTS onend/onerror fires almost immediately
    // in some browsers (no voices / instant error), killing the latched
    // pulse a fraction of a second after the reply appeared, before
    // any measurement could see it.
    const baseColor =
      this.state.colors[this.state.mood] || this.state.colors.neutral;
    this.reactiveLight.color.setHex(baseColor);
    this.applyColorToAvatar(baseColor);
  }

  animate() {
    requestAnimationFrame(() => this.animate());
    const delta = this.clock.getDelta();
    const elapsed = this.clock.getElapsedTime();

    // Speak reaction: eased level, held for the reply then settling back.
    // The visual is driven ONLY by the eased latch (speakLevel), which is
    // timed and always decays after the hold expires. It used to be
    // Math.max(speakLevel, state.intensity) — but state.intensity is a
    // sticky field that is only cleared by onListen(), and onListen()
    // never fires when TTS errors before onstart (or voice is off), and
    // workshop.js fires bare onSpeak(0.15-0.35) pulses with no matching
    // onListen at all. So any reply left the brain flared forever: the
    // latch decayed fine, but the sticky floor overrode it. Fast attack
    // so the reaction is visible at once, slow release so it settles
    // instead of snapping off.
    const now = performance.now();
    const speakTarget = now < this.speakHoldUntil ? this.speakTarget : 0;
    const easeRate = speakTarget > this.speakLevel ? 0.4 : 0.05;
    this.speakLevel += (speakTarget - this.speakLevel) * easeRate;
    const speak = this.speakLevel;

    // Particles
    if (this.particles) {
      const speed = 0.05 + speak * 0.15;
      this.particles.rotation.y += delta * speed;
      this.particles.rotation.x += delta * (speed / 2);
      this.particles.material.size =
        0.05 +
        Math.sin(elapsed * 2) * 0.01 +
        speak * 0.05;
    }

    // Core breathing + speak swell: the whole brain visibly grows while
    // she talks, then settles back. Breathing is slow and deep on
    // purpose (round 2): the old ±5% pulse at 2 rad/s was unreadable
    // next to the rotation, so the breath is now ±9% over ~5s and the
    // rotation eases almost to a stop while she speaks, so the swell
    // reads instead of being swamped by the spin.
    if (this.avatar) {
      const breathe = 1 + Math.sin(elapsed * 1.2) * 0.09;
      const targetRot = speak > 0.25 ? 0.06 : 0.35;
      this.rotSpeed += (targetRot - this.rotSpeed) * 0.05;
      const s = (breathe + speak * 0.5) * this.avatarFitScale;
      this.avatar.scale.set(s, s, s);
      this.avatar.rotation.y += delta * this.rotSpeed;
    }

    // Brain pulse: inner core swells and the folds brighten as she speaks.
    if (this.brainCore) {
      const pulse = 1 + Math.sin(elapsed * 1.2) * 0.12 + speak * 1.0;
      this.brainCore.scale.setScalar(pulse);
    }
    if (this.brainMesh && this.brainMesh.material.emissiveIntensity !== undefined) {
      this.brainMesh.material.emissiveIntensity =
        0.45 + Math.sin(elapsed * 1.2) * 0.1 + speak * 2.2;
    }
    // Folds brighten as she speaks: the gold wireframe flares to opaque.
    if (this.brainWire && this.brainWire.material.opacity !== undefined) {
      this.brainWire.material.opacity = 0.85 + speak * 0.15;
    }

    // GLTF animations
    if (this.mixer) this.mixer.update(delta);

    this.renderer.render(this.scene, this.camera);
  }

  onWindowResize() {
    if (!this.container) return;
    // ROOT CAUSE of the chat panel slicing the brain (round 2): the old
    // code sized the renderer with Math.max(clientWidth, 640), and
    // THREE's setSize writes EXPLICIT pixel styles onto the canvas,
    // overwriting the 100% style init() set. In a holo column narrower
    // than 640px the canvas became 640px wide inside a ~400px div, and
    // .mystic-holo's overflow:hidden sliced it at the panel's left edge
    // — no world-space offset could fix that. So: use the real laid-out
    // size (skip the call entirely if the container hasn't measured
    // yet — a later call sizes it), and re-assert the fluid 100% style
    // after every setSize so the canvas can never overflow its column.
    const cw = this.container.clientWidth;
    const ch = this.container.clientHeight;
    if (!cw || !ch) return;
    this.camera.aspect = cw / ch;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(cw, ch);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
  }

  /**
   * Load a GLTF avatar model
   */
  loadAvatarModel(modelPath) {
    const loader =
      typeof THREE.GLTFLoader !== "undefined"
        ? new THREE.GLTFLoader()
        : typeof GLTFLoader !== "undefined"
        ? new GLTFLoader()
        : null;

    if (!loader) {
      console.error(
        "LilMystic: GLTFLoader not found. Make sure it's loaded before lil-mystic.js."
      );
      return;
    }

    loader.load(modelPath, (gltf) => {
      if (this.avatar) this.scene.remove(this.avatar);
      this.avatar = gltf.scene;

      // Animation
      if (gltf.animations && gltf.animations.length) {
        this.mixer = new THREE.AnimationMixer(this.avatar);
        const action = this.mixer.clipAction(gltf.animations[0]);
        action.play();
      }

      // Hologram material
      this.avatar.traverse((node) => {
        if (node.isMesh) {
          node.material = new THREE.MeshStandardMaterial({
            color: this.state.colors.neutral,
            emissive: this.state.colors.neutral,
            emissiveIntensity: 0.6,
            wireframe: true,
            transparent: true,
            opacity: 0.4,
            blending: THREE.AdditiveBlending,
          });
        }
      });

      this.scene.add(this.avatar);
    });
  }

  /**
   * Signature gestures for Lil Mystic
   * type: 'greet' | 'affirm' | 'focus' | 'resonate'
   */
  performGesture(type = "greet") {
    if (!this.avatar) return;

    if (type === "greet") {
      // quick “what’s good” nod
      this.avatar.rotation.x = -0.15;
      setTimeout(() => {
        if (this.avatar) this.avatar.rotation.x = 0;
      }, 600);
    }

    if (type === "affirm") {
      // small “I got you” tilt
      this.avatar.rotation.z = 0.15;
      setTimeout(() => {
        if (this.avatar) this.avatar.rotation.z = 0;
      }, 500);
    }

    if (type === "focus") {
      // tighten in, like she’s locking in with you
      this.onSpeak(0.25);
      setTimeout(() => this.onListen(), 800);
    }

    if (type === "resonate") {
      // slow, deep resonance pulse
      const originalIntensity = this.state.intensity;
      this.onSpeak(0.6);
      setTimeout(() => {
        this.state.intensity = originalIntensity;
        this.onListen();
      }, 2000);
    }
  }

  /**
   * Deep Work mode (she locks in with you)
   */
  enterDeepWork() {
    // Calm, focused cyan
    this.setMood("neutral");
    this.state.intensity = 0.05;

    // Slow particles, tight orbit
    if (this.particles) {
      this.particles.rotation.x = 0;
      this.particles.rotation.y = 0;
    }
    this.rings.forEach((r) => (r.speed = 0.02));

    // Slight forward lean = “I’m locked in with you”
    if (this.avatar) {
      this.avatar.rotation.x = 0.15;
    }
  }

  exitDeepWork() {
    this.state.intensity = 0;
    this.onListen(); // reset to current mood
    if (this.avatar) {
      this.avatar.rotation.x = 0;
    }
  }

  /**
   * Guardian mode (she watches your pipeline)
   */
  setGuardianStatus(status = "ok") {
    if (status === "ok") {
      this.setMood("neutral");
      this.state.intensity = 0.02;
    } else if (status === "warning") {
      this.setMood("talking");
      this.state.intensity = 0.2;
    } else if (status === "error") {
      this.setMood("talking");
      this.state.intensity = 0.4;
      if (this.avatar) {
        // Alert tilt
        this.avatar.rotation.z = 0.2;
        setTimeout(() => {
          if (this.avatar) this.avatar.rotation.z = 0;
        }, 2000);
      }
    }
  }

  /**
   * Diagnostic Scan - Physical light sweep
   */
  triggerScan() {
    if (!this.reactiveLight) return;
    const originalPos = this.reactiveLight.position.clone();
    const originalIntensity = this.reactiveLight.intensity;

    this.reactiveLight.intensity = 15;
    this.reactiveLight.position.y = -5;

    setTimeout(() => {
      this.reactiveLight.position.copy(originalPos);
      this.reactiveLight.intensity = originalIntensity;
    }, 1000);
  }

  /**
   * Glitch effect for system errors
   */
  triggerGlitch() {
    if (!this.avatar) return;
    const originalPos = this.avatar.position.clone();
    const glitchInterval = setInterval(() => {
      this.avatar.position.x = originalPos.x + (Math.random() - 0.5) * 0.3;
      this.avatar.position.y = originalPos.y + (Math.random() - 0.5) * 0.3;
    }, 40);
    setTimeout(() => {
      clearInterval(glitchInterval);
      this.avatar.position.copy(originalPos);
    }, 800);
  }

  /**
   * Visual recovery pulse when systems are restored
   */
  triggerRecoveryPulse() {
    if (!this.avatar) return;
    const originalScale = this.avatar.scale.clone();

    let t = 0;
    const pulse = setInterval(() => {
      t += 0.1;
      const s = 1 + Math.sin(t * 10) * 0.1;
      this.avatar.scale.set(s, s, s);
    }, 40);

    setTimeout(() => {
      clearInterval(pulse);
      if (this.avatar) this.avatar.scale.copy(originalScale);
    }, 600);
  }

  /**
   * Cleanup
   */
  dispose() {
    if (this.mixer) this.mixer.stopAllAction();
    this.renderer.dispose();
    this.scene.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        if (Array.isArray(object.material)) {
          object.material.forEach((m) => m.dispose());
        } else {
          object.material.dispose();
        }
      }
    });
    if (this.container && this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
    window.removeEventListener("resize", this._onResize);
  }
}

// expose to global scope when evaluated (matches main's gated bundle)
window.LilMystic = LilMystic;
