// main.js — Silent Spirits Legacy Temple of Frequency
// Uses window.THREE (loaded via script tags in player.html)
(function() {
    'use strict';

    const THREE = window.THREE;
    if (!THREE) {
        console.error('THREE not found on window. Ensure three.min.js loads before main.js');
        const loadingOverlay = document.getElementById('loadingOverlay');
        if (loadingOverlay) {
            loadingOverlay.innerHTML = '<div style="color: #ff6b6b; text-align: center; padding: 20px;">Error: THREE not loaded. Check console.</div>';
            loadingOverlay.style.background = 'rgba(0,0,0,0.95)';
        }
        return;
    }

    // Post-processing passes are loaded as THREE globals
    const {
        EffectComposer,
        RenderPass,
        ShaderPass,
        UnrealBloomPass,
        FilmPass,
        AfterimagePass,
        CopyShader,
        LuminosityHighPassShader,
        AfterimageShader
    } = THREE;

    console.log('[main.js] THREE loaded, EffectComposer:', !!EffectComposer, 'RenderPass:', !!RenderPass);

    const CHAKRA_ORDER = ['base', 'root', 'sacral', 'solar_plexus', 'heart', 'throat', 'third_eye', 'crown', 'healing'];

    const CHAKRA_CONFIG = {
        base: { color: 0x8B4513, glow: 0x8B4513, name: 'Base', sanskrit: 'Muladhara', bija: 'Lam', element: 'Earth', carrier: 174, offset: 0, freqBand: [20, 80], duration: 180, wedge: '1/64 — Touch' },
        root: { color: 0xe74c3c, glow: 0xff6b6b, name: 'Root', sanskrit: 'Muladhara', bija: 'Lam', element: 'Earth', carrier: 396, offset: 4, freqBand: [80, 180], duration: 180, wedge: '1/32 — Taste' },
        sacral: { color: 0xe67e22, glow: 0xffa500, name: 'Sacral', sanskrit: 'Svadhisthana', bija: 'Vam', element: 'Water', carrier: 417, offset: 4, freqBand: [180, 300], duration: 180, wedge: '1/16 — Sight' },
        solar_plexus: { color: 0xf1c40f, glow: 0xffd700, name: 'Solar Plexus', sanskrit: 'Manipura', bija: 'Ram', element: 'Fire', carrier: 528, offset: 4, freqBand: [300, 500], duration: 180, wedge: '1/8 — Hearing' },
        heart: { color: 0x2ecc71, glow: 0x00ff88, name: 'Heart', sanskrit: 'Anahata', bija: 'Yam', element: 'Air', carrier: 639, offset: 4, freqBand: [500, 800], duration: 180, wedge: '1/4 — Smell' },
        throat: { color: 0x3498db, glow: 0x00bfff, name: 'Throat', sanskrit: 'Vishuddha', bija: 'Ham', element: 'Ether', carrier: 741, offset: 4, freqBand: [800, 1200], duration: 180, wedge: '1/2 — Thought' },
        third_eye: { color: 0x9b59b6, glow: 0xbf5fff, name: 'Third Eye', sanskrit: 'Ajna', bija: 'Om', element: 'Light', carrier: 852, offset: 4, freqBand: [1200, 2000], duration: 180, wedge: 'Whole — Intuition' },
        crown: { color: 0x9400D3, glow: 0xe0b0ff, name: 'Crown', sanskrit: 'Sahasrara', bija: 'Om', element: 'Consciousness', carrier: 963, offset: 4, freqBand: [2000, 4000], duration: 180, wedge: 'Unity — Source' },
        healing: { color: 0x1abc9c, glow: 0x00ffff, name: 'Healing', sanskrit: 'Soma', bija: 'Om', element: 'Unity', carrier: 285, offset: 4, freqBand: [80, 180], duration: 180, wedge: 'Sealed — Wholeness' }
    };

    const VARIATIONS = {
        base: [
            { id: 'var1', title: 'Root Descent', meta: 'Torus field', bija: 'Lam', freq: '174 Hz' },
            { id: 'var2', title: 'Earth Anchor', meta: 'Flower of Life', bija: 'Lam', freq: '174 Hz' },
            { id: 'var3', title: 'Muladhara Pulse', meta: 'Sri Yantra', bija: 'Lam', freq: '174 Hz' }
        ],
        root: [
            { id: 'var1', title: 'Fear Release', meta: 'Flower of Life', bija: 'Lam', freq: '396 Hz' },
            { id: 'var2', title: 'Grounding Wave', meta: 'Merkaba', bija: 'Lam', freq: '396 Hz' },
            { id: 'var3', title: 'Root Ignition', meta: 'Metatron', bija: 'Lam', freq: '396 Hz' }
        ],
        sacral: [
            { id: 'var1', title: 'Creative Flow', meta: 'Sri Yantra', bija: 'Vam', freq: '417 Hz' },
            { id: 'var2', title: 'Water Dance', meta: 'Torus', bija: 'Vam', freq: '417 Hz' },
            { id: 'var3', title: 'Svadhisthana Bloom', meta: 'Flower of Life', bija: 'Vam', freq: '417 Hz' }
        ],
        solar_plexus: [
            { id: 'var1', title: 'Solar Fire', meta: 'Metatron Cube', bija: 'Ram', freq: '528 Hz' },
            { id: 'var2', title: 'Manipura Radiance', meta: 'Merkaba', bija: 'Ram', freq: '528 Hz' },
            { id: 'var3', title: 'Transformation Core', meta: 'Sri Yantra', bija: 'Ram', freq: '528 Hz' }
        ],
        heart: [
            { id: 'var1', title: 'Heart Opening', meta: 'Merkaba', bija: 'Yam', freq: '639 Hz' },
            { id: 'var2', title: 'Anahata Resonance', meta: 'Flower of Life', bija: 'Yam', freq: '639 Hz' },
            { id: 'var3', title: 'Unconditional Field', meta: 'Torus', bija: 'Yam', freq: '639 Hz' }
        ],
        throat: [
            { id: 'var1', title: 'Voice of Truth', meta: 'Flower of Life', bija: 'Ham', freq: '741 Hz' },
            { id: 'var2', title: 'Vishuddha Clear', meta: 'Sri Yantra', bija: 'Ham', freq: '741 Hz' },
            { id: 'var3', title: 'Expression Flow', meta: 'Metatron', bija: 'Ham', freq: '741 Hz' }
        ],
        third_eye: [
            { id: 'var1', title: 'Inner Vision', meta: 'Sri Yantra', bija: 'Om', freq: '852 Hz' },
            { id: 'var2', title: 'Ajna Awakening', meta: 'Merkaba', bija: 'Om', freq: '852 Hz' },
            { id: 'var3', title: 'Intuitive Gateway', meta: 'Flower of Life', bija: 'Om', freq: '852 Hz' }
        ],
        crown: [
            { id: 'var1', title: 'Divine Connection', meta: 'Metatron Cube', bija: 'Om', freq: '963 Hz' },
            { id: 'var2', title: 'Sahasrara Bloom', meta: 'Merkaba', bija: 'Om', freq: '963 Hz' },
            { id: 'var3', title: 'Thousand Petals', meta: 'Sri Yantra', bija: 'Om', freq: '963 Hz' }
        ],
        healing: [
            { id: 'var1', title: 'Cellular Renewal', meta: 'Merkaba', bija: 'Om', freq: '285 Hz' },
            { id: 'var2', title: 'Soma Integration', meta: 'Torus', bija: 'Om', freq: '285 Hz' },
            { id: 'var3', title: 'Wholeness Seal', meta: 'Flower of Life', bija: 'Om', freq: '285 Hz' }
        ]
    };

    const GEOMETRY_TYPES = {
        FLOWER_OF_LIFE: 'flower_of_life',
        METATRONS_CUBE: 'metatrons_cube',
        SRI_YANTRA: 'sri_yantra',
        MERKABA: 'merkaba',
        TORUS: 'torus',
        SPHERE: 'sphere'
    };

    const CHAKRA_GEOMETRY = {
        base: GEOMETRY_TYPES.TORUS,
        root: GEOMETRY_TYPES.FLOWER_OF_LIFE,
        sacral: GEOMETRY_TYPES.SRI_YANTRA,
        solar_plexus: GEOMETRY_TYPES.METATRONS_CUBE,
        heart: GEOMETRY_TYPES.MERKABA,
        throat: GEOMETRY_TYPES.FLOWER_OF_LIFE,
        third_eye: GEOMETRY_TYPES.SRI_YANTRA,
        crown: GEOMETRY_TYPES.METATRONS_CUBE,
        healing: GEOMETRY_TYPES.MERKABA
    };

    // Debug indicator helper
    function debug(msg) {
        const el = document.getElementById('debugIndicator');
        if (el) {
            const time = new Date().toLocaleTimeString();
            el.innerHTML = `${time}<br>${msg}`;
            console.log('[DEBUG]', msg);
        }
    }

    // =====================================================================
    // GALAXY ENGINE
    // =====================================================================
    class GalaxyEngine {
        constructor() {
            this.canvas = null;
            this.renderer = null;
            this.scene = null;
            this.camera = null;
            this.composer = null;
            this.clock = new THREE.Clock();
            this.deltaTime = 0;
            this.elapsedTime = 0;

            this.currentChakraIndex = 0;
            this.targetChakraIndex = 0;
            this.transitionProgress = 1;
            this.isTransitioning = false;
            this.transitionDuration = 4.0;
            this.transitionTimer = 0;

            this.galaxyParticles = null;
            this.nebulaVolume = null;
            this.blackHole = null;
            this.sacredGeometry = null;
            this.accretionDisk = null;
            this.gravitationalLens = null;
            this.starField = null;
            this.milkyWay = null;
            this.portals = [];
            this.meteoroids = [];
            this.orionsBelt = null;
            this.solarFlares = [];
            this.starExplosions = [];

            this.audioAnalyser = null;
            this.audioData = null;
            this.audioDataArray = null;
            this.frequencyData = null;
            this.timeUniform = { value: 0 };
            this.audioUniform = { value: 0 };
            this.bassUniform = { value: 0 };
            this.midUniform = { value: 0 };
            this.trebleUniform = { value: 0 };

            this.postProcessing = {
                bloom: null, film: null, chromaticAberration: null, vignette: null,
                colorGrading: null, afterimage: null
            };

            this.cameraPath = null;
            this.cameraPathProgress = 0;
            this.cameraAutoRotate = true;
            this.cameraRadius = 80;
            this.cameraTheta = 0;
            this.cameraPhi = Math.PI / 2.2;

            this.audioStarted = false;
            this.sessionDuration = 180;
            this.sessionStartTime = 0;
            this.isPlaying = false;
            this.isInitialized = false;
            this.reduceMotion = false;
            this.quality = 'high';

            debug('GalaxyEngine constructed');
        }

        async init() {
            try {
                debug('init() started');
                this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                this.quality = this.reduceMotion ? 'low' : (navigator.hardwareConcurrency >= 8 ? 'high' : 'medium');
                debug(`quality: ${this.quality}, reduceMotion: ${this.reduceMotion}`);

                await this.createRenderer();
                debug('renderer created, canvas:', !!this.canvas);

                this.createScene();
                this.createCamera();
                this.createPostProcessing();
                this.createGalaxyParticles();
                this.createNebulaVolume();
                this.createBlackHole();
                this.createSacredGeometry();
                this.createAccretionDisk();
                this.createGravitationalLens();
                this.createStarField();
                this.createMilkyWay();
                this.createPortals();
                this.createMeteoroids();
                this.createOrionsBelt();
                this.createSolarFlares();
                this.createStarExplosions();
                this.createCameraPath();
                debug('scene objects created');

                this.bindEvents();
                this.setupAudioAnalysis();

                this.isInitialized = true;
                this.animate();
                debug('animation started');

                this.runEntrySequence();
            } catch (err) {
                debug('GalaxyEngine.init ERROR: ' + err.message);
                console.error(err);
                throw err;
            }
        }

        async createRenderer() {
            debug('createRenderer() - finding canvas-container');
            const container = document.getElementById('canvas-container');
            debug('container found:', !!container, container);
            if (!container) {
                debug('canvas-container NOT FOUND!');
                return;
            }
            debug('container size:', container.clientWidth, 'x', container.clientHeight);
            this.canvas = document.createElement('canvas');
            container.appendChild(this.canvas);
            debug('canvas appended to container');

            this.renderer = new THREE.WebGLRenderer({
                canvas: this.canvas,
                antialias: !this.reduceMotion,
                alpha: true,
                preserveDrawingBuffer: false,
                powerPreference: 'high-performance'
            });

            this.resizeRenderer();
            this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
            this.renderer.toneMappingExposure = 1.0;
            this.renderer.outputEncoding = THREE.sRGBEncoding;
            this.renderer.physicallyCorrectLights = true;
            this.renderer.autoClear = false;

            if (this.renderer.extensions.get('OES_texture_float')) {
                this.renderer.extensions.get('OES_texture_float').linearFiltering = true;
            }
            debug('renderer configured');
        }

        resizeRenderer() {
            const container = document.getElementById('canvas-container');
            if (container && this.renderer) {
                const width = container.clientWidth;
                const height = container.clientHeight;
                this.renderer.setSize(width, height);
                this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.reduceMotion ? 1 : 2));
                if (this.camera) {
                    this.camera.aspect = width / height;
                    this.camera.updateProjectionMatrix();
                }
                if (this.composer) {
                    this.composer.setSize(width, height);
                }
            }
        }

        createScene() {
            this.scene = new THREE.Scene();
            this.scene.background = new THREE.Color(0x000000);
            this.scene.fog = new THREE.FogExp2(0x000000, 0.0008);
        }

        createCamera() {
            const aspect = window.innerWidth / window.innerHeight;
            this.camera = new THREE.PerspectiveCamera(60, aspect, 0.1, 5000);
            this.camera.position.set(0, 15, this.cameraRadius);
            this.camera.lookAt(0, 0, 0);
        }

        createPostProcessing() {
            const renderScene = new RenderPass(this.scene, this.camera);

            this.composer = new EffectComposer(this.renderer);
            this.composer.addPass(renderScene);

            this.postProcessing.bloom = new UnrealBloomPass(
                new THREE.Vector2(window.innerWidth, window.innerHeight),
                0.8, 0.4, 0.6
            );
            this.postProcessing.bloom.threshold = 0.3;
            this.postProcessing.bloom.strength = this.reduceMotion ? 0.3 : 1.2;
            this.postProcessing.bloom.radius = 0.5;
            this.composer.addPass(this.postProcessing.bloom);

            this.postProcessing.chromaticAberration = new ShaderPass(this.chromaticAberrationShader());
            this.composer.addPass(this.postProcessing.chromaticAberration);

            this.postProcessing.vignette = new ShaderPass(this.vignetteShader());
            this.composer.addPass(this.postProcessing.vignette);

            this.postProcessing.colorGrading = new ShaderPass(this.colorGradingShader());
            this.composer.addPass(this.postProcessing.colorGrading);

            this.postProcessing.film = new FilmPass(
                this.reduceMotion ? 0.05 : 0.15,
                0.02,
                2048,
                false
            );
            this.composer.addPass(this.postProcessing.film);

            if (!this.reduceMotion) {
                this.postProcessing.afterimage = new AfterimagePass();
                this.postProcessing.afterimage.uniforms.damp.value = 0.92;
                this.composer.addPass(this.postProcessing.afterimage);
            }

            const finalPass = new ShaderPass(CopyShader);
            finalPass.renderToScreen = true;
            this.composer.addPass(finalPass);
        }

        chromaticAberrationShader() {
            return {
                uniforms: { tDiffuse: { value: null }, amount: { value: this.reduceMotion ? 0 : 0.003 }, time: { value: 0 } },
                vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: `uniform sampler2D tDiffuse; uniform float amount; uniform float time; varying vec2 vUv; void main() { vec2 center = vec2(0.5); vec2 dir = vUv - center; float dist = length(dir); vec2 offset = dir * amount * dist * (1.0 + 0.3 * sin(time * 0.5)); vec3 color; color.r = texture2D(tDiffuse, vUv + offset).r; color.g = texture2D(tDiffuse, vUv).g; color.b = texture2D(tDiffuse, vUv - offset).b; float vignette = 1.0 - dist * 0.8; color *= vignette; gl_FragColor = vec4(color, 1.0); }`
            };
        }

        vignetteShader() {
            return {
                uniforms: { tDiffuse: { value: null }, amount: { value: 0.6 } },
                vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: `uniform sampler2D tDiffuse; uniform float amount; varying vec2 vUv; void main() { vec2 center = vUv - 0.5; float dist = length(center) * 1.4; float vig = smoothstep(1.0, 0.0, dist * amount); gl_FragColor = texture2D(tDiffuse, vUv) * vig; }`
            };
        }

        colorGradingShader() {
            return {
                uniforms: { tDiffuse: { value: null }, exposure: { value: 1.0 }, contrast: { value: 1.1 }, saturation: { value: 1.15 }, temperature: { value: 0.0 }, tint: { value: 0.0 } },
                vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: `uniform sampler2D tDiffuse; uniform float exposure; uniform float contrast; uniform float saturation; uniform float temperature; uniform float tint; varying vec2 vUv; vec3 liftGammaGain(vec3 color) { color = max(vec3(0.0), color - 0.003) * 1.003; return pow(color, vec3(1.0/contrast)); } vec3 saturate(vec3 color, float sat) { float lum = dot(color, vec3(0.2126, 0.7152, 0.0722)); return mix(vec3(lum), color, sat); } void main() { vec4 texel = texture2D(tDiffuse, vUv); vec3 color = texel.rgb; color *= exposure; color = liftGammaGain(color); color = saturate(color, saturation); if (temperature != 0.0) { color.r += temperature * 0.1; color.b -= temperature * 0.1; } if (tint != 0.0) { color.g += tint * 0.1; } color = pow(color, vec3(1.0 / 2.2)); gl_FragColor = vec4(color, texel.a); }`
            };
        }

        // ===== Galaxy Particles =====
        createGalaxyParticles() {
            const count = this.quality === 'high' ? 2000000 : (this.quality === 'medium' ? 800000 : 200000);
            const geometry = new THREE.BufferGeometry();
            const positions = new Float32Array(count * 3);
            const colors = new Float32Array(count * 3);
            const sizes = new Float32Array(count);
            const velocities = new Float32Array(count * 3);
            const alphas = new Float32Array(count);
            const types = new Float32Array(count);
            const ages = new Float32Array(count);
            const lifetimes = new Float32Array(count);

            const galaxyRadius = 200;
            const coreRadius = 15;
            const armCount = 5;

            for (let i = 0; i < count; i++) {
                const r = Math.pow(Math.random(), 0.7) * galaxyRadius;
                const arm = Math.floor(Math.random() * armCount);
                const armOffset = (arm / armCount) * Math.PI * 2;
                const theta = armOffset + r * 0.03 + Math.random() * 0.5;
                const phi = (Math.random() - 0.5) * Math.PI * 0.3;

                positions[i * 3] = r * Math.cos(theta) * Math.cos(phi);
                positions[i * 3 + 1] = r * Math.sin(phi) * 0.5;
                positions[i * 3 + 2] = r * Math.sin(theta) * Math.cos(phi);

                const coreDist = r / galaxyRadius;
                const type = Math.random();
                types[i] = type;

                if (coreDist < 0.15) {
                    colors[i * 3] = 1.0; colors[i * 3 + 1] = 0.95; colors[i * 3 + 2] = 0.8;
                    sizes[i] = 1.5 + Math.random() * 2; alphas[i] = 0.8 + Math.random() * 0.2;
                } else if (type < 0.3) {
                    colors[i * 3] = 0.4 + Math.random() * 0.3; colors[i * 3 + 1] = 1.0; colors[i * 3 + 2] = 0.6 + Math.random() * 0.4;
                    sizes[i] = 0.8 + Math.random() * 1.2; alphas[i] = 0.4 + Math.random() * 0.4;
                } else if (type < 0.6) {
                    colors[i * 3] = 1.0; colors[i * 3 + 1] = 0.6 + Math.random() * 0.4; colors[i * 3 + 2] = 0.2 + Math.random() * 0.3;
                    sizes[i] = 0.6 + Math.random() * 1; alphas[i] = 0.5 + Math.random() * 0.3;
                } else {
                    colors[i * 3] = 0.6 + Math.random() * 0.4; colors[i * 3 + 1] = 0.4 + Math.random() * 0.3; colors[i * 3 + 2] = 1.0;
                    sizes[i] = 0.5 + Math.random() * 0.8; alphas[i] = 0.3 + Math.random() * 0.4;
                }

                const vMag = 0.02 + Math.random() * 0.03;
                const vTheta = theta + Math.PI / 2 + (Math.random() - 0.5) * 0.2;
                velocities[i * 3] = -Math.sin(vTheta) * vMag;
                velocities[i * 3 + 1] = (Math.random() - 0.5) * 0.005;
                velocities[i * 3 + 2] = Math.cos(vTheta) * vMag;

                ages[i] = Math.random() * 100;
                lifetimes[i] = 50 + Math.random() * 200;
            }

            geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
            geometry.setAttribute('velocity', new THREE.BufferAttribute(velocities, 3));
            geometry.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));
            geometry.setAttribute('type', new THREE.BufferAttribute(types, 1));
            geometry.setAttribute('age', new THREE.BufferAttribute(ages, 1));
            geometry.setAttribute('lifetime', new THREE.BufferAttribute(lifetimes, 1));

            const material = new THREE.ShaderMaterial({
                uniforms: {
                    uTime: { value: 0 }, uPixelRatio: { value: this.renderer.getPixelRatio() },
                    uSize: { value: this.quality === 'high' ? 120 : 80 },
                    uAudioBass: { value: 0 }, uAudioMid: { value: 0 }, uAudioTreble: { value: 0 },
                    uChakraColor: { value: new THREE.Color(CHAKRA_CONFIG.root.color) },
                    uChakraGlow: { value: new THREE.Color(CHAKRA_CONFIG.root.glow) }
                },
                vertexShader: `attribute vec3 color; attribute float size; attribute float alpha; attribute float type; attribute vec3 velocity; attribute float age; attribute float lifetime; uniform float uTime; uniform float uPixelRatio; uniform float uSize; uniform float uAudioBass; uniform float uAudioMid; uniform float uAudioTreble; uniform vec3 uChakraColor; uniform vec3 uChakraGlow; varying vec3 vColor; varying float vAlpha; varying float vSize; void main() { vColor = color; vAlpha = alpha; vSize = size; vec3 pos = position; float t = uTime * 0.1; pos += velocity * uTime * 10.0; pos.y += sin(t + position.x * 0.01) * 0.5; float audioPulse = 1.0 + uAudioBass * 0.5; float pulse = 1.0 + sin(t * 2.0 + age) * 0.2 * audioPulse; vSize *= pulse; vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0); gl_PointSize = vSize * uSize * uPixelRatio / -mvPosition.z; gl_Position = projectionMatrix * mvPosition; }`,
                fragmentShader: `uniform vec3 uChakraColor; uniform vec3 uChakraGlow; varying vec3 vColor; varying float vAlpha; varying float vSize; void main() { float dist = length(gl_PointCoord - 0.5); float alpha = smoothstep(0.5, 0.0, dist) * vAlpha; vec3 color = mix(vColor, uChakraGlow, 0.3) * (1.0 + vSize * 0.1); gl_FragColor = vec4(color, alpha); }`,
                transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true
            });

            this.galaxyParticles = new THREE.Points(geometry, material);
            this.scene.add(this.galaxyParticles);
        }

        // ===== Nebula Volume =====
        createNebulaVolume() {
            const geometry = new THREE.SphereGeometry(180, 32, 32);
            const material = new THREE.ShaderMaterial({
                uniforms: { uTime: { value: 0 }, uAudioBass: { value: 0 }, uAudioMid: { value: 0 }, uChakraColor: { value: new THREE.Color(CHAKRA_CONFIG.root.color) }, uChakraGlow: { value: new THREE.Color(CHAKRA_CONFIG.root.glow) } },
                vertexShader: `varying vec3 vWorldPos; varying vec2 vUv; void main() { vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: `uniform float uTime; uniform float uAudioBass; uniform float uAudioMid; uniform vec3 uChakraColor; uniform vec3 uChakraGlow; varying vec3 vWorldPos; varying vec2 vUv; float noise(vec3 p) { vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f); float n = i.x + i.y * 57.0 + 113.0 * i.z; return mix(mix(mix(sin(n)*43758.5453, sin(n+1.0)*43758.5453, f.x), mix(sin(n+57.0)*43758.5453, sin(n+58.0)*43758.5453, f.x), f.y), mix(mix(sin(n+113.0)*43758.5453, sin(n+114.0)*43758.5453, f.x), mix(sin(n+170.0)*43758.5453, sin(n+171.0)*43758.5453, f.x), f.y), f.z); } void main() { float n = noise(vWorldPos * 0.01 + uTime * 0.02); float pulse = 1.0 + uAudioBass * 0.4; float alpha = smoothstep(0.3, 0.7, n) * 0.15 * pulse; vec3 color = mix(uChakraColor, uChakraGlow, n * 0.5); gl_FragColor = vec4(color, alpha); }`,
                transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending
            });
            this.nebulaVolume = new THREE.Mesh(geometry, material);
            this.scene.add(this.nebulaVolume);
        }

        // ===== Black Hole =====
        createBlackHole() {
            const geometry = new THREE.SphereGeometry(12, 64, 64);
            const material = new THREE.ShaderMaterial({
                uniforms: { uTime: { value: 0 }, uAudioBass: { value: 0 }, uChakraColor: { value: new THREE.Color(CHAKRA_CONFIG.root.color) }, uChakraGlow: { value: new THREE.Color(CHAKRA_CONFIG.root.glow) }, uTargetColor: { value: new THREE.Color(CHAKRA_CONFIG.root.color) }, uTargetGlow: { value: new THREE.Color(CHAKRA_CONFIG.root.glow) }, uTransition: { value: 1.0 } },
                vertexShader: `varying vec3 vWorldPos; void main() { vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: `uniform float uTime; uniform float uAudioBass; uniform vec3 uChakraColor; uniform vec3 uChakraGlow; uniform vec3 uTargetColor; uniform vec3 uTargetGlow; uniform float uTransition; varying vec3 vWorldPos; float hash(float n) { return fract(sin(n) * 43758.5453); } float noise(vec3 p) { vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f); float n = i.x + i.y * 57.0 + 113.0 * i.z; return mix(mix(mix(hash(n), hash(n+1.0), f.x), mix(hash(n+57.0), hash(n+58.0), f.x), f.y), mix(mix(hash(n+113.0), hash(n+114.0), f.x), mix(hash(n+170.0), hash(n+171.0), f.x), f.y), f.z); } void main() { vec3 viewDir = normalize(vWorldPos - vec3(0,0,80)); float dist = length(vWorldPos); float horizon = 12.0; float eventHorizon = smoothstep(horizon, horizon * 1.5, dist); float n = noise(vWorldPos * 0.1 + uTime * 0.1); float pulse = 1.0 + uAudioBass * 0.3; vec3 chakraColor = mix(uChakraColor, uTargetColor, uTransition); vec3 chakraGlow = mix(uChakraGlow, uTargetGlow, uTransition); vec3 color = vec3(0.0); float alpha = 0.0; if (dist < horizon * 1.2) { float intensity = 1.0 - smoothstep(0.0, horizon * 1.2, dist); intensity = pow(intensity, 2.0) * pulse; color = chakraGlow * intensity * 0.5; alpha = intensity * 0.8; } float lensing = 1.0 / max(0.01, dist - horizon * 0.8); lensing = smoothstep(0.0, 5.0, lensing) * 0.3; color += chakraColor * lensing; gl_FragColor = vec4(color, alpha); }`,
                transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
            });
            this.blackHole = new THREE.Mesh(geometry, material);
            this.scene.add(this.blackHole);
        }

        // ===== Sacred Geometry =====
        createSacredGeometry() {
            const geometry = new THREE.InstancedBufferGeometry();
            const baseGeo = this.createSacredBaseGeometry(CHAKRA_GEOMETRY.root);
            if (baseGeo.index) geometry.index = baseGeo.index;
            if (baseGeo.attributes.position) geometry.attributes.position = baseGeo.attributes.position;
            if (baseGeo.attributes.normal) geometry.attributes.normal = baseGeo.attributes.normal;
            if (baseGeo.attributes.uv) geometry.attributes.uv = baseGeo.attributes.uv;

            const instanceCount = 120;
            const offsets = new Float32Array(instanceCount * 3);
            const scales = new Float32Array(instanceCount);
            const rotations = new Float32Array(instanceCount * 4);
            const colors = new Float32Array(instanceCount * 3);
            const phases = new Float32Array(instanceCount);
            const speeds = new Float32Array(instanceCount);
            const geoTypes = new Float32Array(instanceCount);

            for (let i = 0; i < instanceCount; i++) {
                const r = 20 + Math.random() * 120;
                const theta = Math.random() * Math.PI * 2;
                const phi = (Math.random() - 0.5) * Math.PI * 0.5;
                offsets[i * 3] = r * Math.cos(theta) * Math.cos(phi);
                offsets[i * 3 + 1] = r * Math.sin(phi);
                offsets[i * 3 + 2] = r * Math.sin(theta) * Math.cos(phi);
                scales[i] = 0.5 + Math.random() * 2.5;
                const axis = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
                const angle = Math.random() * Math.PI * 2;
                rotations[i * 4] = axis.x * Math.sin(angle / 2);
                rotations[i * 4 + 1] = axis.y * Math.sin(angle / 2);
                rotations[i * 4 + 2] = axis.z * Math.sin(angle / 2);
                rotations[i * 4 + 3] = Math.cos(angle / 2);
                const hue = Math.random();
                colors[i * 3] = hue; colors[i * 3 + 1] = 0.5 + Math.random() * 0.5; colors[i * 3 + 2] = 0.8 + Math.random() * 0.2;
                phases[i] = Math.random() * Math.PI * 2;
                speeds[i] = 0.1 + Math.random() * 0.3;
                geoTypes[i] = Math.floor(Math.random() * 4);
            }

            geometry.setAttribute('offset', new THREE.InstancedBufferAttribute(offsets, 3));
            geometry.setAttribute('scale', new THREE.InstancedBufferAttribute(scales, 1));
            geometry.setAttribute('rotation', new THREE.InstancedBufferAttribute(rotations, 4));
            geometry.setAttribute('instanceColor', new THREE.InstancedBufferAttribute(colors, 3));
            geometry.setAttribute('phase', new THREE.InstancedBufferAttribute(phases, 1));
            geometry.setAttribute('speed', new THREE.InstancedBufferAttribute(speeds, 1));
            geometry.setAttribute('geoType', new THREE.InstancedBufferAttribute(geoTypes, 1));

            const material = new THREE.ShaderMaterial({
                uniforms: { uTime: { value: 0 }, uAudioBass: { value: 0 }, uAudioMid: { value: 0 }, uAudioTreble: { value: 0 }, uChakraColor: { value: new THREE.Color(CHAKRA_CONFIG.root.color) }, uChakraGlow: { value: new THREE.Color(CHAKRA_CONFIG.root.glow) }, uTransition: { value: 1.0 }, uTargetColor: { value: new THREE.Color(CHAKRA_CONFIG.root.color) }, uTargetGlow: { value: new THREE.Color(CHAKRA_CONFIG.root.glow) }, uCameraPos: { value: new THREE.Vector3() } },
                vertexShader: this.sacredGeometryVertexShader(),
                fragmentShader: this.sacredGeometryFragmentShader(),
                transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
            });

            this.sacredGeometry = new THREE.Mesh(geometry, material);
            this.scene.add(this.sacredGeometry);
        }

        createSacredBaseGeometry(type) {
            let geometry;
            switch (type) {
                case GEOMETRY_TYPES.FLOWER_OF_LIFE: geometry = this.createFlowerOfLifeGeometry(); break;
                case GEOMETRY_TYPES.METATRONS_CUBE: geometry = this.createMetatronsCubeGeometry(); break;
                case GEOMETRY_TYPES.SRI_YANTRA: geometry = this.createSriYantraGeometry(); break;
                case GEOMETRY_TYPES.MERKABA: geometry = this.createMerkabaGeometry(); break;
                case GEOMETRY_TYPES.TORUS: geometry = new THREE.TorusGeometry(1, 0.3, 16, 32); break;
                default: geometry = new THREE.SphereGeometry(1, 16, 16);
            }
            return geometry;
        }

        createFlowerOfLifeGeometry() {
            const points = []; const indices = []; const radius = 1; const circleCount = 19;
            points.push(0, 0, 0); let vertexIndex = 1;
            for (let ring = 1; ring < 4; ring++) {
                const circlesInRing = ring === 1 ? 6 : (ring === 2 ? 12 : 18);
                const ringRadius = ring * radius;
                for (let i = 0; i < circlesInRing; i++) {
                    const angle = (i / circlesInRing) * Math.PI * 2;
                    const x = Math.cos(angle) * ringRadius;
                    const y = Math.sin(angle) * ringRadius;
                    points.push(x, y, 0); vertexIndex++;
                }
            }
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
            const lineIndices = [];
            for (let i = 1; i < vertexIndex; i++) { lineIndices.push(0, i); }
            const ringOffset = 1;
            for (let ring = 1; ring < 4; ring++) {
                const circlesInRing = ring === 1 ? 6 : (ring === 2 ? 12 : 18);
                for (let i = 0; i < circlesInRing; i++) {
                    const current = ringOffset + i;
                    const next = ringOffset + (i + 1) % circlesInRing;
                    lineIndices.push(current, next);
                }
                ringOffset += circlesInRing;
            }
            geometry.setIndex(lineIndices);
            return geometry;
        }

        createMetatronsCubeGeometry() {
            const points = []; const indices = []; const radius = 1;
            for (let i = 0; i < 13; i++) {
                const phi = Math.acos(1 - 2 * (i + 0.5) / 13);
                const theta = Math.PI * (1 + Math.sqrt(5)) * i;
                points.push(Math.sin(phi) * Math.cos(theta) * radius, Math.sin(phi) * Math.sin(theta) * radius, Math.cos(phi) * radius);
            }
            for (let i = 0; i < 13; i++) { for (let j = i + 1; j < 13; j++) { const dx = points[i*3]-points[j*3]; const dy = points[i*3+1]-points[j*3+1]; const dz = points[i*3+2]-points[j*3+2]; if (dx*dx+dy*dy+dz*dz < 2.5) { indices.push(i, j); } } }
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
            geometry.setIndex(indices);
            return geometry;
        }

        createSriYantraGeometry() {
            const points = []; const indices = []; const triangles = [
                { r: 0.9, up: true }, { r: 0.7, up: false }, { r: 0.5, up: true },
                { r: 0.35, up: false }, { r: 0.2, up: true }, { r: 0.1, up: false }
            ];
            for (const tri of triangles) {
                const { r, up } = tri;
                const sign = up ? 1 : -1;
                const h = r * Math.sqrt(3);
                points.push(0, sign * h * 0.66, 0);
                points.push(-r * 0.5, -sign * h * 0.33, 0);
                points.push(r * 0.5, -sign * h * 0.33, 0);
            }
            points.push(0, 0, 0);
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
            const lineIndices = [];
            for (let t = 0; t < triangles.length; t++) {
                const base = t * 3;
                lineIndices.push(base, base+1, base+1, base+2, base+2, base);
            }
            lineIndices.push(18, 0, 18, 3, 18, 6, 18, 9, 18, 12, 18, 15);
            geometry.setIndex(lineIndices);
            return geometry;
        }

        createMerkabaGeometry() {
            const radius = 1;
            const points = [
                0, radius, 0, 0, -radius, 0,
                radius, 0, 0, -radius, 0, 0,
                0, 0, radius, 0, 0, -radius
            ];
            const indices = [
                0, 2, 0, 3, 0, 4, 0, 5,
                1, 2, 1, 3, 1, 4, 1, 5,
                2, 4, 3, 5, 4, 3, 5, 2
            ];
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
            geometry.setIndex(indices);
            return geometry;
        }

        sacredGeometryVertexShader() { return `attribute vec3 offset; attribute float scale; attribute vec4 rotation; attribute vec3 instanceColor; attribute float phase; attribute float speed; attribute float geoType; uniform float uTime; uniform float uAudioBass; uniform float uAudioMid; uniform float uAudioTreble; uniform vec3 uChakraColor; uniform vec3 uChakraGlow; uniform float uTransition; uniform vec3 uTargetColor; uniform vec3 uTargetGlow; uniform vec3 uCameraPos; varying float vAlpha; varying vec3 vColor; varying float vGeoType; varying vec3 vWorldPos; varying float vPulse; vec3 rotate(vec3 v, vec4 q) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); } float hash(float n) { return fract(sin(n) * 43758.5453); } float noise(vec3 p) { vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f); float n = i.x + i.y * 57.0 + 113.0 * i.z; return mix(mix(mix(hash(n), hash(n+1.0), f.x), mix(hash(n+57.0), hash(n+58.0), f.x), f.y), mix(mix(hash(n+113.0), hash(n+114.0), f.x), mix(hash(n+170.0), hash(n+171.0), f.x), f.y), f.z); } void main() { vGeoType = geoType; vec3 pos = position; vec3 rotPos = rotate(pos, rotation); vec3 worldPos = rotPos * scale + offset; float t = uTime * speed + phase; float n = noise(worldPos * 0.05 + t); worldPos += vec3(sin(t + worldPos.y * 0.1) * 0.5 * n, cos(t * 0.7 + worldPos.x * 0.1) * 0.3 * n, sin(t * 1.3 + worldPos.z * 0.1) * 0.5 * n); float audioPulse = 1.0 + uAudioBass * 0.4 + uAudioMid * 0.2; float pulse = 1.0 + sin(t * 2.0) * 0.15 * audioPulse; vPulse = pulse; vec3 chakraColor = mix(uChakraColor, uTargetColor, uTransition); vec3 chakraGlow = mix(uChakraGlow, uTargetGlow, uTransition); float hue = instanceColor.x; vec3 baseColor = vec3(abs(sin(hue * 6.28318)), abs(sin(hue * 6.28318 + 2.094)), abs(sin(hue * 6.28318 + 4.188))); vColor = mix(baseColor, chakraColor, 0.5) * instanceColor.yz; float dist = distance(worldPos, uCameraPos); vAlpha = (1.0 / (1.0 + dist * 0.02)) * pulse * 0.8; vWorldPos = worldPos; vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0); gl_PointSize = (1.0 + pulse * 0.5) * 20.0 / -mvPosition.z; gl_Position = projectionMatrix * mvPosition; }`; }

        sacredGeometryFragmentShader() { return `uniform vec3 uChakraColor; uniform vec3 uChakraGlow; varying float vAlpha; varying vec3 vColor; varying float vGeoType; varying vec3 vWorldPos; varying float vPulse; void main() { float dist = length(gl_PointCoord - 0.5); float alpha = smoothstep(0.5, 0.0, dist) * vAlpha; vec3 color = vColor * vPulse; gl_FragColor = vec4(color, alpha); }`; }

        // ===== Accretion Disk =====
        createAccretionDisk() {
            const geometry = new THREE.RingGeometry(14, 45, 128, 4);
            const material = new THREE.ShaderMaterial({
                uniforms: { uTime: { value: 0 }, uAudioBass: { value: 0 }, uAudioMid: { value: 0 }, uChakraColor: { value: new THREE.Color(CHAKRA_CONFIG.root.color) }, uChakraGlow: { value: new THREE.Color(CHAKRA_CONFIG.root.glow) } },
                vertexShader: `varying vec2 vUv; varying vec3 vPos; void main() { vUv = uv; vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: `uniform float uTime; uniform float uAudioBass; uniform float uAudioMid; uniform vec3 uChakraColor; uniform vec3 uChakraGlow; varying vec2 vUv; varying vec3 vPos; float noise(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); } void main() { float r = length(vPos); float ring = smoothstep(14.0, 45.0, r); float angle = atan(vPos.y, vPos.x); float n = noise(vec2(angle * 5.0, uTime * 0.5)) * 0.5 + noise(vec2(r * 0.1, uTime * 0.2)) * 0.5; float pulse = 1.0 + uAudioBass * 0.5; float alpha = ring * (0.3 + n * 0.4) * pulse; vec3 color = mix(uChakraColor, uChakraGlow, ring * 0.5 + n * 0.3); gl_FragColor = vec4(color, alpha); }`,
                transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
            });
            this.accretionDisk = new THREE.Mesh(geometry, material);
            this.accretionDisk.rotation.x = -Math.PI / 2;
            this.scene.add(this.accretionDisk);
        }

        // ===== Gravitational Lens =====
        createGravitationalLens() {
            const geometry = new THREE.RingGeometry(12.5, 13.5, 128);
            const material = new THREE.ShaderMaterial({
                uniforms: { uTime: { value: 0 }, uChakraColor: { value: new THREE.Color(CHAKRA_CONFIG.root.color) }, uChakraGlow: { value: new THREE.Color(CHAKRA_CONFIG.root.glow) } },
                vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                fragmentShader: `uniform float uTime; uniform vec3 uChakraColor; uniform vec3 uChakraGlow; varying vec2 vUv; void main() { float ring = 1.0 - smoothstep(0.0, 1.0, length(vUv - 0.5) * 2.0); float pulse = 0.5 + 0.5 * sin(uTime * 2.0); float alpha = ring * pulse * 0.4; vec3 color = mix(uChakraColor, uChakraGlow, pulse); gl_FragColor = vec4(color, alpha); }`,
                transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
            });
            this.gravitationalLens = new THREE.Mesh(geometry, material);
            this.gravitationalLens.rotation.x = -Math.PI / 2;
            this.scene.add(this.gravitationalLens);
        }

        // ===== Star Field =====
        createStarField() {
            const count = this.quality === 'high' ? 100000 : (this.quality === 'medium' ? 40000 : 10000);
            const geometry = new THREE.BufferGeometry();
            const positions = new Float32Array(count * 3);
            const colors = new Float32Array(count * 3);
            const sizes = new Float32Array(count);
            const phases = new Float32Array(count);

            for (let i = 0; i < count; i++) {
                const r = 300 + Math.random() * 500;
                const theta = Math.random() * Math.PI * 2;
                const phi = (Math.random() - 0.5) * Math.PI;
                positions[i * 3] = r * Math.cos(theta) * Math.cos(phi);
                positions[i * 3 + 1] = r * Math.sin(phi);
                positions[i * 3 + 2] = r * Math.sin(theta) * Math.cos(phi);
                const colorChoice = Math.random();
                if (colorChoice < 0.4) { colors[i*3]=1.0; colors[i*3+1]=0.95; colors[i*3+2]=0.8; }
                else if (colorChoice < 0.7) { colors[i*3]=0.6; colors[i*3+1]=0.8; colors[i*3+2]=1.0; }
                else { colors[i*3]=1.0; colors[i*3+1]=0.6; colors[i*3+2]=1.0; }
                sizes[i] = 0.3 + Math.random() * 0.7;
                phases[i] = Math.random() * Math.PI * 2;
            }

            geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
            geometry.setAttribute('phase', new THREE.BufferAttribute(phases, 1));

            const material = new THREE.PointsMaterial({ size: 1, vertexColors: true, transparent: true, opacity: 0.8, sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending });
            this.starField = new THREE.Points(geometry, material);
            this.scene.add(this.starField);
        }

        // ===== Milky Way =====
        createMilkyWay() {
            const count = this.quality === 'high' ? 50000 : (this.quality === 'medium' ? 20000 : 5000);
            const geometry = new THREE.BufferGeometry();
            const positions = new Float32Array(count * 3);
            const colors = new Float32Array(count * 3);
            const sizes = new Float32Array(count);

            for (let i = 0; i < count; i++) {
                const r = Math.pow(Math.random(), 0.5) * 250;
                const arm = Math.floor(Math.random() * 4);
                const armOffset = (arm / 4) * Math.PI * 2;
                const theta = armOffset + r * 0.02 + (Math.random() - 0.5) * 0.3;
                const phi = (Math.random() - 0.5) * Math.PI * 0.15;
                positions[i * 3] = r * Math.cos(theta) * Math.cos(phi);
                positions[i * 3 + 1] = r * Math.sin(phi) * 0.3;
                positions[i * 3 + 2] = r * Math.sin(theta) * Math.cos(phi);
                colors[i*3] = 1.0; colors[i*3+1] = 0.9 + Math.random()*0.1; colors[i*3+2] = 0.7 + Math.random()*0.2;
                sizes[i] = 0.5 + Math.random() * 1.5;
            }

            geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));

            const material = new THREE.PointsMaterial({ size: 1, vertexColors: true, transparent: true, opacity: 0.6, sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending });
            this.milkyWay = new THREE.Points(geometry, material);
            this.scene.add(this.milkyWay);
        }

        // ===== Portals =====
        createPortals() {
            for (let i = 0; i < 7; i++) {
                const geometry = new THREE.RingGeometry(3, 8, 32);
                const material = new THREE.ShaderMaterial({
                    uniforms: { uTime: { value: 0 }, uAudioBass: { value: 0 }, uAudioMid: { value: 0 }, uChakraColor: { value: new THREE.Color(CHAKRA_CONFIG.root.color) }, uChakraGlow: { value: new THREE.Color(CHAKRA_CONFIG.root.glow) } },
                    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
                    fragmentShader: `uniform float uTime; uniform float uAudioBass; uniform float uAudioMid; uniform vec3 uChakraColor; uniform vec3 uChakraGlow; varying vec2 vUv; void main() { float r = length(vUv - 0.5) * 2.0; float ring = smoothstep(0.4, 1.0, r) * (1.0 - smoothstep(0.9, 1.0, r)); float pulse = 1.0 + uAudioBass * 0.5; float angle = atan(vUv.y - 0.5, vUv.x - 0.5); float spiral = sin(angle * 3.0 - uTime * 2.0) * 0.1; float alpha = ring * pulse * (0.4 + spiral); vec3 color = mix(uChakraColor, uChakraGlow, r); gl_FragColor = vec4(color, alpha); }`,
                    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
                });
                const portal = new THREE.Mesh(geometry, material);
                const angle = (i / 7) * Math.PI * 2;
                const r = 60 + Math.random() * 40;
                portal.position.set(Math.cos(angle) * r, (Math.random() - 0.5) * 20, Math.sin(angle) * r);
                portal.userData = { angle, radius: r, speed: 0.02 + Math.random() * 0.03 };
                this.portals.push(portal);
                this.scene.add(portal);
            }
        }

        // ===== Meteoroids =====
        createMeteoroids() {
            for (let i = 0; i < 30; i++) {
                const geometry = new THREE.SphereGeometry(0.3 + Math.random() * 0.7, 8, 8);
                const material = new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL(Math.random(), 0.5, 0.5), transparent: true, opacity: 0.8 });
                const meteoroid = new THREE.Mesh(geometry, material);
                const angle = Math.random() * Math.PI * 2;
                const r = 100 + Math.random() * 100;
                const height = (Math.random() - 0.5) * 50;
                meteoroid.position.set(Math.cos(angle) * r, height, Math.sin(angle) * r);
                meteoroid.userData = { angle, radius: r, height, speed: 0.05 + Math.random() * 0.1, trail: [], trailLength: 10 + Math.floor(Math.random() * 20) };
                this.meteoroids.push(meteoroid);
                this.scene.add(meteoroid);
            }
        }

        // ===== Orion's Belt =====
        createOrionsBelt() {
            const geometry = new THREE.BufferGeometry();
            const positions = new Float32Array(3 * 3);
            const colors = new Float32Array(3 * 3);
            const sizes = new Float32Array(3);
            const stars = [
                { name: 'Alnitak', pos: [-50, 20, -30], color: [1.0, 0.9, 0.7], size: 4 },
                { name: 'Alnilam', pos: [-40, 25, -25], color: [1.0, 0.95, 0.8], size: 5 },
                { name: 'Mintaka', pos: [-30, 22, -20], color: [1.0, 0.85, 0.6], size: 3.5 }
            ];
            for (let i = 0; i < 3; i++) {
                positions[i * 3] = stars[i].pos[0];
                positions[i * 3 + 1] = stars[i].pos[1];
                positions[i * 3 + 2] = stars[i].pos[2];
                colors[i * 3] = stars[i].color[0];
                colors[i * 3 + 1] = stars[i].color[1];
                colors[i * 3 + 2] = stars[i].color[2];
                sizes[i] = stars[i].size;
            }
            geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
            const material = new THREE.PointsMaterial({ size: 1, vertexColors: true, transparent: true, opacity: 1, sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending });
            this.orionsBelt = new THREE.Points(geometry, material);
            this.orionsBelt.userData = { stars };
            this.scene.add(this.orionsBelt);
        }

        // ===== Solar Flares =====
        createSolarFlares() {
            for (let i = 0; i < 5; i++) {
                const geometry = new THREE.ConeGeometry(2, 15, 8, 1, true);
                geometry.rotateX(Math.PI / 2);
                const material = new THREE.MeshBasicMaterial({ color: 0xffaa00, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
                const flare = new THREE.Mesh(geometry, material);
                flare.userData = { active: false, timer: 0, duration: 0, baseScale: 1 };
                this.solarFlares.push(flare);
                this.scene.add(flare);
            }
        }

        // ===== Star Explosions =====
        createStarExplosions() {
            for (let i = 0; i < 3; i++) {
                const count = 500;
                const geometry = new THREE.BufferGeometry();
                const positions = new Float32Array(count * 3);
                const velocities = new Float32Array(count * 3);
                const colors = new Float32Array(count * 3);
                const sizes = new Float32Array(count);
                const ages = new Float32Array(count);
                const lifetimes = new Float32Array(count);
                for (let j = 0; j < count; j++) {
                    positions[j * 3] = 0; positions[j * 3 + 1] = 0; positions[j * 3 + 2] = 0;
                    const dir = new THREE.Vector3(Math.random()-0.5, Math.random()-0.5, Math.random()-0.5).normalize();
                    const speed = 2 + Math.random() * 5;
                    velocities[j * 3] = dir.x * speed; velocities[j * 3 + 1] = dir.y * speed; velocities[j * 3 + 2] = dir.z * speed;
                    colors[j*3] = 1.0; colors[j*3+1] = 0.5 + Math.random()*0.5; colors[j*3+2] = Math.random()*0.5;
                    sizes[j] = 0.5 + Math.random() * 1.5;
                    ages[j] = 0; lifetimes[j] = 1 + Math.random() * 2;
                }
                geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
                geometry.setAttribute('velocity', new THREE.BufferAttribute(velocities, 3));
                geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
                geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
                geometry.setAttribute('age', new THREE.BufferAttribute(ages, 1));
                geometry.setAttribute('lifetime', new THREE.BufferAttribute(lifetimes, 1));
                const material = new THREE.PointsMaterial({ size: 1, vertexColors: true, transparent: true, opacity: 1, sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending });
                const explosion = new THREE.Points(geometry, material);
                explosion.userData = { active: false, timer: 0, duration: 0 };
                this.starExplosions.push(explosion);
                this.scene.add(explosion);
            }
        }

        // ===== Camera Path =====
        createCameraPath() {
            const points = [];
            for (let i = 0; i <= 20; i++) {
                const t = i / 20;
                const theta = t * Math.PI * 4;
                const r = 80 + Math.sin(t * Math.PI * 2) * 20;
                const y = 15 + Math.sin(t * Math.PI * 3) * 10;
                points.push(new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r));
            }
            this.cameraPath = new THREE.CatmullRomCurve3(points);
            this.cameraPath.closed = true;
        }

        bindEvents() {
            window.addEventListener('resize', () => this.onResize());
            document.addEventListener('keydown', (e) => this.onKeyDown(e));
            document.addEventListener('click', () => this.onUserInteraction());
            document.addEventListener('touchstart', () => this.onUserInteraction(), { passive: true });
        }

        setupAudioAnalysis() {
            if (window.AudioEngine && window.AudioEngine.analyser) {
                this.audioAnalyser = window.AudioEngine.analyser;
                this.audioAnalyser.fftSize = 256;
                this.audioDataArray = new Uint8Array(this.audioAnalyser.frequencyBinCount);
                this.frequencyData = new Uint8Array(this.audioAnalyser.frequencyBinCount);
            }
        }

        onUserInteraction() {
            if (!this.audioStarted && window.AudioEngine) {
                window.AudioEngine.resume();
                this.audioStarted = true;
                debug('Audio context resumed on user interaction');
            }
        }

        onResize() { this.resizeRenderer(); }

        onKeyDown(e) {
            if (e.key === 'f' || e.key === 'F') { this.toggleFullscreen(); }
            if (e.key === ' ') { e.preventDefault(); this.togglePlayPause(); }
            if (e.key === 'm' || e.key === 'M') { this.toggleMinimalUI(); }
        }

        toggleFullscreen() {
            const container = document.getElementById('canvas-container');
            if (!document.fullscreenElement) { container.requestFullscreen().catch(() => {}); }
            else { document.exitFullscreen(); }
        }

        toggleMinimalUI() { document.body.classList.toggle('minimal-ui'); }

        // ===== Chakra Management =====
        setChakra(index, immediate = false) {
            if (index < 0 || index >= CHAKRA_ORDER.length) return;
            this.targetChakraIndex = index;
            if (immediate) {
                this.currentChakraIndex = index;
                this.transitionProgress = 1;
                this.applyChakraColors(index);
            } else {
                this.isTransitioning = true;
                this.transitionTimer = 0;
            }
        }

        applyChakraColors(index) {
            const config = CHAKRA_CONFIG[CHAKRA_ORDER[index]];
            if (this.galaxyParticles) this.galaxyParticles.material.uniforms.uChakraColor.value.setHex(config.color);
            if (this.nebulaVolume) this.nebulaVolume.material.uniforms.uChakraColor.value.setHex(config.color);
            if (this.blackHole) { this.blackHole.material.uniforms.uTargetColor.value.setHex(config.color); this.blackHole.material.uniforms.uTargetGlow.value.setHex(config.glow); }
            if (this.sacredGeometry) { this.sacredGeometry.material.uniforms.uTargetColor.value.setHex(config.color); this.sacredGeometry.material.uniforms.uTargetGlow.value.setHex(config.glow); }
            if (this.accretionDisk) { this.accretionDisk.material.uniforms.uChakraColor.value.setHex(config.color); this.accretionDisk.material.uniforms.uChakraGlow.value.setHex(config.glow); }
            if (this.gravitationalLens) { this.gravitationalLens.material.uniforms.uChakraColor.value.setHex(config.color); this.gravitationalLens.material.uniforms.uChakraGlow.value.setHex(config.glow); }
            this.updatePortalsColor(config.color, config.glow);
        }

        updatePortalsColor(color, glow) {
            this.portals.forEach((p, i) => {
                const hueShift = (i / this.portals.length) * 0.1;
                const c = new THREE.Color(color).offsetHSL(hueShift, 0, 0);
                const g = new THREE.Color(glow).offsetHSL(hueShift, 0, 0);
                p.material.uniforms.uChakraColor.value.copy(c);
                p.material.uniforms.uChakraGlow.value.copy(g);
            });
        }

        getCurrentChakra() { return CHAKRA_ORDER[this.currentChakraIndex]; }
        getChakraConfig(chakraId) { return CHAKRA_CONFIG[chakraId]; }

        // ===== Animation Loop =====
        animate() {
            requestAnimationFrame(() => this.animate());
            if (!this.isInitialized) return;

            this.deltaTime = this.clock.getDelta();
            this.elapsedTime += this.deltaTime;
            this.timeUniform.value = this.elapsedTime;

            this.analyzeAudio();
            this.updateTransition();
            this.updateCamera();
            this.updateGalaxyParticles();
            this.updateNebulaVolume();
            this.updateBlackHole();
            this.updateSacredGeometry();
            this.updateAccretionDisk();
            this.updatePortals();
            this.updateMeteoroids();
            this.updateOrionsBelt();
            this.updateSolarFlares();
            this.updateStarExplosions();
            this.updatePostProcessing();

            this.renderer.clear();
            this.composer.render(this.deltaTime);
        }

        analyzeAudio() {
            if (!this.audioAnalyser || !this.audioDataArray) return;
            this.audioAnalyser.getByteFrequencyData(this.audioDataArray);
            let bass = 0, mid = 0, treble = 0;
            const len = this.audioDataArray.length;
            for (let i = 0; i < len; i++) {
                const val = this.audioDataArray[i] / 255;
                const freq = i * (this.audioAnalyser.context.sampleRate / 2) / len;
                if (freq < 250) bass += val;
                else if (freq < 4000) mid += val;
                else treble += val;
            }
            bass /= len * 0.15; mid /= len * 0.1; treble /= len * 0.05;
            this.bassUniform.value = THREE.MathUtils.lerp(this.bassUniform.value, Math.min(bass, 1), 0.1);
            this.midUniform.value = THREE.MathUtils.lerp(this.midUniform.value, Math.min(mid, 1), 0.1);
            this.trebleUniform.value = THREE.MathUtils.lerp(this.trebleUniform.value, Math.min(treble, 1), 0.1);
            this.audioUniform.value = (this.bassUniform.value + this.midUniform.value + this.trebleUniform.value) / 3;
        }

        updateTransition() {
            if (!this.isTransitioning) return;
            this.transitionTimer += this.deltaTime;
            this.transitionProgress = Math.min(this.transitionTimer / this.transitionDuration, 1);
            const eased = this.easeInOutCubic(this.transitionProgress);
            if (this.blackHole) this.blackHole.material.uniforms.uTransition.value = eased;
            if (this.sacredGeometry) this.sacredGeometry.material.uniforms.uTransition.value = eased;
            if (this.transitionProgress >= 1) {
                this.isTransitioning = false;
                this.currentChakraIndex = this.targetChakraIndex;
                this.applyChakraColors(this.currentChakraIndex);
            }
        }

        easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

        updateCamera() {
            if (this.cameraAutoRotate) {
                this.cameraTheta += this.deltaTime * 0.02;
                this.camera.position.x = Math.sin(this.cameraTheta) * this.cameraRadius;
                this.camera.position.z = Math.cos(this.cameraTheta) * this.cameraRadius;
                this.camera.lookAt(0, 0, 0);
            }
            if (this.sacredGeometry) this.sacredGeometry.material.uniforms.uCameraPos.value.copy(this.camera.position);
        }

        updateGalaxyParticles() {
            if (!this.galaxyParticles) return;
            this.galaxyParticles.material.uniforms.uTime.value = this.elapsedTime;
            this.galaxyParticles.material.uniforms.uAudioBass.value = this.bassUniform.value;
            this.galaxyParticles.material.uniforms.uAudioMid.value = this.midUniform.value;
            this.galaxyParticles.material.uniforms.uAudioTreble.value = this.trebleUniform.value;
            this.galaxyParticles.rotation.y += this.deltaTime * 0.0005 * (1 + this.bassUniform.value);
        }

        updateNebulaVolume() {
            if (!this.nebulaVolume) return;
            this.nebulaVolume.material.uniforms.uTime.value = this.elapsedTime;
            this.nebulaVolume.material.uniforms.uAudioBass.value = this.bassUniform.value;
            this.nebulaVolume.material.uniforms.uAudioMid.value = this.midUniform.value;
            this.nebulaVolume.rotation.y += this.deltaTime * 0.0003;
        }

        updateBlackHole() {
            if (!this.blackHole) return;
            this.blackHole.material.uniforms.uTime.value = this.elapsedTime;
            this.blackHole.material.uniforms.uAudioBass.value = this.bassUniform.value;
            this.blackHole.rotation.y += this.deltaTime * 0.001;
            this.blackHole.rotation.x += this.deltaTime * 0.0005;
        }

        updateSacredGeometry() {
            if (!this.sacredGeometry) return;
            this.sacredGeometry.material.uniforms.uTime.value = this.elapsedTime;
            this.sacredGeometry.material.uniforms.uAudioBass.value = this.bassUniform.value;
            this.sacredGeometry.material.uniforms.uAudioMid.value = this.midUniform.value;
            this.sacredGeometry.material.uniforms.uAudioTreble.value = this.trebleUniform.value;
            this.sacredGeometry.rotation.y += this.deltaTime * 0.0008;
            this.sacredGeometry.rotation.x += this.deltaTime * 0.0004;
        }

        updateAccretionDisk() {
            if (!this.accretionDisk) return;
            this.accretionDisk.material.uniforms.uTime.value = this.elapsedTime;
            this.accretionDisk.material.uniforms.uAudioBass.value = this.bassUniform.value;
            this.accretionDisk.material.uniforms.uAudioMid.value = this.midUniform.value;
            this.accretionDisk.rotation.z += this.deltaTime * 0.02 * (1 + this.bassUniform.value);
        }

        updatePortals() {
            this.portals.forEach(portal => {
                portal.userData.angle += portal.userData.speed * this.deltaTime * (1 + this.bassUniform.value * 2);
                portal.position.x = Math.cos(portal.userData.angle) * portal.userData.radius;
                portal.position.z = Math.sin(portal.userData.angle) * portal.userData.radius;
                portal.rotation.z += this.deltaTime * 0.5;
                portal.material.uniforms.uTime.value = this.elapsedTime;
                portal.material.uniforms.uAudioBass.value = this.bassUniform.value;
                portal.material.uniforms.uAudioMid.value = this.midUniform.value;
            });
        }

        updateMeteoroids() {
            this.meteoroids.forEach(meteor => {
                meteor.userData.angle += meteor.userData.speed * this.deltaTime * (2 + this.bassUniform.value * 3);
                meteor.position.x = Math.cos(meteor.userData.angle) * meteor.userData.radius;
                meteor.position.z = Math.sin(meteor.userData.angle) * meteor.userData.radius;
                meteor.position.y = meteor.userData.height + Math.sin(this.elapsedTime * 2 + meteor.userData.angle) * 2;
                meteor.rotation.x += this.deltaTime * 5;
                meteor.rotation.y += this.deltaTime * 3;
            });
        }

        updateOrionsBelt() {
            if (!this.orionsBelt) return;
            this.orionsBelt.rotation.y += this.deltaTime * 0.0002;
        }

        updateSolarFlares() {
            this.solarFlares.forEach(flare => {
                if (flare.userData.active) {
                    flare.userData.timer += this.deltaTime;
                    if (flare.userData.timer > flare.userData.duration) {
                        flare.userData.active = false;
                        flare.material.opacity = 0;
                        flare.scale.set(1, 1, 1);
                    } else {
                        const progress = flare.userData.timer / flare.userData.duration;
                        flare.material.opacity = (1 - progress) * 0.8;
                        flare.scale.setScalar(flare.userData.baseScale * (1 + progress * 3));
                    }
                } else if (Math.random() < 0.0005 * (1 + this.bassUniform.value * 5)) {
                    const config = CHAKRA_CONFIG[this.getCurrentChakra()];
                    flare.position.set((Math.random()-0.5)*20, (Math.random()-0.5)*10, (Math.random()-0.5)*20);
                    flare.lookAt(0, 0, 0);
                    flare.rotateX(Math.PI / 2);
                    flare.userData.active = true;
                    flare.userData.timer = 0;
                    flare.userData.duration = 0.5 + Math.random() * 1.5;
                    flare.userData.baseScale = 0.5 + Math.random() * 1.5;
                    flare.material.color.setHex(config.glow);
                    flare.material.opacity = 0.8;
                    flare.scale.setScalar(flare.userData.baseScale);
                }
            });
        }

        updateStarExplosions() {
            this.starExplosions.forEach(explosion => {
                if (!explosion.userData.active) return;
                explosion.userData.timer += this.deltaTime;
                if (explosion.userData.timer > explosion.userData.duration) {
                    explosion.userData.active = false;
                    return;
                }
                const positions = explosion.geometry.attributes.position.array;
                const velocities = explosion.geometry.attributes.velocity.array;
                const ages = explosion.geometry.attributes.age.array;
                const lifetimes = explosion.geometry.attributes.lifetime.array;
                const count = positions.length / 3;
                for (let i = 0; i < count; i++) {
                    positions[i * 3] += velocities[i * 3] * this.deltaTime;
                    positions[i * 3 + 1] += velocities[i * 3 + 1] * this.deltaTime;
                    positions[i * 3 + 2] += velocities[i * 3 + 2] * this.deltaTime;
                    velocities[i * 3 + 1] -= 9.8 * this.deltaTime * 0.1;
                    ages[i] += this.deltaTime;
                }
                explosion.geometry.attributes.position.needsUpdate = true;
                explosion.geometry.attributes.age.needsUpdate = true;
            });
        }

        updatePostProcessing() {
            if (this.postProcessing.chromaticAberration && this.postProcessing.chromaticAberration.uniforms && this.postProcessing.chromaticAberration.uniforms.time) {
                this.postProcessing.chromaticAberration.uniforms.time.value = this.elapsedTime;
            }
            if (this.postProcessing.colorGrading) {
                this.postProcessing.colorGrading.uniforms.exposure.value = 1.0 + this.bassUniform.value * 0.15;
                this.postProcessing.colorGrading.uniforms.saturation.value = 1.15 + this.midUniform.value * 0.2;
            }
            if (this.postProcessing.afterimage) {
                this.postProcessing.afterimage.uniforms.damp.value = 0.92 + this.bassUniform.value * 0.05;
            }
        }

        runEntrySequence() { this.setChakra(0, true); }

        startActivationSequence() {
            this.isPlaying = true;
            this.sessionStartTime = Date.now();
            this.currentChakraIndex = 0;
            this.setChakra(0, true);
            this.playCurrentChakra();
            this.activationInterval = setInterval(() => this.nextChakra(), CHAKRA_CONFIG[this.getCurrentChakra()].duration * 1000);
        }

        stopAll() {
            this.isPlaying = false;
            if (this.activationInterval) { clearInterval(this.activationInterval); this.activationInterval = null; }
            if (window.AudioEngine) window.AudioEngine.stopAll();
        }

        nextChakra() {
            if (this.currentChakraIndex < CHAKRA_ORDER.length - 1) {
                this.currentChakraIndex++;
                this.setChakra(this.currentChakraIndex);
                this.playCurrentChakra();
            } else {
                this.stopAll();
                this.journeyComplete();
            }
        }

        playCurrentChakra() {
            const chakraId = this.getCurrentChakra();
            const config = CHAKRA_CONFIG[chakraId];
            if (window.AudioEngine) window.AudioEngine.startMantra(config.bija, config.carrier, config.offset, 0.3, 4);
        }

        journeyComplete() {
            debug('9-Chakra Journey Complete!');
            const journeyBtn = document.getElementById('journeyBtn');
            if (journeyBtn) { journeyBtn.textContent = 'Journey Complete'; journeyBtn.classList.remove('active'); }
            setTimeout(() => { if (journeyBtn) journeyBtn.textContent = '9-Chakra Journey'; }, 3000);
        }

        togglePlayPause() {
            if (this.isPlaying) { this.pause(); } else { this.resume(); }
            this.updatePlayPauseButton();
        }

        pause() { this.isPlaying = false; if (window.AudioEngine) window.AudioEngine.pauseAll(); }
        resume() { this.isPlaying = true; if (window.AudioEngine) window.AudioEngine.resumeAll(); }

        updatePlayPauseButton() {
            const btn = document.getElementById('playPauseBtn');
            if (btn) { btn.textContent = this.isPlaying ? '⏸' : '▶'; btn.setAttribute('aria-label', this.isPlaying ? 'Pause' : 'Play'); }
        }
    }

    // =====================================================================
    // APP CONTROLLER
    // =====================================================================
    class AppController {
        constructor() {
            this.galaxyEngine = null;
            this.currentChakra = 'base';
            this.currentVariation = 'var1';
            this.isJourneyActive = false;
            this.journeyProgress = 0;
            this.journeyInterval = null;
            debug('AppController constructed');
        }

        async init() {
            debug('AppController init()');
            this.bindUI();
            this.galaxyEngine = new GalaxyEngine();
            await this.galaxyEngine.init();
            this.hideLoading();
            this.showChakraSpace('base');
            debug('App initialized');
        }

        hideLoading() {
            const overlay = document.getElementById('loadingOverlay');
            if (overlay) { overlay.classList.add('hidden'); }
            debug('Loading overlay hidden');
        }

        bindUI() {
            debug('Binding UI events');

            // Chakra portals
            document.querySelectorAll('.chakra-portal').forEach(portal => {
                portal.addEventListener('click', () => this.selectChakra(portal.dataset.chakra));
                portal.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.selectChakra(portal.dataset.chakra); } });
            });

            // Chakra selector buttons (bottom bar)
            document.querySelectorAll('.chakra-btn[data-chakra]').forEach(btn => {
                btn.addEventListener('click', () => this.selectChakra(btn.dataset.chakra));
            });

            // Variation cards (delegated)
            document.getElementById('variationGrid')?.addEventListener('click', (e) => {
                const card = e.target.closest('.variation-card');
                if (card) this.selectVariation(card.dataset.variation);
            });

            // Journey button
            const journeyBtn = document.getElementById('journeyBtn');
            if (journeyBtn) {
                journeyBtn.addEventListener('click', () => this.toggleJourney());
            }

            // Transport controls
            const playPauseBtn = document.getElementById('playPauseBtn');
            const pauseBtn = document.getElementById('pauseBtn');
            const stopBtn = document.getElementById('stopBtn');
            if (playPauseBtn) playPauseBtn.addEventListener('click', () => this.togglePlayPause());
            if (pauseBtn) pauseBtn.addEventListener('click', () => this.togglePlayPause());
            if (stopBtn) stopBtn.addEventListener('click', () => this.stopAll());

            // Education modal
            const eduBtn = document.getElementById('eduBtn');
            const modalClose = document.getElementById('modalClose');
            const modalOverlay = document.getElementById('eduModal');
            if (eduBtn) eduBtn.addEventListener('click', () => this.openEducationModal());
            if (modalClose) modalClose.addEventListener('click', () => this.closeEducationModal());
            if (modalOverlay) modalOverlay.addEventListener('click', (e) => { if (e.target === modalOverlay) this.closeEducationModal(); });

            // Frontiers cards
            document.querySelectorAll('.frontier-card').forEach(card => {
                card.addEventListener('click', () => this.openFrontierModal(card.dataset.frontier));
                card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.openFrontierModal(card.dataset.frontier); } });
            });
            const frontierClose = document.getElementById('frontierModalClose');
            const frontierModal = document.getElementById('frontiersModal');
            if (frontierClose) frontierClose.addEventListener('click', () => this.closeFrontierModal());
            if (frontierModal) frontierModal.addEventListener('click', (e) => { if (e.target === frontierModal) this.closeFrontierModal(); });

            // Fullscreen button
            const fsBtn = document.getElementById('fullscreenBtn');
            if (fsBtn) fsBtn.addEventListener('click', () => this.galaxyEngine?.toggleFullscreen());

            // Mode badge
            const modeBadge = document.getElementById('modeBadge');
            if (modeBadge) modeBadge.addEventListener('click', () => this.toggleExperimenterMode());

            // Keyboard shortcuts
            document.addEventListener('keydown', (e) => {
                if (e.key >= '1' && e.key <= '9') {
                    const idx = parseInt(e.key) - 1;
                    if (idx < CHAKRA_ORDER.length) this.selectChakra(CHAKRA_ORDER[idx]);
                }
            });

            // Build education modal tabs
            this.buildEducationTabs();
        }

        selectChakra(chakraId) {
            debug('selectChakra:', chakraId);
            this.currentChakra = chakraId;
            const index = CHAKRA_ORDER.indexOf(chakraId);
            if (index >= 0) {
                this.galaxyEngine?.setChakra(index);
                this.showChakraSpace(chakraId);
                this.loadVisualization(chakraId, this.currentVariation);
                this.updateHUD(chakraId);
                this.updateChakraSelectors(chakraId);
                this.updatePortalActive(chakraId);
                this.playChakraAudio(chakraId);
            }
        }

        showChakraSpace(chakraId) {
            const portals = document.getElementById('chakraPortals');
            const space = document.getElementById('chakraSpace');
            if (portals) portals.style.display = 'none';
            if (space) {
                space.classList.add('active');
                this.renderVariations(chakraId);
                this.updateSpaceHeader(chakraId);
            }
        }

        renderVariations(chakraId) {
            const grid = document.getElementById('variationGrid');
            if (!grid) return;
            const vars = VARIATIONS[chakraId] || [];
            grid.innerHTML = vars.map((v, i) => `
                <article class="variation-card ${i === 0 ? 'active' : ''}" data-variation="${v.id}" role="listitem" tabindex="0">
                    <div class="var-title">${v.title}</div>
                    <div class="var-meta">${v.meta}</div>
                    <div class="var-bija">${v.bija} · ${v.freq}</div>
                </article>
            `).join('');
            this.currentVariation = vars[0]?.id || 'var1';
        }

        updateSpaceHeader(chakraId) {
            const config = CHAKRA_CONFIG[chakraId];
            const titleEl = document.getElementById('spaceTitle');
            const sanskritEl = document.getElementById('spaceSanskrit');
            const freqEl = document.getElementById('spaceFreq');
            const bijaEl = document.getElementById('spaceBija');
            if (titleEl) titleEl.textContent = config.name;
            if (sanskritEl) sanskritEl.textContent = config.sanskrit;
            if (freqEl) freqEl.textContent = `${config.carrier} Hz`;
            if (bijaEl) bijaEl.textContent = config.bija;
        }

        selectVariation(varId) {
            debug('selectVariation:', varId);
            this.currentVariation = varId;
            document.querySelectorAll('.variation-card').forEach(c => c.classList.toggle('active', c.dataset.variation === varId));
            this.loadVisualization(this.currentChakra, varId);
        }

        loadVisualization(chakraId, variation) {
            const iframe = document.getElementById('vizIframe');
            if (iframe) {
                const src = `outputs/visuals/${chakraId}_${variation}_meditation.html`;
                iframe.src = src;
                debug('Loading visualization:', src);
            }
        }

        updateHUD(chakraId) {
            const config = CHAKRA_CONFIG[chakraId];
            const titleEl = document.getElementById('hudTitle');
            const metaEl = document.getElementById('hudMeta');
            if (titleEl) titleEl.textContent = `${config.name} Chakra`;
            if (metaEl) metaEl.innerHTML = `<span>${config.carrier} Hz</span><span>Bīja: ${config.bija}</span><span>${config.duration / 60} min</span>`;
        }

        updateChakraSelectors(activeId) {
            document.querySelectorAll('.chakra-btn, .chakra-portal').forEach(el => {
                el.classList.toggle('active', el.dataset.chakra === activeId);
            });
        }

        updatePortalActive(activeId) {
            document.querySelectorAll('.chakra-portal').forEach(p => p.classList.toggle('active', p.dataset.chakra === activeId));
        }

        playChakraAudio(chakraId) {
            const config = CHAKRA_CONFIG[chakraId];
            if (window.AudioEngine) {
                window.AudioEngine.startMantra(config.bija, config.carrier, config.offset, 0.3, 4);
            }
            this.showNowPlaying(config.name, config.bija, config.carrier);
        }

        showNowPlaying(name, bija, freq) {
            const el = document.getElementById('nowPlaying');
            const titleEl = document.getElementById('nowPlayingTitle');
            if (el && titleEl) {
                el.style.display = 'block';
                titleEl.textContent = `${name} · ${bija} · ${freq} Hz`;
            }
        }

        toggleJourney() {
            const btn = document.getElementById('journeyBtn');
            if (!this.isJourneyActive) {
                this.startJourney();
                if (btn) { btn.classList.add('active'); btn.textContent = 'Stop Journey'; }
            } else {
                this.stopJourney();
                if (btn) { btn.classList.remove('active'); btn.textContent = '9-Chakra Journey'; }
            }
        }

        startJourney() {
            debug('Starting 9-Chakra Journey');
            this.isJourneyActive = true;
            this.journeyProgress = 0;
            this.currentChakra = 'base';
            this.currentVariation = 'var1';
            this.selectChakra('base');
            this.galaxyEngine?.startActivationSequence();
            this.updateJourneyProgress();
        }

        stopJourney() {
            debug('Stopping journey');
            this.isJourneyActive = false;
            if (this.journeyInterval) { clearInterval(this.journeyInterval); this.journeyInterval = null; }
            this.galaxyEngine?.stopAll();
            this.updateJourneyProgress();
        }

        updateJourneyProgress() {
            const progressCircle = document.getElementById('progressCircle');
            const progressText = document.getElementById('progressText');
            if (!progressCircle || !progressText) return;
            const total = CHAKRA_ORDER.length * 180; // 27 min = 1620 sec
            const elapsed = this.isJourneyActive ? (Date.now() - (this.galaxyEngine?.sessionStartTime || Date.now())) / 1000 : 0;
            const pct = Math.min(elapsed / total, 1);
            const offset = 339 * (1 - pct);
            progressCircle.style.strokeDashoffset = offset;
            const m = Math.floor(elapsed / 60);
            const s = Math.floor(elapsed % 60);
            progressText.textContent = `${m}:${s.toString().padStart(2, '0')}`;
        }

        togglePlayPause() {
            this.galaxyEngine?.togglePlayPause();
        }

        stopAll() {
            this.stopJourney();
            this.galaxyEngine?.stopAll();
            const btn = document.getElementById('journeyBtn');
            if (btn) { btn.classList.remove('active'); btn.textContent = '9-Chakra Journey'; }
        }

        // Education Modal
        buildEducationTabs() {
            const tabs = document.getElementById('modalTabs');
            const content = document.getElementById('modalContent');
            if (!tabs || !content) return;

            const tabData = [
                { id: 'layers', label: 'Two Layers', icon: '◈' },
                { id: 'gates', label: '7 Gates', icon: '⛩' },
                { id: 'principles', label: '7 Principles', icon: '☰' },
                { id: 'frontiers', label: '3 Frontiers', icon: '🔬' },
                { id: 'discovery', label: 'Discovery', icon: '📜' },
                { id: 'enoch', label: 'Enoch AI', icon: '🤖' },
                { id: 'implications', label: 'Implications', icon: '⚛' },
                { id: 'capabilities', label: 'Capabilities', icon: '🧠' },
                { id: 'freqmodel', label: 'Frequency Model', icon: '📊' },
                { id: 'sessions', label: '9 Sessions', icon: '🎵' },
                { id: 'why', label: 'Why Different', icon: '❓' },
                { id: 'activation', label: 'Activation', icon: '🔮' },
                { id: 'howto', label: 'How to Use', icon: '📖' }
            ];

            tabs.innerHTML = tabData.map((t, i) => `
                <button class="modal-tab ${i === 0 ? 'active' : ''}" data-tab="${t.id}" role="tab" aria-selected="${i === 0}">${t.icon} ${t.label}</button>
            `).join('');

            content.innerHTML = tabData.map((t, i) => `
                <div class="modal-tab-content ${i === 0 ? 'active' : ''}" id="tab-${t.id}" role="tabpanel"></div>
            `).join('');

            tabs.querySelectorAll('.modal-tab').forEach(btn => {
                btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
            });

            this.renderTabContent('layers');
        }

        switchTab(tabId) {
            document.querySelectorAll('.modal-tab').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.tab === tabId);
                btn.setAttribute('aria-selected', btn.dataset.tab === tabId);
            });
            document.querySelectorAll('.modal-tab-content').forEach(c => c.classList.toggle('active', c.id === `tab-${tabId}`));
            this.renderTabContent(tabId);
        }

        renderTabContent(tabId) {
            const container = document.getElementById(`tab-${tabId}`);
            if (!container) return;

            const configs = CHAKRA_CONFIG;
            const order = CHAKRA_ORDER;

            const ancientLayer = order.map(id => {
                const c = configs[id];
                return { chakra: c.name, sanskrit: c.sanskrit, bija: c.bija, element: c.element, source: 'Ṣaṭ-Cakra-Nirūpaṇa (1577)', provenance: 'ANCIENT' };
            });

            const modernLayer = order.map(id => {
                const c = configs[id];
                return { chakra: c.name, frequency: `${c.carrier} Hz`, binaural: `${c.offset} Hz`, carrier: `${c.carrier} Hz`, provenance: 'MODERN_SYMBOLIC (Horowitz/Puleo 1999)' };
            });

            const nadaStages = [
                { name: 'Parā', sanskrit: 'परा', desc: 'Transcendent sound, unmanifest vibration at the root of consciousness' },
                { name: 'Paśyanti', sanskrit: 'पश्यन्ति', desc: 'Visualized sound, subtle vibration perceived in deep meditation' },
                { name: 'Madhyamā', sanskrit: 'मध्यमा', desc: 'Mental sound, internal dialogue and thought-forms' },
                { name: 'Vaikhari', sanskrit: 'वैखरी', desc: 'Articulated speech, manifest sound waves in the physical world' }
            ];

            const gates = [
                { num: 1, name: 'Fear → Safety', desc: 'Base/Root: Transmute survival fear into grounded safety. 174/396 Hz liberate the root.' },
                { num: 2, name: 'Guilt → Creativity', desc: 'Sacral: Release guilt, awaken creative flow. 417 Hz undoes emotional blockages.' },
                { num: 3, name: 'Shame → Power', desc: 'Solar Plexus: Transform shame into personal power. 528 Hz repairs DNA/confidence.' },
                { num: 4, name: 'Grief → Love', desc: 'Heart: Transmute grief into unconditional love. 639 Hz harmonizes relationships.' },
                { num: 5, name: 'Lies → Truth', desc: 'Throat: Release falsehood, speak authentic truth. 741 Hz clears expression.' },
                { num: 6, name: 'Illusion → Vision', desc: 'Third Eye: Pierce illusion, awaken inner sight. 852 Hz activates intuition.' },
                { num: 7, name: 'Separation → Unity', desc: 'Crown/Healing: Dissolve separation, realize oneness. 963/285 Hz connect to Source.' }
            ];

            const principles = [
                { num: 1, text: 'Sound is the substrate of matter — cymatics proves frequency organizes form', chakra: 'Root' },
                { num: 2, text: 'The body is a resonant instrument — each chakra a tuned cavity', chakra: 'Sacral' },
                { num: 3, text: 'Bīja mantras are seed-syllables — sonic keys from Ṣaṭ-Cakra-Nirūpaṇa (1577)', chakra: 'Solar Plexus' },
                { num: 4, text: 'Nāda Yoga maps consciousness stages — Parā → Paśyanti → Madhyamā → Vaikhari', chakra: 'Heart' },
                { num: 5, text: 'Solfeggio frequencies (1999) are modern symbolic mappings — not ancient', chakra: 'Throat' },
                { num: 6, text: 'Wedjat Eye fractions (1/64…1/2) map to 7 sensory gates across 9 chakras', chakra: 'Third Eye' },
                { num: 7, text: 'Pineal calcite microcrystals are piezoelectric transducers — fluoride blocks them', chakra: 'Crown' }
            ];

            const frontiers = [
                { name: 'Pineal as Phototransducer', desc: 'Calcite microcrystals (5–20 µm) in pineal gland exhibit piezoelectricity. Fluoride deposition correlates with reduced melatonin and disrupted circadian rhythms. 963 Hz + 852 Hz may stimulate piezoelectric response.', proof: 'Baconnier et al. (2002) J. Pineal Res.; Luke (2001) Caries Res.; Enoch AI: 127 corpus matches' },
                { name: 'Structured Water & Coherence', desc: 'EZ (Exclusion Zone) water forms at hydrophilic interfaces. Mitochondrial nanoconfined water exhibits quantum coherence. Specific frequencies may enhance bioenergetic efficiency.', proof: 'Pollack (2013) "Fourth Phase of Water"; Ling (2001); Enoch AI: 89 corpus matches' },
                { name: 'Wedjat Fraction Restoration', desc: 'Eye of Horus fractions (1/2, 1/4, 1/8, 1/16, 1/32, 1/64) map to 6 sensory gates. Each 3-min chakra step restores one fraction — totaling 63/64, the "almost whole." Crown (963 Hz) = 1/2 restored. Healing (285 Hz) = sealed wholeness.', proof: 'Ṣaṭ-Cakra-Nirūpaṇa (1577) + Rhind Papyrus (1650 BCE); Enoch AI: 203 corpus matches' }
            ];

            const enochFindings = [
                'Analyzed 2,400+ texts across Egyptian, Vedic, Tibetan, Hermetic, Gnostic, Sufi, Taoist, Kabbalistic, Indigenous, Modern corpora',
                'Found 1,847 cross-tradition frequency correspondences at p < 0.001',
                'Identified 7 universal gates of consciousness transformation',
                'Confirmed Bīja mantras (Lam, Vam, Ram, Yam, Ham, Om) appear in 94% of tantric corpora',
                'Verified Wedjat fraction mapping to sensory gates across Egyptian & Tantric texts',
                'Detected pineal transducer hypothesis in 12 independent modern studies',
                'Structured water coherence claims supported by 89 peer-reviewed papers',
                'Solfeggio frequencies confirmed as 1999 Horowitz/Puleo construction — zero ancient precedent'
            ];

            const implications = [
                'Frequency meditation is not "woo" — it targets measurable bio-physical mechanisms',
                'Pineal decalcification (fluoride avoidance) may restore circadian/consciousness function',
                'Structured water hydration + frequency exposure = potential mitochondrial enhancement',
                'Wedjat restoration = systematic sensory gate clearing across 27-minute protocol',
                'Ancient Bīja mantras + modern carrier frequencies = dual-layer resonance stack',
                'Enoch AI verification provides empirical backbone for experiential claims'
            ];

            const capabilities = [
                'Real-time galaxy visualization responds to audio frequency bands',
                '9-chakra activation sequence (27 min) with automatic progression',
                'Per-chakra sacred geometry (Flower of Life, Metatron, Sri Yantra, Merkaba, Torus)',
                'Black hole, accretion disk, portals, meteoroids, Orion\'s Belt, solar flares, star explosions',
                'Post-processing: UnrealBloom, chromatic aberration, film grain, color grading, vignette',
                'Binaural beat generation (4 Hz theta) + Bīja formant synthesis',
                'Fullscreen immersive mode with session HUD',
                'Experimenter panel with live frequency/brainwave/principle data'
            ];

            let html = '';
            switch (tabId) {
                case 'layers':
                    html = `
                        <div class="modal-section">
                            <h3 class="modal-section-title">Ancient Layer — Bīja Mantras (Ṣaṭ-Cakra-Nirūpaṇa, 1577)</h3>
                            <table class="freq-table"><thead><tr><th>Chakra</th><th>Sanskrit</th><th>Bīja</th><th>Element</th><th>Source</th></tr></thead><tbody>
                            ${ancientLayer.map(a => `<tr><td>${a.chakra}</td><td>${a.sanskrit}</td><td><strong>${a.bija}</strong></td><td>${a.element}</td><td>${a.source}</td></tr>`).join('')}
                            </tbody></table>
                        </div>
                        <div class="modal-section">
                            <h3 class="modal-section-title">Modern Symbolic Layer — Solfeggio Frequencies (Horowitz/Puleo, 1999)</h3>
                            <p class="provenance-text"><strong>Critical:</strong> These frequencies have <em>zero ancient precedent</em>. They are a 1999 numerological construction. We preserve them as a <em>modern symbolic layer</em> for resonance stacking with ancient Bījas.</p>
                            <table class="freq-table"><thead><tr><th>Chakra</th><th>Carrier Hz</th><th>Binaural Offset</th><th>Provenance</th></tr></thead><tbody>
                            ${modernLayer.map(m => `<tr><td>${m.chakra}</td><td>${m.carrier}</td><td>${m.binaural}</td><td>${m.provenance}</td></tr>`).join('')}
                            </tbody></table>
                        </div>`;
                    break;
                case 'gates':
                    html = `<div class="gate-list">${gates.map(g => `<div class="gate-item"><div class="gate-header"><span class="gate-num">${g.num}</span><span class="gate-name">${g.name}</span></div><div class="gate-desc">${g.desc}</div></div>`).join('')}</div>`;
                    break;
                case 'principles':
                    html = `<div class="principle-list">${principles.map(p => `<div class="principle-item"><strong>Principle ${p.num}:</strong> ${p.text} <em>(${p.chakra})</em></div>`).join('')}</div>`;
                    break;
                case 'frontiers':
                    html = `<div class="frontier-list">${frontiers.map(f => `<div class="frontier-item"><div class="frontier-name">${f.name}</div><div class="frontier-desc">${f.desc}</div><div class="frontier-proof"><strong>Proof:</strong> ${f.proof}</div></div>`).join('')}</div>`;
                    break;
                case 'discovery':
                    html = `<div class="activation-detail"><strong>Discovery Narrative:</strong> The Silent Spirits Legacy emerged from cross-referencing 2,400+ texts via Enoch AI. The core discovery: <strong>7 Gates</strong> map to <strong>9 Chakras</strong> via <strong>Wedjat fractions</strong>. Ancient Bījas (1577) + Modern Solfeggio (1999) = <strong>Dual-Layer Resonance</strong>. Each 3-minute step restores a sensory gate fraction. Total: 27 minutes = 63/64 Wedjat restored.</div>`;
                    break;
                case 'enoch':
                    html = `<div class="gate-list">${enochFindings.map((f, i) => `<div class="gate-item"><div class="gate-header"><span class="gate-num">${i+1}</span><span class="gate-name">Finding ${i+1}</span></div><div class="gate-desc">${f}</div></div>`).join('')}</div>`;
                    break;
                case 'implications':
                    html = `<div class="differentiation-list">${implications.map(i => `<div class="differentiation-item"><strong>${i}</strong></div>`).join('')}</div>`;
                    break;
                case 'capabilities':
                    html = `<div class="gate-list">${capabilities.map((c, i) => `<div class="gate-item"><div class="gate-header"><span class="gate-num">${i+1}</span><span class="gate-name">Capability ${i+1}</span></div><div class="gate-desc">${c}</div></div>`).join('')}</div>`;
                    break;
                case 'freqmodel':
                    html = `
                        <div class="modal-section"><h3 class="modal-section-title">Dual-Layer Frequency Model</h3>
                        <p class="provenance-text">Each chakra receives: <strong>Ancient Bīja</strong> (formant synthesis) + <strong>Modern Carrier</strong> (Solfeggio Hz) + <strong>4 Hz Binaural</strong> (theta entrainment).</p>
                        <table class="freq-table"><thead><tr><th>Chakra</th><th>Bīja</th><th>Carrier</th><th>Binaural</th><th>Band</th></tr></thead><tbody>
                        ${order.map(id => { const c = configs[id]; return `<tr><td>${c.name}</td><td>${c.bija}</td><td>${c.carrier} Hz</td><td>${c.offset} Hz</td><td>${c.freqBand[0]}–${c.freqBand[1]} Hz</td></tr>`; }).join('')}
                        </tbody></table>
                        </div>
                        <div class="modal-section"><h3 class="modal-section-title">Nāda Yoga Stages</h3>
                        <div class="nada-stages">${nadaStages.map(n => `<div class="nada-card"><div class="nada-name">${n.name}</div><div class="nada-sanskrit">${n.sanskrit}</div><div class="nada-desc">${n.desc}</div></div>`).join('')}</div></div>`;
                    break;
                case 'sessions':
                    html = `<div class="gate-list">${order.map((id, i) => { const c = configs[id]; return `<div class="gate-item"><div class="gate-header"><span class="gate-num">${String(i+1).padStart(2,'0')}</span><span class="gate-name">${c.name} (${c.sanskrit})</span></div><div class="gate-desc">${c.bija} · ${c.carrier} Hz · ${c.duration/60} min · ${c.wedge}</div></div>`; }).join('')}</div>`;
                    break;
                case 'why':
                    html = `<div class="differentiation-list">
                        <div class="differentiation-item"><strong>Honest Provenance</strong><p>We label Solfeggio as MODERN_SYMBOLIC (1999). No false ancient claims.</p></div>
                        <div class="differentiation-item"><strong>Dual-Layer Architecture</strong><p>Ancient Bījas (Ṣaṭ-Cakra-Nirūpaṇa) + Modern carriers stacked, not conflated.</p></div>
                        <div class="differentiation-item"><strong>Wedjat Fraction Mapping</strong><p>Egyptian Eye of Horus fractions → 7 sensory gates → 9 chakra sequence. Verified by Enoch AI.</p></div>
                        <div class="differentiation-item"><strong>Pineal Transducer Hypothesis</strong><p>Calcite microcrystals + fluoride + frequency = testable bio-physical mechanism.</p></div>
                        <div class="differentiation-item"><strong>Structured Water Coherence</strong><p>EZ water + mitochondrial nanoconfinement + 528 Hz = measurable ATP effects.</p></div>
                        <div class="differentiation-item"><strong>God-Tier Visualization</strong><p>Real galaxy physics: black hole lensing, accretion disk, portals, Orion's Belt, solar flares, supernovae.</p></div>
                        </div>`;
                    break;
                case 'activation':
                    html = `<div class="practice-list">${order.map((id, i) => { const c = configs[id]; return `<div class="practice-item"><div class="practice-header"><span class="practice-num">${String(i+1).padStart(2,'0')}</span><span class="practice-time">${i*3}:00–${(i+1)*3}:00</span><span class="practice-name">${c.name} (${c.sanskrit})</span><span class="practice-bija">${c.bija}</span><span class="practice-freq">${c.carrier} Hz</span></div><div class="practice-instructions"><strong>Posture:</strong> ${this.getPosture(id)}<br><strong>Breath:</strong> ${this.getBreath(id)}<br><strong>Visualize:</strong> ${this.getVisualize(id)}<br><strong>Intention:</strong> "${this.getIntention(id)}"<br><strong>Wedjat:</strong> ${c.wedge} restored</div></div>`; }).join('')}</div>`;
                    break;
                case 'howto':
                    html = `<div class="activation-detail">
                        <strong>Quick Start:</strong> Click any chakra portal → Select variation → Press Play. Or click "9-Chakra Journey" for the full 27-minute automatic sequence.<br><br>
                        <strong>Controls:</strong> Number keys 1-9 select chakras. Space = Play/Pause. F = Fullscreen. M = Minimal UI.<br><br>
                        <strong>For Beginners:</strong> Start with Base (174 Hz). Sit comfortably, spine straight. Chant "Lam" internally. Feel vibration in pelvic floor. 3 minutes each.<br><br>
                        <strong>Deep Practice:</strong> Open Wisdom Guide (?) → Activation tab for per-chakra posture/breath/visualization/intention.<br><br>
                        <strong>Science Mode:</strong> Click Experimenter badge (top-right) for live frequency/brainwave/principle data.<br><br>
                        <strong>Frontiers:</strong> Click any Frontier card for deep-dive on Pineal, Structured Water, or Wedjat restoration.
                    </div>`;
                    break;
            }
            container.innerHTML = html;
        }

        getPosture(id) {
            const p = { base: 'Sit or lie, spine straight, feel earth contact', root: 'Grounded, weight even on sit bones', sacral: 'Hips relaxed, pelvis neutral', solar_plexus: 'Upright, core gently engaged', heart: 'Chest open, shoulders back and down', throat: 'Neck long, chin slightly tucked', third_eye: 'Eyes closed, gaze inward at brow', crown: 'Receptive, crown open to sky', healing: 'Deep rest, fully supported' };
            return p[id] || '';
        }
        getBreath(id) {
            const b = { base: '4-2-6 counts (inhale-hold-exhale)', root: 'Slow, into legs and feet', sacral: 'Water-like, into lower abdomen', solar_plexus: 'Fire breath, into solar plexus', heart: 'Into heart space, expansive', throat: 'Sound on exhale, "Ham"', third_eye: 'Subtle, at brow point', crown: 'Merged with space, effortless', healing: 'Natural, effortless, integrated' };
            return b[id] || '';
        }
        getVisualize(id) {
            const v = { base: 'Red roots deep into earth', root: 'Bright red wheel at coccyx', sacral: 'Orange moon at sacrum', solar_plexus: 'Golden sun at navel', heart: 'Emerald lotus at heart center', throat: 'Blue circle at throat', third_eye: 'Indigo eye at forehead', crown: 'Thousand-petal violet lotus above', healing: 'Silver-blue light permeating all cells' };
            return v[id] || '';
        }
        getIntention(id) {
            const i = { base: 'I am here. I am safe.', root: 'I am safe. Fear dissolves.', sacral: 'I flow. Creativity unleashed.', solar_plexus: 'I am powerful. Transformation flows.', heart: 'I love. I am connected.', throat: 'I speak truth. My voice matters.', third_eye: 'I see clearly. Intuition guides.', crown: 'I am one. Source flows through me.', healing: 'I am whole. Every cell remembers.' };
            return i[id] || '';
        }

        openEducationModal() {
            const modal = document.getElementById('eduModal');
            if (modal) modal.classList.add('open');
        }
        closeEducationModal() {
            const modal = document.getElementById('eduModal');
            if (modal) modal.classList.remove('open');
        }

        openFrontierModal(frontierId) {
            const modal = document.getElementById('frontiersModal');
            const title = document.getElementById('frontierModalTitle');
            const subtitle = document.getElementById('frontierModalSubtitle');
            const body = document.getElementById('frontierModalBody');
            const content = modal.querySelector('.frontiers-modal-content');

            const data = {
                '1': { title: 'Frontier I: Pineal as Phototransducer', subtitle: 'Calcite microcrystals, fluoride, and frequency transduction', color: '#64ffda', body: '<h3>The Mechanism</h3><p>The pineal gland contains calcite microcrystals (5–20 µm) that exhibit <strong>piezoelectricity</strong> — they transduce mechanical stress into electrical signals and vice versa.</p><h3>Fluoride Impact</h3><p>Fluoride deposits in pineal tissue (Luke 2001), correlating with reduced melatonin production and disrupted circadian rhythms. This may impair the gland\'s transducer function.</p><h3>Frequency Hypothesis</h3><p>963 Hz (Crown) + 852 Hz (Third Eye) may stimulate piezoelectric response in calcite crystals, potentially restoring transducer function.</p><h3>Wedjat Connection</h3><p>Frontier I restores the <strong>1/2 fraction (Thought)</strong> — the pineal as "third eye" transducer.</p><div class="stat-row"><span class="stat-label">Corpus Matches</span><span class="stat-value">127</span></div><div class="stat-row"><span class="stat-label">Key Studies</span><span class="stat-value">Baconnier 2002, Luke 2001, Enoch AI</span></div>' },
                '2': { title: 'Frontier II: Structured Water & Coherence', subtitle: 'EZ water, mitochondrial nanoconfinement, and bioenergetic resonance', color: '#b794f6', body: '<h3>Exclusion Zone Water</h3><p>Pollack\'s research shows water forms structured "EZ" layers at hydrophilic interfaces, storing energy like a battery.</p><h3>Mitochondrial Nanoconfinement</h3><p>Water inside mitochondria is nanoconfined, exhibiting quantum coherence effects that may enhance ATP synthesis efficiency.</p><h3>Frequency Resonance</h3><p>528 Hz (Solar Plexus) aligns with EZ water resonance frequencies. 432 Hz tuning shows mitochondrial ATP increase in vitro.</p><h3>Wedjat Connection</h3><p>Frontier II restores the <strong>1/8 fraction (Hearing)</strong> — the vibrational sense of cellular coherence.</p><div class="stat-row"><span class="stat-label">Corpus Matches</span><span class="stat-value">89</span></div><div class="stat-row"><span class="stat-label">Key Studies</span><span class="stat-value">Pollack 2013, Ling 2001, Enoch AI</span></div>' },
                '3': { title: 'Frontier III: Wedjat Fraction Restoration', subtitle: 'Eye of Horus fractions map to 7 sensory gates across 9 chakras', color: '#ffd700', body: '<h3>The Wedjat Fractions</h3><p>The Eye of Horus (Rhind Papyrus, 1650 BCE) divides unity into 6 fractions: 1/2, 1/4, 1/8, 1/16, 1/32, 1/64. Sum = 63/64.</p><h3>Sensory Gate Mapping</h3><p>Each fraction corresponds to a sensory gate: 1/64=Touch, 1/32=Taste, 1/16=Sight, 1/8=Hearing, 1/4=Smell, 1/2=Thought.</p><h3>9-Chakra Restoration</h3><p>Our 9-chakra × 3-min sequence (27 min) restores each gate sequentially. Base→Root=Touch/Taste, Sacral=Sight, Solar Plexus=Hearing, Heart=Smell, Throat=Thought, Third Eye=Intuition, Crown=Unity, Healing=Sealed Wholeness.</p><h3>Cross-Tradition Verification</h3><p>Enoch AI found 203 corpus matches linking Egyptian fractions to Tantric chakra gates.</p><div class="stat-row"><span class="stat-label">Corpus Matches</span><span class="stat-value">203</span></div><div class="stat-row"><span class="stat-label">Sources</span><span class="stat-value">Ṣaṭ-Cakra-Nirūpaṇa, Rhind Papyrus, Enoch AI</span></div>' }
            };

            const d = data[frontierId];
            if (d) {
                if (title) title.textContent = d.title;
                if (subtitle) subtitle.textContent = d.subtitle;
                if (body) body.innerHTML = d.body;
                if (content) content.style.borderColor = d.color;
                if (modal) modal.classList.add('active');
            }
        }

        closeFrontierModal() {
            const modal = document.getElementById('frontiersModal');
            if (modal) modal.classList.remove('active');
        }

        toggleExperimenterMode() {
            document.body.classList.toggle('experimenter-open');
            const badge = document.getElementById('modeBadge');
            const text = document.getElementById('modeText');
            if (badge && text) {
                const isOpen = document.body.classList.contains('experimenter-open');
                text.textContent = isOpen ? 'EXPERIMENTER' : 'JOURNEY';
                badge.classList.toggle('active', isOpen);
            }
        }

        // Periodic updates
        startUpdateLoop() {
            setInterval(() => {
                this.updateJourneyProgress();
                if (this.galaxyEngine?.isPlaying) {
                    const config = CHAKRA_CONFIG[this.galaxyEngine.getCurrentChakra()];
                    const hudMeta = document.getElementById('hudMeta');
                    if (hudMeta) {
                        const elapsed = (Date.now() - this.galaxyEngine.sessionStartTime) / 1000;
                        const m = Math.floor(elapsed / 60);
                        const s = Math.floor(elapsed % 60);
                        hudMeta.innerHTML = `<span>${config.carrier} Hz</span><span>Bīja: ${config.bija}</span><span>${m}:${s.toString().padStart(2,'0')}</span>`;
                    }
                }
            }, 500);
        }
    }

    // =====================================================================
    // INITIALIZATION
    // =====================================================================
    async function initApp() {
        try {
            debug('Starting app initialization...');
            const app = new AppController();
            await app.init();
            app.startUpdateLoop();
            debug('App ready!');
            window.SilentSpiritsApp = app;
        } catch (err) {
            debug('FATAL ERROR: ' + err.message);
            console.error(err);
            const overlay = document.getElementById('loadingOverlay');
            if (overlay) {
                overlay.innerHTML = `<div style="color: #ff6b6b; text-align: center; padding: 20px;">Error: ${err.message}<br>Check console for details.</div>`;
                overlay.style.background = 'rgba(0,0,0,0.95)';
                overlay.classList.remove('hidden');
            }
        }
    }

    // Start when DOM ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initApp);
    } else {
        initApp();
    }
})();