#!/usr/bin/env python3
"""
Generate visualization JSON and HTML renderer files from master_manifest.json
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
MANIFEST = ROOT / "meditation-app/outputs/master_manifest.json"
VIZ_DIR = ROOT / "meditation-app/outputs/visuals"

VIZ_DIR.mkdir(parents=True, exist_ok=True)

with open(MANIFEST, 'r', encoding='utf-8') as f:
    manifest = json.load(f)

# Three.js galaxy visualization template
def make_visualization_json(chakra_id, chakra_data):
    """Create a galaxy-themed Three.js visualization JSON"""
    return {
        "type": "galaxy_meditation",
        "chakra": chakra_id,
        "chakra_name": chakra_data["chakra_name"],
        "sanskrit": chakra_data["sanskrit"],
        "bija": chakra_data["ancient_layer"]["bija"],
        "color": chakra_data["color"],
        "duration_seconds": chakra_data["duration_seconds"],
        "nada_stage": chakra_data["nada_stage"],
        "galaxy_config": {
            "background": {
                "type": "milky_way",
                "star_count": 5000,
                "nebula_opacity": 0.3,
                "color_palette": [chakra_data["color"], "#1a1a2e", "#16213e", "#0f3460"]
            },
            "black_hole": {
                "enabled": True,
                "position": [0, 0, -100],
                "mass": 1000,
                "accretion_disk_color": chakra_data["color"],
                "event_horizon_radius": 15
            },
            "meteoroids": {
                "enabled": True,
                "count": 200,
                "size_range": [0.1, 2.0],
                "speed_range": [0.5, 3.0],
                "color": chakra_data["color"]
            },
            "orions_belt": {
                "enabled": True,
                "stars": [
                    {"name": "Alnitak", "position": [-50, 20, -200], "color": "#ffffff"},
                    {"name": "Alnilam", "position": [0, 25, -210], "color": "#ffffff"},
                    {"name": "Mintaka", "position": [50, 20, -200], "color": "#ffffff"}
                ]
            },
            "solar_flares": {
                "enabled": True,
                "frequency": 0.5,
                "intensity_range": [0.3, 1.0],
                "color": chakra_data["color"]
            },
            "portals": {
                "enabled": True,
                "count": 3,
                "positions": [
                    [-100, 0, -50],
                    [100, 0, -50],
                    [0, 100, -50]
                ],
                "color": chakra_data["color"],
                "pulse_rate": 1.0
            },
            "star_explosions": {
                "enabled": True,
                "probability": 0.02,
                "max_particles": 500,
                "color": chakra_data["color"]
            }
        },
        "camera": {
            "initial_position": [0, 0, 50],
            "target": [0, 0, 0],
            "auto_rotate": True,
            "rotate_speed": 0.02
        },
        "audio_reactivity": {
            "enabled": True,
            "analyser_fft_size": 256,
            "frequency_bands": {
                "low": [0, 10],
                "mid": [10, 50],
                "high": [50, 128]
            }
        }
    }

def make_html_renderer(chakra_id, chakra_data, viz_json_filename):
    """Create an HTML renderer with Three.js"""
    bija = chakra_data["ancient_layer"]["bija"]
    sanskrit = chakra_data["sanskrit"]
    color = chakra_data["color"]
    chakra_name = chakra_data["chakra_name"]
    duration = chakra_data["duration_seconds"]
    
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{chakra_name} — {bija} Meditation</title>
    <style>
        * {{ margin: 0; padding: 0; box-sizing: border-box; }}
        body {{ 
            background: #000; 
            overflow: hidden; 
            font-family: 'Segoe UI', system-ui, sans-serif;
            color: #fff;
        }}
        #canvas-container {{ width: 100vw; height: 100vh; position: relative; }}
        #ui-overlay {{
            position: absolute;
            top: 20px;
            left: 20px;
            z-index: 10;
            pointer-events: none;
        }}
        .chakra-title {{
            font-size: 2.5rem;
            font-weight: 300;
            letter-spacing: 0.1em;
            text-shadow: 0 0 30px {color}, 0 0 60px {color};
            margin-bottom: 0.5rem;
        }}
        .bija-mantra {{
            font-size: 4rem;
            font-weight: 700;
            letter-spacing: 0.05em;
            text-shadow: 0 0 40px {color}, 0 0 80px {color};
            font-family: 'Noto Serif', Georgia, serif;
        }}
        .sanskrit {{
            font-size: 1.2rem;
            opacity: 0.8;
            font-style: italic;
            margin-top: 0.5rem;
        }}
        .timer {{
            position: absolute;
            top: 20px;
            right: 20px;
            font-size: 2rem;
            font-variant-numeric: tabular-nums;
            text-shadow: 0 0 20px {color};
            z-index: 10;
        }}
        .fullscreen-hint {{
            position: absolute;
            bottom: 20px;
            left: 50%;
            transform: translateX(-50%);
            font-size: 0.9rem;
            opacity: 0.6;
            animation: pulse 2s infinite;
        }}
        @keyframes pulse {{ 0%, 100% {{ opacity: 0.4; }} 50% {{ opacity: 0.8; }} }}
        .provenance-badge {{
            position: absolute;
            bottom: 60px;
            left: 20px;
            background: rgba(0,0,0,0.7);
            padding: 8px 16px;
            border-radius: 20px;
            font-size: 0.75rem;
            border: 1px solid {color};
        }}
    </style>
</head>
<body>
    <div id="canvas-container"></div>
    <div id="ui-overlay">
        <div class="chakra-title">{chakra_name}</div>
        <div class="bija-mantra">{bija}</div>
        <div class="sanskrit">{sanskrit} · {chakra_data["ancient_layer"]["source_text"]}</div>
    </div>
    <div class="timer" id="timer">00:00</div>
    <div class="fullscreen-hint">Press F for fullscreen · ESC to exit</div>
    <div class="provenance-badge">ANCIENT: Bīja from Ṣaṭ-Cakra-Nirūpaṇa (1577) | MODERN_SYMBOLIC: Hz carrier from Horowitz & Puleo (1999)</div>

    <script type="importmap">
    {{
        "imports": {{
            "three": "https://unpkg.com/three@0.160.0/build/three.module.js",
            "three/addons/": "https://unpkg.com/three@0.160.0/examples/jsm/"
        }}
    }}
    </script>
    <script type="module">
        import * as THREE from 'three';
        import {{ OrbitControls }} from 'three/addons/controls/OrbitControls.js';
        import {{ EffectComposer }} from 'three/addons/postprocessing/EffectComposer.js';
        import {{ RenderPass }} from 'three/addons/postprocessing/RenderPass.js';
        import {{ UnrealBloomPass }} from 'three/addons/postprocessing/UnrealBloomPass.js';

        let vizConfig = null;
        let audioContext = null;
        let analyser = null;
        let dataArray = null;
        let startTime = Date.now();
        let animationId = null;

        // Load visualization config
        async function loadConfig() {{
            const response = await fetch('{viz_json_filename}');
            vizConfig = await response.json();
            init();
        }}

        function init() {{
            // Scene
            const scene = new THREE.Scene();
            scene.background = new THREE.Color(0x000000);

            // Camera
            const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 2000);
            camera.position.set(...vizConfig.camera.initial_position);

            // Renderer
            const renderer = new THREE.WebGLRenderer({{ antialias: true, alpha: true }});
            renderer.setSize(window.innerWidth, window.innerHeight);
            renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
            document.getElementById('canvas-container').appendChild(renderer.domElement);

            // Controls
            const controls = new OrbitControls(camera, renderer.domElement);
            controls.enableDamping = true;
            controls.dampingFactor = 0.05;
            controls.autoRotate = vizConfig.camera.auto_rotate;
            controls.autoRotateSpeed = vizConfig.camera.rotate_speed;

            // Post-processing
            const composer = new EffectComposer(renderer);
            composer.addPass(new RenderPass(scene, camera));
            const bloomPass = new UnrealBloomPass(
                new THREE.Vector2(window.innerWidth, window.innerHeight),
                1.5, 0.4, 0.85
            );
            composer.addPass(bloomPass);

            // Galaxy elements
            createGalaxy(scene);
            createBlackHole(scene);
            createMeteoroids(scene);
            createOrionsBelt(scene);
            createPortals(scene);

            // Animation loop
            function animate() {{
                animationId = requestAnimationFrame(animate);
                
                const elapsed = (Date.now() - startTime) / 1000;
                updateTimer(elapsed);
                
                // Audio reactivity
                if (analyser && dataArray) {{
                    analyser.getByteFrequencyData(dataArray);
                    updateAudioReactivity(scene, dataArray);
                }}

                // Auto-rotate camera
                if (vizConfig.camera.auto_rotate) {{
                    const target = new THREE.Vector3(...vizConfig.camera.target);
                    camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), vizConfig.camera.rotate_speed * 0.01);
                    camera.lookAt(target);
                }}

                controls.update();
                composer.render();
            }}

            // Timer
            function updateTimer(elapsed) {{
                const mins = Math.floor(elapsed / 60);
                const secs = Math.floor(elapsed % 60);
                document.getElementById('timer').textContent = 
                    `${{mins.toString().padStart(2, '0')}}:${{secs.toString().padStart(2, '0')}}`;
            }}

            // Audio reactivity
            function updateAudioReactivity(scene, dataArray) {{
                const low = dataArray.slice(...vizConfig.audio_reactivity.frequency_bands.low).reduce((a,b)=>a+b,0) / 10;
                const mid = dataArray.slice(...vizConfig.audio_reactivity.frequency_bands.mid).reduce((a,b)=>a+b,0) / 40;
                const high = dataArray.slice(...vizConfig.audio_reactivity.frequency_bands.high).reduce((a,b)=>a+b,0) / 78;
                
                // Pulse black hole accretion disk
                const blackHole = scene.getObjectByName('blackHole');
                if (blackHole) {{
                    blackHole.scale.setScalar(1 + low * 0.01);
                    blackHole.material.uniforms.uTime.value = elapsed;
                }}
                
                // Pulse portals
                scene.traverse(obj => {{
                    if (obj.name === 'portal') {{
                        obj.scale.setScalar(1 + mid * 0.005);
                        obj.material.uniforms.uTime.value = elapsed;
                    }}
                }});
                
                // Meteoroid speed
                scene.traverse(obj => {{
                    if (obj.name === 'meteoroid') {{
                        obj.userData.speed = obj.userData.baseSpeed * (1 + high * 0.01);
                    }}
                }});
            }}

            // Galaxy background (Milky Way stars)
            function createGalaxy(scene) {{
                const config = vizConfig.galaxy_config.background;
                const geometry = new THREE.BufferGeometry();
                const positions = new Float32Array(config.star_count * 3);
                const colors = new Float32Array(config.star_count * 3);
                const sizes = new Float32Array(config.star_count);
                
                const colorPalette = config.color_palette.map(c => new THREE.Color(c));
                
                for (let i = 0; i < config.star_count; i++) {{
                    // Spiral galaxy distribution
                    const radius = Math.random() * 500;
                    const angle = Math.random() * Math.PI * 2;
                    const spiralArm = Math.floor(Math.random() * 4) * Math.PI / 2;
                    const armOffset = radius * 0.01;
                    
                    positions[i * 3] = (radius * Math.cos(angle + spiralArm + armOffset)) + (Math.random() - 0.5) * 50;
                    positions[i * 3 + 1] = (Math.random() - 0.5) * 100;
                    positions[i * 3 + 2] = (radius * Math.sin(angle + spiralArm + armOffset)) + (Math.random() - 0.5) * 50;
                    
                    const color = colorPalette[Math.floor(Math.random() * colorPalette.length)];
                    colors[i * 3] = color.r;
                    colors[i * 3 + 1] = color.g;
                    colors[i * 3 + 2] = color.b;
                    
                    sizes[i] = Math.random() * 3 + 0.5;
                }}
                
                geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
                geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
                geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
                
                const material = new THREE.PointsMaterial({{
                    size: 2,
                    vertexColors: true,
                    transparent: true,
                    opacity: config.nebula_opacity,
                    sizeAttenuation: true,
                    depthWrite: false
                }});
                
                const galaxy = new THREE.Points(geometry, material);
                galaxy.name = 'galaxy';
                scene.add(galaxy);
            }}

            // Black hole with accretion disk
            function createBlackHole(scene) {{
                const config = vizConfig.galaxy_config.black_hole;
                if (!config.enabled) return;
                
                // Event horizon
                const horizonGeometry = new THREE.SphereGeometry(config.event_horizon_radius, 64, 64);
                const horizonMaterial = new THREE.MeshBasicMaterial({{
                    color: 0x000000,
                    transparent: true,
                    opacity: 1.0,
                    side: THREE.DoubleSide
                }});
                const horizon = new THREE.Mesh(horizonGeometry, horizonMaterial);
                horizon.position.set(...config.position);
                scene.add(horizon);
                
                // Accretion disk
                const diskGeometry = new THREE.RingGeometry(config.event_horizon_radius * 1.5, config.event_horizon_radius * 5, 128, 8);
                const diskMaterial = new THREE.ShaderMaterial({{
                    uniforms: {{
                        uColor: {{ value: new THREE.Color(config.accretion_disk_color) }},
                        uTime: {{ value: 0 }},
                        uInnerRadius: {{ value: config.event_horizon_radius * 1.5 }},
                        uOuterRadius: {{ value: config.event_horizon_radius * 5 }}
                    }},
                    vertexShader: `
                        varying float vRadius;
                        void main() {{
                            vRadius = length(position.xy);
                            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                        }}
                    `,
                    fragmentShader: `
                        uniform vec3 uColor;
                        uniform float uTime;
                        uniform float uInnerRadius;
                        uniform float uOuterRadius;
                        varying float vRadius;
                        void main() {{
                            float normalized = (vRadius - uInnerRadius) / (uOuterRadius - uInnerRadius);
                            float spiral = sin(10.0 * normalized - uTime * 2.0) * 0.5 + 0.5;
                            float alpha = smoothstep(0.0, 0.1, normalized) * smoothstep(1.0, 0.9, normalized) * spiral;
                            gl_FragColor = vec4(uColor, alpha * 0.8);
                        }}
                    `,
                    transparent: true,
                    side: THREE.DoubleSide,
                    depthWrite: false
                }});
                const disk = new THREE.Mesh(diskGeometry, diskMaterial);
                disk.position.set(...config.position);
                disk.rotation.x = -Math.PI / 2;
                disk.name = 'blackHole';
                scene.add(disk);
            }}

            // Meteoroids
            function createMeteoroids(scene) {{
                const config = vizConfig.galaxy_config.meteoroids;
                if (!config.enabled) return;
                
                const geometry = new THREE.IcosahedronGeometry(1, 0);
                const material = new THREE.MeshBasicMaterial({{
                    color: new THREE.Color(config.color),
                    transparent: true,
                    opacity: 0.8
                }});
                
                for (let i = 0; i < config.count; i++) {{
                    const size = config.size_range[0] + Math.random() * (config.size_range[1] - config.size_range[0]);
                    const mesh = new THREE.Mesh(geometry, material);
                    mesh.scale.setScalar(size);
                    
                    // Random orbit
                    const radius = 50 + Math.random() * 200;
                    const angle = Math.random() * Math.PI * 2;
                    const height = (Math.random() - 0.5) * 100;
                    
                    mesh.position.set(
                        radius * Math.cos(angle),
                        height,
                        radius * Math.sin(angle)
                    );
                    
                    mesh.name = 'meteoroid';
                    mesh.userData = {{
                        radius: radius,
                        angle: angle,
                        height: height,
                        baseSpeed: config.speed_range[0] + Math.random() * (config.speed_range[1] - config.speed_range[0]),
                        speed: config.speed_range[0] + Math.random() * (config.speed_range[1] - config.speed_range[0]),
                        direction: Math.random() > 0.5 ? 1 : -1
                    }};
                    scene.add(mesh);
                }}
            }}

            // Orion's Belt
            function createOrionsBelt(scene) {{
                const config = vizConfig.galaxy_config.orions_belt;
                if (!config.enabled) return;
                
                config.stars.forEach(star => {{
                    const geometry = new THREE.SphereGeometry(3, 32, 32);
                    const material = new THREE.MeshBasicMaterial({{
                        color: new THREE.Color(star.color),
                        transparent: true,
                        opacity: 1.0
                    }});
                    const mesh = new THREE.Mesh(geometry, material);
                    mesh.position.set(...star.position);
                    mesh.name = `orion_${{star.name}}`;
                    
                    // Glow
                    const glowGeometry = new THREE.SphereGeometry(8, 16, 16);
                    const glowMaterial = new THREE.MeshBasicMaterial({{
                        color: new THREE.Color(star.color),
                        transparent: true,
                        opacity: 0.2,
                        side: THREE.BackSide
                    }});
                    const glow = new THREE.Mesh(glowGeometry, glowMaterial);
                    glow.position.set(...star.position);
                    scene.add(mesh);
                    scene.add(glow);
                }});
            }}

            // Portals
            function createPortals(scene) {{
                const config = vizConfig.galaxy_config.portals;
                if (!config.enabled) return;
                
                config.positions.forEach((pos, i) => {{
                    const geometry = new THREE.RingGeometry(5, 15, 64);
                    const material = new THREE.ShaderMaterial({{
                        uniforms: {{
                            uColor: {{ value: new THREE.Color(config.color) }},
                            uTime: {{ value: 0 }},
                            uPulseRate: {{ value: config.pulse_rate }}
                        }},
                        vertexShader: `
                            varying vec2 vUv;
                            void main() {{
                                vUv = uv;
                                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                            }}
                        `,
                        fragmentShader: `
                            uniform vec3 uColor;
                            uniform float uTime;
                            uniform float uPulseRate;
                            varying vec2 vUv;
                            void main() {{
                                float dist = length(vUv - 0.5) * 2.0;
                                float pulse = sin(uTime * uPulseRate * 3.14159) * 0.5 + 0.5;
                                float alpha = smoothstep(0.5, 0.4, dist) * smoothstep(1.0, 1.1, dist) * (0.5 + pulse * 0.5);
                                gl_FragColor = vec4(uColor, alpha * 0.7);
                            }}
                        `,
                        transparent: true,
                        side: THREE.DoubleSide,
                        depthWrite: false
                    }});
                    const mesh = new THREE.Mesh(geometry, material);
                    mesh.position.set(...pos);
                    mesh.rotation.x = -Math.PI / 2;
                    mesh.name = 'portal';
                    scene.add(mesh);
                }});
            }}

            // Star explosions (triggered randomly)
            function createStarExplosions(scene) {{
                // Particle system for explosions
                const config = vizConfig.galaxy_config.star_explosions;
                if (!config.enabled) return;
                
                // Explosion particles are created dynamically in animate loop
                window.starExplosions = [];
            }}

            // Handle resize
            window.addEventListener('resize', () => {{
                camera.aspect = window.innerWidth / window.innerHeight;
                camera.updateProjectionMatrix();
                renderer.setSize(window.innerWidth, window.innerHeight);
                composer.setSize(window.innerWidth, window.innerHeight);
            }));

            // Fullscreen
            document.addEventListener('keydown', (e) => {{
                if (e.key === 'f' || e.key === 'F') {{
                    if (!document.fullscreenElement) {{
                        document.documentElement.requestFullscreen();
                    }} else {{
                        document.exitFullscreen();
                    }}
                }}
            }));

            // Initialize audio
            initAudio();

            animate();
        }}

        async function initAudio() {{
            try {{
                audioContext = new (window.AudioContext || window.webkitAudioContext)();
                analyser = audioContext.createAnalyser();
                analyser.fftSize = vizConfig.audio_reactivity.analyser_fft_size;
                dataArray = new Uint8Array(analyser.frequencyBinCount);
                
                // Try to connect to the main app's audio
                // The main app should connect its audio output to this analyser
                // For standalone viewing, we create a silent oscillator
                const osc = audioContext.createOscillator();
                osc.frequency.value = {chakra_data["modern_symbolic_layer"]["frequency_hz"]};
                osc.connect(analyser);
                osc.start();
            }} catch (e) {{
                console.log('Audio init failed:', e);
            }}
        }}

        loadConfig();
    </script>
</body>
</html>
'''

# Generate files for each chakra
for chakra_id, chakra_data in manifest.items():
    # Visualization JSON
    viz_json = make_visualization_json(chakra_id, chakra_data)
    viz_json_filename = f"{chakra_id}_var1_visualization.json"
    viz_json_path = VIZ_DIR / viz_json_filename
    with open(viz_json_path, 'w', encoding='utf-8') as f:
        json.dump(viz_json, f, indent=2)
    print(f"Created: {viz_json_path}")

    # HTML renderer
    html_content = make_html_renderer(chakra_id, chakra_data, viz_json_filename)
    html_filename = f"{chakra_id}_var1_meditation.html"
    html_path = VIZ_DIR / html_filename
    with open(html_path, 'w', encoding='utf-8') as f:
        f.write(html_content)
    print(f"Created: {html_path}")

print(f"\nGenerated {len(manifest)} visualization JSONs and {len(manifest)} HTML renderers")