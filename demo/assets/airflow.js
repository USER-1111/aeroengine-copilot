/* 航发智擎 · 示意气流：温度着色的核心流、冷蓝外涵和随工况变化的速度拖尾。
 * AERO_FLOW 供主界面逐帧更新，沿用剖切与爆炸视图联动。
 */
(function () {
  'use strict';

  var CORE_PATHS = 16;        // 核心流：细而多，叠起来才像"气流束"
  var BYPASS_PATHS = 24;      // 外涵：更细更密
  var SAMPLES = 48;           // 每条路径的采样点数（贴图与粒子都用它）
  var TRAILS = 210;          // 速度拖尾数量

  var X0 = -2.78;             // 进气口（略缩进机匣内，避免流线戳到唇口外）
  var X1 = 3.12;              // 尾喷口

  // Each band specifies inlet x, outlet x and the radial scale at each end.
  var layouts = {
    widebody_turbofan: { core: [-2.85, 3.6, 1.5, 0.85], bypass: [-2.85, 1.65, 1.9, 1.45] },
    fighter_turbofan: { core: [-3.02, 3.1, 1.15, 0.9], bypass: [-3.02, 0.9, 0.98, 0.72] },
    turbojet: { core: [-2.85, 3.05, 1, 0.7], opacityScale: 0.8 },
    turboprop: { bypass: [-3.35, 2.45, 2.1, 1.45] },
    electric: { bypass: [-3.35, 2.1, 2.1, 1.45] }
  };
  var layout;
  var group = null;
  var tubes = [];
  var trailGeo = null, trailMat = null;
  var paths = [];
  var trailInfo = [];
  var trailColor = new THREE.Color();
  var enabled = true;
  var started = false;

  var seed = 20261202;
  function rnd() {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  }

  // 沿程半径：核心先收后放（收敛-扩张），外涵略鼓
  function radiusAt(u, isCore, r0) {
    if (isCore) return r0 * (1 - 0.42 * Math.sin(Math.PI * u)) + 0.02 * u;
    return r0 * (1 + 0.12 * Math.sin(Math.PI * u)) + 0.09 * u;
  }

  // 温度斜坡（绝对摄氏度 15°C → 1650°C）：冷蓝 → 青 → 金黄 → 橙 → 炽红
  var RAMP = [
    { u: 0.00, c: new THREE.Color(0x3fa9ff) },
    { u: 0.25, c: new THREE.Color(0x52d6ff) },
    { u: 0.45, c: new THREE.Color(0xffe066) },
    { u: 0.68, c: new THREE.Color(0xff9436) },
    { u: 0.86, c: new THREE.Color(0xff4f1f) },
    { u: 1.00, c: new THREE.Color(0xff2a14) }
  ];
  var BYPASS_C = new THREE.Color(0x5fc8ff);

  function rampColor(u, out) {
    var c = out || new THREE.Color();
    if (u <= RAMP[0].u) return c.copy(RAMP[0].c);
    for (var i = 1; i < RAMP.length; i += 1) {
      var a = RAMP[i - 1], b = RAMP[i];
      if (u <= b.u) {
        var k = (u - a.u) / (b.u - a.u);
        return c.copy(a.c).lerp(b.c, k);
      }
    }
    return c.copy(RAMP[RAMP.length - 1].c);
  }

  // ---------- 温度/压强映射（修复 issue #27：统一摄氏度 + 绝对色阶） ----------
  // 沿程温度全部使用摄氏度 °C：进气 t2C → 压气机出口 t3C → 燃烧室出口 t4C → 涡轮出口 t5C（EGT）
  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

  function stationTempAt(u, st, t2C) {
    if (u <= 0.12) return t2C;
    if (u <= 0.45) return t2C + (st.t3C - t2C) * (u - 0.12) / 0.33;
    if (u <= 0.60) return st.t3C + (st.t4C - st.t3C) * (u - 0.45) / 0.15;
    if (u <= 0.82) return st.t4C + (st.t5C - st.t4C) * (u - 0.60) / 0.22;
    return st.t5C;
  }

  // 使用绝对摄氏度色阶（15°C 冷蓝 → 1650°C 炽红），不再用 st.t4C 自归一化，拖 T4 时颜色会明显变红
  function stationColor(u, st, t2C, out) {
    var tC = stationTempAt(u, st, t2C);
    var h = clamp01((tC - 15) / 1635);
    return rampColor(h, out);
  }

  // 压强 → 亮度：OPR 越大，气流带越亮（"密度"的视觉近似）
  function pressureGain(result) {
    var opr = result && typeof result.opr === 'number' ? result.opr : 25;
    return 0.80 + 0.55 * clamp01((opr - 12) / 32);
  }

  var stationKey = '';

  // 结果变了才重算顶点色，避免每帧遍历所有顶点
  function applyStationColors(state, result) {
    if (!result || !result.stations || !tubes.length) return;
    var st = result.stations;
    if (typeof st.t3C !== 'number' || typeof st.t4C !== 'number') return;
    var key = [st.t3C, st.t4C, st.t45C, st.t5C, result.opr, result.fpr, state && state.h].join('|');
    if (key === stationKey) return;
    stationKey = key;

    // 统一使用摄氏度 °C（标准海平面 15°C）
    var t2C = (state && typeof state.h === 'number') ? (15.0 - 0.0065 * state.h) : 15.0;
    var gain = pressureGain(result);
    var tmp = new THREE.Color();

    for (var t = 0; t < tubes.length; t += 1) {
      var mesh = tubes[t];
      if (!mesh.userData.core) continue;
      var geo = mesh.geometry;
      var pos = geo.attributes.position;
      var col = geo.attributes.color;
      if (!col) continue;
      for (var i = 0; i < pos.count; i += 1) {
        var x = pos.getX(i);
        var u = clamp01((x - mesh.userData.start) / mesh.userData.length);
        stationColor(u, st, t2C, tmp).multiplyScalar(gain);
        col.setXYZ(i, tmp.r, tmp.g, tmp.b);
      }
      col.needsUpdate = true;
    }
  }

  function buildPath(isCore, r0, ang0, swirl) {
    var band = layout && (isCore ? layout.core : layout.bypass);
    var start = band ? band[0] : X0;
    var end = band ? band[1] : X1;
    var pts = [];
    for (var k = 0; k < SAMPLES; k += 1) {
      var u = k / (SAMPLES - 1);
      var x = start + u * (end - start);
      var r = radiusAt(u, isCore, r0);
      if (band) r *= band[2] + (band[3] - band[2]) * u;
      var a = ang0 + swirl * u;
      pts.push(new THREE.Vector3(x, Math.cos(a) * r, Math.sin(a) * r));
    }
    return { pts: pts, core: isCore, start: start, length: end - start };
  }

  function buildTube(path, radius, opacity) {
    var curve = new THREE.CatmullRomCurve3(path.pts);
    var geo = new THREE.TubeGeometry(curve, SAMPLES - 2, radius, 5, false);

    // 顶点色 = 沿程颜色；核心流走温度斜坡，外涵保持冷蓝
    var pos = geo.attributes.position;
    var colors = new Float32Array(pos.count * 3);
    var tmp = new THREE.Color();
    for (var i = 0; i < pos.count; i += 1) {
      var x = pos.getX(i);
      var u = Math.max(0, Math.min(1, (x - path.start) / path.length));
      if (path.core) {
        rampColor(u, tmp);
      } else {
        tmp.copy(BYPASS_C).lerp(new THREE.Color(0x9fe0ff), u * 0.5);
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    var mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      clippingPlanes: group.userData.clipPlanes
    });

    var mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.userData.start = path.start;
    mesh.userData.length = path.length;
    mesh.userData.core = !!path.core;
    mesh.userData.baseOpacity = opacity;
    return mesh;
  }

  function init(scene, host, api) {
    if (started || !scene || typeof THREE === 'undefined') return false;

    var opts = api || {};
    layout = layouts[opts.modelId];
    group = new THREE.Group();
    group.userData.clipPlanes = opts.clipPlane ? [opts.clipPlane] : [];
    scene.add(group);

    paths = [];
    tubes = [];

    // 核心流
    for (var i = 0; (!layout || layout.core) && i < CORE_PATHS; i += 1) {
      var pc = buildPath(true, 0.30 + rnd() * 0.18, rnd() * Math.PI * 2, (rnd() - 0.5) * 1.1);
      paths.push(pc);
      var m1 = buildTube(pc, 0.028, 0.34);     // 主气带（突出核心高温渐变）
      tubes.push(m1);
      group.add(m1);
      var halo1 = buildTube(pc, 0.055, 0.05);  // 外层光晕，模拟 bloom
      tubes.push(halo1);
      group.add(halo1);
    }

    // 外涵（略降不透明度，避免冷蓝外涵盖住核心高温流）
    for (var j = 0; (!layout || layout.bypass) && j < BYPASS_PATHS; j += 1) {
      var pb = buildPath(false, 0.60 + rnd() * 0.18, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.9);
      paths.push(pb);
      var m2 = buildTube(pb, 0.013, 0.09);
      tubes.push(m2);
      group.add(m2);

    }

    trailInfo = [];
    for (var d = 0; d < TRAILS; d += 1) {
      var path = paths[Math.floor(rnd() * paths.length)];
      trailInfo.push({ path: path, u: rnd(), speed: 0.8 + rnd() * 0.5 });
    }

    trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAILS * 6), 3).setUsage(THREE.DynamicDrawUsage));
    trailGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAILS * 6), 3).setUsage(THREE.DynamicDrawUsage));
    trailMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      clippingPlanes: group.userData.clipPlanes
    });

    var trails = new THREE.LineSegments(trailGeo, trailMat);
    trails.frustumCulled = false;
    group.add(trails);

    started = true;
    group.visible = enabled;
    return true;
  }

  function writeTrailPoint(positions, index, points, u) {
    var f = u * (points.length - 1);
    var i = Math.floor(f);
    var a = points[i], b = points[Math.min(i + 1, points.length - 1)];
    var k = f - i;
    positions.setXYZ(index, a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
  }

  // 核心流过燃烧室后加速，爆炸展开时平滑淡出。
  function update(dt, state, result) {
    if (!started || !group) return;
    var explode = (state && typeof state.explode === 'number') ? clamp01(state.explode) : 0;
    var explodeFade = Math.max(0, 1 - explode * 1.6);
    group.visible = enabled && explodeFade > 0.01;
    if (!group.visible) return;

    if (state && state.diameterPct) group.scale.set(1, state.diameterPct / 100, state.diameterPct / 100);
    var n1 = (state && typeof state.n1 === 'number') ? state.n1 : 85;
    var nNorm = clamp01(n1 / 100);
    // 非线性流速跨度：慢车(20%) ~0.59，起飞(100%) ~4.75（~8x 对比，肉眼显著）
    var base = 0.25 + 4.5 * Math.pow(nNorm, 1.6);
    var step = Math.min(dt, 0.05);

    // 截面温度/压强变了才重算管道颜色（内部按 key 去重）
    if (result && result.stations) applyStationColors(state, result);

    var st = result && result.stations;
    var t2C = state && typeof state.h === 'number' ? 15.0 - 0.0065 * state.h : 15.0;
    var positions = trailGeo.attributes.position;
    var colors = trailGeo.attributes.color;
    var gain = pressureGain(result);
    for (var i = 0; i < TRAILS; i += 1) {
      var info = trailInfo[i];
      var core = info.path.core;
      var accel = core && info.u > 0.50 ? 1.65 : 1.0;
      var speed = base * info.speed * accel * 0.16;
      info.u = (info.u + speed * step) % 1;
      var tail = Math.max(0, info.u - (0.012 + speed * 0.085));
      writeTrailPoint(positions, i * 2, info.path.pts, tail);
      writeTrailPoint(positions, i * 2 + 1, info.path.pts, info.u);

      if (core && st && Number.isFinite(st.t3C) && Number.isFinite(st.t4C) && Number.isFinite(st.t5C)) {
        stationColor(info.u, st, t2C, trailColor).multiplyScalar(gain);
      } else {
        trailColor.copy(BYPASS_C);
      }
      var brightness = core ? 1 : 0.57;
      colors.setXYZ(i * 2 + 1, trailColor.r * brightness, trailColor.g * brightness, trailColor.b * brightness);
      colors.setXYZ(i * 2, trailColor.r * brightness * 0.14, trailColor.g * brightness * 0.14, trailColor.b * brightness * 0.14);
    }
    positions.needsUpdate = true;
    colors.needsUpdate = true;

    // 整体亮度：EGT 高时核心流更亮，爆炸时随 explodeFade 平滑淡出
    var hot = 0;
    if (result && typeof result.egt === 'number') {
      hot = Math.max(0, Math.min(1, (result.egt - 500) / 450));
    }
    var flowOpacity = explodeFade * (layout?.opacityScale ?? 1);
    trailMat.opacity = (0.74 + 0.24 * hot) * flowOpacity;

    for (var t = 0; t < tubes.length; t += 1) {
      var mesh = tubes[t];
      var isCore = !!mesh.userData.core;
      var boost = isCore ? (0.85 + 0.40 * hot) : 0.90;
      mesh.material.opacity = mesh.userData.baseOpacity * boost * flowOpacity;
    }
  }

  function setEnabled(on) {
    enabled = !!on;
    if (group) group.visible = enabled;
    return enabled;
  }

  function isEnabled() { return enabled; }

  function dispose() {
    if (group && group.parent) group.parent.remove(group);
    tubes.forEach(function (m) { m.geometry.dispose(); m.material.dispose(); });
    if (trailGeo) trailGeo.dispose();
    if (trailMat) trailMat.dispose();
    group = trailGeo = trailMat = null;
    tubes = []; paths = []; trailInfo = [];
    stationKey = '';
    started = false;
  }

  window.AERO_FLOW = {
    init: init,
    update: update,
    setEnabled: setEnabled,
    isEnabled: isEnabled,
    dispose: dispose
  };
})();
