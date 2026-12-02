/* 3D Workshop Viewer v1 — Lil Mystic's bench, private workshop only.
 * What it is: a 3D preview. Pick a garment (tee / hoodie / leggings) and
 * one of the 17 print-ready designs, drag to spin it, and press "Make it"
 * to watch the garment assemble and the design settle on with a stitch
 * line drawing around the hem.
 * What it is NOT: a factory sewing simulation. No real stitching, cutting
 * or Printify production happens here — that still goes through Mass
 * Products, which asks for confirmation first.
 * Uses the THREE.js r128 already loaded by workshop.html. No new
 * serverless functions, no network calls except loading the design list
 * from /data/shop-trend-helper.json. Uploading a design file stays in
 * the browser — the file is never sent anywhere.
 */
(function () {
  'use strict';

  var DATA_URL = '/data/shop-trend-helper.json';
  var state = {
    garment: 'tee',
    designId: 'phoenix-brothers-front-v1',
    designType: 'front',
    designName: 'Phoenix Brothers',
    uploadedImage: null,
    autoRotate: true,
    making: false,
    threeOk: false,
  };

  var renderer, scene, camera, group, frontMat, sideMat, stitchLine;
  var targetRotY = 0.6, targetRotX = 0.08, rotY = 0.6, rotX = 0.08;
  var dragging = false, lastX = 0, lastY = 0;
  var makeProgress = 1;

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- design texture: drawn on a canvas, never uploaded ---------- */
  function drawDesignTexture() {
    var c = document.createElement('canvas');
    c.width = 1024; c.height = 1024;
    var x = c.getContext('2d');
    // Galaxy base
    var g = x.createLinearGradient(0, 0, 1024, 1024);
    g.addColorStop(0, '#050510'); g.addColorStop(0.5, '#1a0b2e'); g.addColorStop(1, '#050510');
    x.fillStyle = g; x.fillRect(0, 0, 1024, 1024);
    var i, sx, sy, r;
    for (i = 0; i < 220; i++) {
      sx = Math.random() * 1024; sy = Math.random() * 1024; r = Math.random() * 2 + 0.4;
      x.fillStyle = 'rgba(255,255,255,' + (Math.random() * 0.8 + 0.2).toFixed(2) + ')';
      x.beginPath(); x.arc(sx, sy, r, 0, Math.PI * 2); x.fill();
    }
    // Nebula blobs
    var blobs = [['#ff2d78', 300, 300, 260], ['#7b2fff', 750, 350, 280], ['#00e5ff', 500, 750, 300], ['#ffb347', 200, 800, 200]];
    blobs.forEach(function (b) {
      var rg = x.createRadialGradient(b[1], b[2], 0, b[1], b[2], b[3]);
      rg.addColorStop(0, b[0] + 'aa'); rg.addColorStop(1, b[0] + '00');
      x.fillStyle = rg; x.beginPath(); x.arc(b[1], b[2], b[3], 0, Math.PI * 2); x.fill();
    });
    if (state.uploadedImage) {
      // Cover-fit the uploaded design art into the middle of the texture.
      var iw = state.uploadedImage.width, ih = state.uploadedImage.height;
      var scale = Math.max(900 / iw, 900 / ih);
      var dw = iw * scale, dh = ih * scale;
      x.drawImage(state.uploadedImage, 512 - dw / 2, 512 - dh / 2, dw, dh);
    } else {
      // Hourglass mark + design name, so the viewer works with no file.
      x.strokeStyle = '#ffd27a'; x.lineWidth = 10;
      x.beginPath();
      x.moveTo(432, 330); x.lineTo(592, 330); x.lineTo(512, 512); x.lineTo(592, 694); x.lineTo(432, 694); x.lineTo(512, 512); x.closePath();
      x.stroke();
      x.fillStyle = '#ffd27a';
      x.font = 'bold 54px sans-serif'; x.textAlign = 'center';
      x.fillText(state.designName || state.designId, 512, 790);
    }
    x.fillStyle = '#ffffff';
    x.font = 'bold 64px sans-serif'; x.textAlign = 'center';
    x.fillText('N.L.B.L.I.T.M.W.I', 512, 150);
    x.font = '28px sans-serif'; x.fillStyle = 'rgba(255,255,255,0.85)';
    x.fillText('NO LIMITS BEYOND LIMITATIONS', 512, 195);
    x.fillText(state.designType === 'aop' ? 'ALL-OVER PRINT' : 'FRONT PRINT', 512, 930);
    var tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    return tex;
  }

  function teeShape() {
    var s = new THREE.Shape();
    s.moveTo(-1.5, -1.8);
    s.lineTo(1.5, -1.8);
    s.lineTo(1.5, -0.6);
    s.lineTo(2.25, -0.95); // right sleeve out
    s.lineTo(1.95, -0.15); // right sleeve top
    s.lineTo(0.75, 0.85);  // right shoulder
    s.quadraticCurveTo(0.35, 0.55, 0, 0.55);   // neck right
    s.quadraticCurveTo(-0.35, 0.55, -0.75, 0.85); // neck left
    s.lineTo(-1.95, -0.15); // left sleeve top
    s.lineTo(-2.25, -0.95); // left sleeve out
    s.lineTo(-1.5, -0.6);
    s.closePath();
    return s;
  }

  function buildGarment() {
    if (group) {
      scene.remove(group);
      group.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          (Array.isArray(o.material) ? o.material : [o.material]).forEach(function (m) {
            if (m.map) m.map.dispose();
            m.dispose();
          });
        }
      });
    }
    group = new THREE.Group();
    var tex = drawDesignTexture();
    frontMat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, opacity: 1, roughness: 0.85, metalness: 0.05 });
    sideMat = new THREE.MeshStandardMaterial({ color: 0x111122, roughness: 0.9, metalness: 0.05, transparent: true, opacity: 1 });

    if (state.garment === 'leggings') {
      var legMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0.05, transparent: true, opacity: 1 });
      [-0.55, 0.55].forEach(function (lx) {
        var leg = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 3.4, 24), legMat);
        leg.position.set(lx, -0.1, 0);
        group.add(leg);
      });
      var waist = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.0, 0.35, 24), sideMat);
      waist.position.set(0, 1.75, 0);
      group.add(waist);
    } else {
      var geo = new THREE.ExtrudeGeometry(teeShape(), {
        depth: 0.28, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2, steps: 1,
      });
      geo.center();
      var shirt = new THREE.Mesh(geo, [frontMat, sideMat]);
      group.add(shirt);
      if (state.garment === 'hoodie') {
        var hood = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.2, 12, 24, Math.PI), sideMat);
        hood.position.set(0, 0.95, -0.05);
        hood.rotation.z = 0;
        group.add(hood);
        var pocket = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.55, 0.08), sideMat);
        pocket.position.set(0, -1.15, 0.2);
        group.add(pocket);
      }
    }

    // Stitch line around the hem — drawn during the Make-it animation.
    var pts = [];
    for (var a = 0; a <= 64; a++) {
      var t = (a / 64) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(t) * 1.55, -1.8, 0.18));
    }
    var stitchGeo = new THREE.BufferGeometry().setFromPoints(pts);
    stitchLine = new THREE.Line(stitchGeo, new THREE.LineDashedMaterial({ color: 0xffd27a, dashSize: 0.12, gapSize: 0.08, transparent: true, opacity: 0 }));
    stitchLine.computeLineDistances();
    stitchLine.geometry.setDrawRange(0, 0);
    group.add(stitchLine);

    group.rotation.set(rotX, rotY, 0);
    scene.add(group);
    applyMakeProgress();
  }

  function applyMakeProgress() {
    if (!group) return;
    var s = 0.6 + 0.4 * makeProgress;
    group.scale.set(s, s, s);
    [frontMat, sideMat].forEach(function (m) { if (m) m.opacity = makeProgress; });
    if (stitchLine) {
      stitchLine.material.opacity = makeProgress;
      var total = stitchLine.geometry.attributes.position.count;
      stitchLine.geometry.setDrawRange(0, Math.floor(total * makeProgress));
    }
  }

  function startMakeIt() {
    if (state.making) return;
    state.making = true;
    makeProgress = 0;
    var status = el('garment-3d-status');
    if (status) status.textContent = 'Making it… panels assembling, design settling on, stitch line drawing around the hem. This is a preview, not a real sewing run.';
    var start = null;
    function step(ts) {
      if (start === null) start = ts;
      makeProgress = Math.min(1, (ts - start) / 1400);
      applyMakeProgress();
      if (makeProgress < 1) { requestAnimationFrame(step); return; }
      state.making = false;
      if (status) status.textContent = 'Done — ' + (state.designName || state.designId) + ' on a ' + state.garment + '. Drag to spin it. Nothing was sent to Printify; use Mass Products when you want this made for real.';
    }
    requestAnimationFrame(step);
  }

  function animate() {
    requestAnimationFrame(animate);
    if (!state.making && state.autoRotate) targetRotY += 0.003;
    rotY += (targetRotY - rotY) * 0.08;
    rotX += (targetRotX - rotX) * 0.08;
    if (group) group.rotation.set(rotX, rotY, 0);
    renderer.render(scene, camera);
  }

  function init() {
    var host = el('garment-3d-canvas');
    var status = el('garment-3d-status');
    if (!host) return;
    if (typeof THREE === 'undefined') {
      if (status) status.textContent = '3D could not start — THREE.js did not load. Check your connection and reopen the 3D Viewer tab.';
      return;
    }
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch (e) {
      if (status) status.textContent = '3D needs WebGL — this browser or device could not start it. The design list and pricing below still work.';
      return;
    }
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.setSize(host.clientWidth || 600, 480);
    host.appendChild(renderer.domElement);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(45, (host.clientWidth || 600) / 480, 0.1, 100);
    camera.position.set(0, 0.4, 7);
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    var dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(3, 5, 4);
    scene.add(dir);
    state.threeOk = true;

    // Drag to spin.
    var dom = renderer.domElement;
    dom.style.cursor = 'grab';
    dom.style.touchAction = 'none';
    dom.addEventListener('pointerdown', function (e) { dragging = true; lastX = e.clientX; lastY = e.clientY; dom.setPointerCapture(e.pointerId); });
    dom.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      targetRotY += (e.clientX - lastX) * 0.01;
      targetRotX = Math.max(-0.6, Math.min(0.6, targetRotX + (e.clientY - lastY) * 0.005));
      lastX = e.clientX; lastY = e.clientY;
    });
    dom.addEventListener('pointerup', function () { dragging = false; });
    dom.addEventListener('pointercancel', function () { dragging = false; });

    buildGarment();
    animate();

    // Controls.
    var garmentSel = el('garment-3d-garment');
    if (garmentSel) garmentSel.addEventListener('change', function () { state.garment = garmentSel.value; buildGarment(); startMakeIt(); });
    var designSel = el('garment-3d-design');
    if (designSel) designSel.addEventListener('change', function () {
      var opt = designSel.options[designSel.selectedIndex];
      state.designId = designSel.value;
      state.designType = opt ? opt.getAttribute('data-type') : 'front';
      state.designName = opt ? opt.textContent : state.designId;
      state.uploadedImage = null;
      buildGarment();
    });
    var upload = el('garment-3d-upload');
    if (upload) upload.addEventListener('change', function () {
      var f = upload.files && upload.files[0];
      if (!f) return;
      var img = new Image();
      img.onload = function () { state.uploadedImage = img; state.designName = f.name.replace(/\.[^.]+$/, ''); buildGarment(); startMakeIt(); };
      img.src = URL.createObjectURL(f);
    });
    var makeBtn = el('garment-3d-make');
    if (makeBtn) makeBtn.addEventListener('click', startMakeIt);
    var rotBtn = el('garment-3d-rotate');
    if (rotBtn) rotBtn.addEventListener('click', function () {
      state.autoRotate = !state.autoRotate;
      rotBtn.textContent = state.autoRotate ? 'Auto-rotate: on' : 'Auto-rotate: off';
    });
    var frontBtn = el('garment-3d-front');
    if (frontBtn) frontBtn.addEventListener('click', function () { targetRotY = 0.6; targetRotX = 0.08; });
    var backBtn = el('garment-3d-back');
    if (backBtn) backBtn.addEventListener('click', function () { targetRotY = Math.PI + 0.6; targetRotX = 0.08; });

    // Design list from the shop helper data, so the viewer and the helper agree.
    fetch(DATA_URL, { credentials: 'include' })
      .then(function (r) { if (!r.ok) throw new Error('design list not found'); return r.json(); })
      .then(function (data) {
        if (!designSel || !data.designs) return;
        designSel.innerHTML = data.designs.map(function (d) {
          return '<option value="' + esc(d.id) + '" data-type="' + esc(d.type) + '"' +
            (d.id === state.designId ? ' selected' : '') + '>' + esc(d.id) + '</option>';
        }).join('');
        var opt = designSel.options[designSel.selectedIndex];
        if (opt) { state.designType = opt.getAttribute('data-type'); state.designName = opt.textContent; }
        buildGarment();
      })
      .catch(function () {
        if (status) status.textContent = 'Viewer is running with the default design — the design list could not be loaded. You can still upload a design file below.';
      });

    if (status) status.textContent = 'Ready — drag to spin. Pick a garment and a design, then press Make it.';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  window.garment3DViewer = { startMakeIt: startMakeIt };
})();
