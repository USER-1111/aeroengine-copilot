/* 航发智擎 · 多构型喷气发动机 3D 程序化建模（宽体涡扇 / 加力战机涡扇 / 单轴涡喷）
 * 与 cruise_geometry.js 保持一致的接口约定：
 *   window.buildJetGeometry(id, { makeMat, lathe, cylinder })
 *   返回 { root, parts, meshes, shells, rotors, jet, shockRings, nozzleFlaps, abGlowMat }
 */
window.buildJetGeometry = function (id, { makeMat, lathe, cylinder }) {
  const T = window.THREE;
  const root = new T.Group();
  root.name = id;

  const parts = {};
  const meshes = [];
  const shells = [];
  const rotors = [];
  const shockRings = [];
  const nozzleFlaps = [];
  let abGlowMat = null;

  const steel = () => makeMat(0x9fb8d4, { metalness: 0.72, roughness: 0.28 });
  const titanium = () => makeMat(0x526478, { metalness: 0.78, roughness: 0.34 });
  const darkMetal = () => makeMat(0x2c3846, { metalness: 0.82, roughness: 0.38 });
  const blueMetal = () => makeMat(0x3f7fb8, { metalness: 0.62, roughness: 0.32 });
  const copper = () => makeMat(0xc97b49, { metalness: 0.65, roughness: 0.32 });
  const combustorGlow = () => makeMat(0xff7733, { metalness: 0.35, roughness: 0.4, emissive: 0x7a2408, emissiveIntensity: 0.75 });
  const casing = () => makeMat(0x8ec1ea, { metalness: 0.35, roughness: 0.25, transparent: true, opacity: 0.24, depthWrite: false });
  const transform = new T.Object3D();

  function section(key, name, desc, x, top, offset) {
    const group = new T.Group();
    group.userData.part = key;
    root.add(group);
    parts[key] = { name, desc, group, anchor: new T.Vector3(x, top, 0), offset };
    return group;
  }

  function add(group, mesh, x = 0, shell = false) {
    mesh.position.x = x;
    group.add(mesh);
    meshes.push(mesh);
    if (shell) shells.push(mesh);
    return mesh;
  }

  function ring(group, x, radius, tube, surface, shell = false) {
    const mesh = new T.Mesh(new T.TorusGeometry(radius, tube, 10, 56), surface);
    mesh.rotation.y = Math.PI / 2;
    return add(group, mesh, x, shell);
  }

  function bladedDisk(group, x, count, geo, pitch, surface) {
    const mesh = new T.InstancedMesh(geo, surface, count);
    const spin = new T.Group();
    spin.position.x = x;
    group.add(spin);
    for (let i = 0; i < count; i += 1) {
      transform.rotation.set((2 * Math.PI * i) / count, 0, 0);
      transform.rotateY(pitch);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
    }
    add(spin, mesh);
    return spin;
  }

  function stageDisk(group, x, outerR, hubR, count, pitch, surface) {
    const h = Math.max(0.08, outerR - hubR);
    const blade = new T.BoxGeometry(0.055, h, 0.095);
    blade.translate(0, hubR + h * 0.5, 0);
    const rotor = bladedDisk(group, x, count, blade, pitch, surface);
    add(rotor, cylinder(hubR, hubR, 0.085, surface));
    return rotor;
  }

  function buildJetPlume(xStart, baseRadius, baseLength, countShock, opts = {}) {
    const plumeGroup = new T.Group();
    plumeGroup.position.x = xStart;

    // 统一采用与 1 号涡扇模型相同的顶点透明渐变锥体风格（出口最清晰、尾端自然淡出）
    const coneGeo = new T.ConeGeometry(baseRadius, 1, 36, 12, true).translate(0, 0.5, 0);
    const pos = coneGeo.attributes.position;
    const cols = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i += 1) {
      const dist = Math.max(0, Math.min(1, pos.getY(i)));
      cols.set([1, 1, 1, Math.pow(1 - dist, 1.7)], i * 4);
    }
    coneGeo.setAttribute('color', new T.BufferAttribute(cols, 4));
    const plumeMat = new T.MeshBasicMaterial({
      color: 0xff5a24, vertexColors: true, transparent: true, opacity: 0.14,
      blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide
    });
    const plumeMesh = new T.Mesh(coneGeo, plumeMat);
    plumeMesh.rotation.z = -Math.PI / 2;
    plumeGroup.add(plumeMesh);

    // 统一采用与 1 号模型相同的柔和车削激波胞（替代过亮的八面体）
    const cellProfile = [
      [0.77, -0.5], [0.72, -0.4], [0.60, -0.28], [0.39, -0.15], [0.24, -0.06],
      [0.22, 0], [0.27, 0.07], [0.42, 0.17], [0.57, 0.29], [0.65, 0.4], [0.67, 0.5]
    ].map(([r, x]) => new T.Vector2(r, x));
    const cellGeo = new T.LatheGeometry(cellProfile, 36).rotateZ(-Math.PI / 2);
    const cPos = cellGeo.attributes.position;
    const cCols = new Float32Array(cPos.count * 4);
    for (let i = 0; i < cPos.count; i += 1) {
      const edgeFade = 1 - 2 * Math.abs(cPos.getX(i));
      cCols.set([1, 1, 1, Math.max(0, edgeFade)], i * 4);
    }
    cellGeo.setAttribute('color', new T.BufferAttribute(cCols, 4));
    const rimGeo = new T.TorusGeometry(0.28, 0.036, 10, 36).rotateY(Math.PI / 2);

    for (let k = 0; k < countShock; k += 1) {
      const cellMat = new T.MeshBasicMaterial({
        color: 0xff6e3a, vertexColors: true, transparent: true, opacity: 0,
        blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, toneMapped: false
      });
      const cell = new T.Mesh(cellGeo, cellMat);
      const rimMat = new T.MeshBasicMaterial({
        color: 0xff8a4c, transparent: true, opacity: 0,
        blending: T.AdditiveBlending, depthWrite: false, toneMapped: false
      });
      cell.add(new T.Mesh(rimGeo, rimMat));
      cell.visible = false;
      plumeGroup.add(cell);
      shockRings.push(cell);
    }

    plumeGroup.userData = {
      plumeMesh,
      plumeMat,
      baseX: xStart,
      baseRadius,
      baseLength,
      dynamicRadius: Boolean(opts.dynamicRadius)
    };
    root.add(plumeGroup);
    return plumeGroup;
  }

  let jet = null;

  if (id === 'widebody_turbofan') {
    // ================= 1. 宽体超大涵道比涡扇（GE90-115B 级） =================
    // 超大直径 22 片宽弦后掠复材风扇 + 肥厚短舱 + 超宽外涵道
    const fan = section('fan', '超大宽弦风扇', '直径 3.25 m 级宽弦复材叶片（22 片），涵道比高达 9.0，绝大部分推力来自低速大流量的冷外涵气流。', -2.15, 1.80, -0.95);
    const blade = new T.Shape();
    blade.moveTo(-0.09, 0.38);
    blade.quadraticCurveTo(-0.28, 0.95, -0.18, 1.56);
    blade.quadraticCurveTo(-0.08, 1.66, 0.10, 1.60);
    blade.quadraticCurveTo(0.28, 1.05, 0.15, 0.40);
    blade.closePath();
    const fanBladeGeo = new T.ExtrudeGeometry(blade, { depth: 0.05, bevelEnabled: true, bevelSize: 0.018, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 10 });
    const fanRotor = bladedDisk(fan, -2.15, 22, fanBladeGeo, 0.44, darkMetal());
    add(fanRotor, lathe([[0, -0.58], [0.22, -0.40], [0.39, -0.05], [0.42, 0.25], [0, 0.25]], blueMetal()));
    rotors.push(fanRotor);
    // 肥厚宽体短舱外壳
    add(fan, lathe([
      [1.64, -2.85], [1.74, -2.65], [1.80, -2.05], [1.78, -0.85], [1.66, 0.35], [1.46, 0.95]
    ], casing()), 0, true);
    ring(fan, -2.82, 1.64, 0.045, steel(), true);
    ring(fan, 0.92, 1.46, 0.03, blueMetal(), true);

    const bypass = section('bypass', '宽外涵道与导向叶片', '涵道比约 9:1 的宽阔外涵通道，出口导向静叶（OGV）消除风扇气流旋流并将动压转为推力。', -0.75, 1.72, -0.40);
    // 外涵出口导向叶片
    const ogvGeo = new T.BoxGeometry(0.18, 0.78, 0.04);
    ogvGeo.translate(0, 1.18, 0);
    bladedDisk(bypass, -1.20, 28, ogvGeo, -0.22, steel());
    add(bypass, lathe([[0.76, -1.55], [0.80, -0.70], [0.76, 0.35], [0.68, 0.92]], blueMetal()), 0, true);

    const hpc = section('hpc', '多级高压压气机', '10 级高压压气机配合 3 级低压增压级，将核心气流总压比推升至约 42，大幅提升热效率。', -0.10, 0.85, 0.05);
    add(hpc, cylinder(0.13, 0.13, 2.30, steel()), -0.15);
    for (let i = 0; i < 8; i += 1) {
      rotors.push(stageDisk(hpc, -1.05 + i * 0.22, 0.68 - i * 0.024, 0.30 + i * 0.012, 24, 0.52, steel()));
    }
    add(hpc, lathe([[0.72, -1.18], [0.64, -0.25], [0.54, 0.68]], casing()), 0, true);

    const combustor = section('combustor', '低排放环形燃烧室', '高总压比（OPR≈42）下实现高热效率燃烧，涡轮前温度最高可达 1980 K 级。', 1.05, 0.78, 0.45);
    add(combustor, lathe([[0.42, 0.66], [0.56, 0.92], [0.56, 1.30], [0.40, 1.52]], combustorGlow()));
    add(combustor, lathe([[0.58, 0.64], [0.68, 0.94], [0.66, 1.34], [0.54, 1.56]], casing()), 0, true);

    const turbine = section('turbine', '高压与多级低压涡轮', '2 级高压涡轮驱动核心机，6 级大直径低压涡轮通过中心长轴驱动前方 3.25 m 超大风扇。', 2.08, 0.92, 0.85);
    add(turbine, cylinder(0.11, 0.11, 1.65, steel()), 2.02);
    for (let i = 0; i < 2; i += 1) rotors.push(stageDisk(turbine, 1.62 + i * 0.19, 0.58 + i * 0.04, 0.28, 22, -0.50, copper()));
    for (let i = 0; i < 4; i += 1) rotors.push(stageDisk(turbine, 2.04 + i * 0.21, 0.68 + i * 0.055, 0.26, 26, -0.45, titanium()));
    add(turbine, lathe([[0.56, 1.54], [0.76, 2.05], [0.92, 2.72], [0.74, 2.95]], casing()), 0, true);

    const nozzle = section('nozzle', '核心尾喷管与尾锥', '核心燃气经收敛喷管排出，与外涵冷气流共同提供高达 ~510 kN 级起飞推力。', 3.25, 0.72, 1.25);
    add(nozzle, lathe([[0.74, 2.86], [0.62, 3.25], [0.48, 3.60]], darkMetal()), 0, true);
    add(nozzle, lathe([[0.30, 2.82], [0.22, 3.35], [0.02, 4.02]], titanium()));
    jet = buildJetPlume(3.60, 0.48, 2.0, 2);

  } else if (id === 'fighter_turbofan') {
    // ================= 2. 加力低涵道比战斗机涡扇（F110-GE-129 级） =================
    // 细长机匣 + 3 级超声速风扇 + 长加力燃烧室 + 16 片可调收扩鱼鳞片尾喷管 + 马赫环
    const fan = section('fan', '3 级超声速风扇', '低涵道比（BPR ≈ 0.76）3 级钛合金风扇，压比高达 3.2，兼顾跨声速机动与超声速进气匹配。', -2.45, 0.90, -1.05);
    for (let i = 0; i < 3; i += 1) {
      rotors.push(stageDisk(fan, -2.72 + i * 0.25, 0.72 - i * 0.02, 0.24 + i * 0.02, 20, 0.48, titanium()));
    }
    add(fan, lathe([[0, -3.12], [0.16, -2.96], [0.24, -2.70], [0, -2.70]], steel()));
    add(fan, lathe([[0.78, -3.02], [0.80, -2.20], [0.78, -1.85]], casing()), 0, true);
    ring(fan, -3.00, 0.78, 0.032, steel(), true);

    const hpc = section('hpc', '9 级高压压气机', '紧凑型高负荷高压压气机将总压比提升至 ~30.7，外围仅保留极窄的低涵道比冷气通道。', -1.20, 0.86, -0.55);
    add(hpc, cylinder(0.11, 0.11, 1.85, steel()), -1.15);
    for (let i = 0; i < 7; i += 1) {
      rotors.push(stageDisk(hpc, -1.88 + i * 0.20, 0.56 - i * 0.018, 0.26 + i * 0.01, 24, 0.54, steel()));
    }
    add(hpc, lathe([[0.78, -1.88], [0.76, -1.00], [0.74, -0.42]], casing()), 0, true);

    const combustor = section('combustor', '主燃烧室与涡轮', '高热负荷环形燃烧室配合单晶叶片高压涡轮，驱动压气机与风扇并向加力段输送富氧高温燃气。', -0.05, 0.84, -0.05);
    add(combustor, lathe([[0.36, -0.44], [0.50, -0.22], [0.50, 0.14], [0.38, 0.34]], combustorGlow()));
    rotors.push(stageDisk(combustor, 0.48, 0.54, 0.24, 22, -0.52, copper()));
    rotors.push(stageDisk(combustor, 0.72, 0.58, 0.24, 24, -0.48, copper()));
    add(combustor, lathe([[0.74, -0.46], [0.74, 0.30], [0.72, 0.90]], casing()), 0, true);

    const afterburner = section('afterburner', '加力燃烧室', '内外涵气流在此混合并二次喷油点火，燃气总温最高冲至 ~2280 K，推力瞬间跃升约 60–70% 但耗油率翻倍。', 1.75, 0.86, 0.55);
    add(afterburner, lathe([[0.72, 0.88], [0.72, 2.55]], casing()), 0, true);
    add(afterburner, lathe([[0.64, 0.92], [0.64, 2.50]], darkMetal()), 0, true);
    // 环形火焰稳定器（开加力时发光增强）
    abGlowMat = makeMat(0xff6b2b, { metalness: 0.35, roughness: 0.38, emissive: 0xff4400, emissiveIntensity: 0.25 });
    ring(afterburner, 1.25, 0.46, 0.045, abGlowMat);
    ring(afterburner, 1.25, 0.28, 0.035, abGlowMat);
    ring(afterburner, 1.75, 0.44, 0.03, abGlowMat);
    add(afterburner, lathe([[0.22, 0.85], [0.16, 1.35], [0.02, 1.78]], titanium()));

    const nozzle = section('nozzle', '可调收扩鱼鳞片喷管', '16 片液压作动鱼鳞片随加力等级实时张合，调节喉道与出口面积比以匹配超声速膨胀。', 3.00, 0.82, 1.10);
    ring(nozzle, 2.56, 0.70, 0.045, titanium(), true);
    const flapCount = 16;
    const flapGeo = new T.BoxGeometry(0.86, 0.045, 0.22);
    flapGeo.translate(0.43, 0, 0);
    for (let i = 0; i < flapCount; i += 1) {
      const ang = (2 * Math.PI * i) / flapCount;
      const pivot = new T.Group();
      pivot.position.set(2.55, Math.cos(ang) * 0.67, Math.sin(ang) * 0.67);
      pivot.rotation.x = -ang;
      const flapMesh = new T.Mesh(flapGeo, i % 2 === 0 ? darkMetal() : titanium());
      flapMesh.rotation.z = -0.18; // 默认收敛状态
      pivot.add(flapMesh);
      nozzle.add(pivot);
      meshes.push(flapMesh);
      nozzleFlaps.push(flapMesh);
    }
    jet = buildJetPlume(3.39, 1.0, 2.4, 5, { dynamicRadius: true });

  } else {
    // ================= 3. 单轴无外涵涡喷（GE J79 / NASA Glenn 级） =================
    // 无外涵道、超声速进气锥 + 细长 10 级单轴压气机 + 环管燃烧室 + 3 级涡轮 + 收扩尾喷管
    const inlet = section('inlet', '超声速进气整流锥', '无大风扇与外涵道（BPR = 0），尖锥形进气整流罩在超声速飞行时组织斜激波减速增压。', -2.65, 0.72, -1.00);
    add(inlet, lathe([[0, -3.28], [0.14, -2.95], [0.25, -2.42], [0, -2.42]], blueMetal()));
    add(inlet, lathe([[0.58, -2.85], [0.60, -2.30]], casing()), 0, true);
    ring(inlet, -2.84, 0.58, 0.03, steel(), true);

    const compressor = section('compressor', '单轴多级轴流压气机', '10 级轴流压气机把全部进气压缩至总压比 ~13.5，所有空气均进入燃烧室做功。', -1.20, 0.72, -0.45);
    add(compressor, cylinder(0.095, 0.095, 2.35, steel()), -1.15);
    for (let i = 0; i < 10; i += 1) {
      rotors.push(stageDisk(compressor, -2.22 + i * 0.21, 0.55 - i * 0.015, 0.24 + i * 0.008, 22, 0.52, steel()));
    }
    add(compressor, lathe([[0.60, -2.32], [0.56, -1.20], [0.50, -0.15]], casing()), 0, true);

    const combustor = section('combustor', '环管燃烧室', '沿周向布置多支火焰筒，把全部压缩空气加热至涡轮前温度 T4。', 0.45, 0.72, 0.15);
    for (let i = 0; i < 8; i += 1) {
      const ang = (2 * Math.PI * i) / 8;
      const can = new T.Mesh(new T.CylinderGeometry(0.095, 0.095, 0.92, 14), combustorGlow());
      can.rotation.z = Math.PI / 2;
      can.position.set(0.45, Math.cos(ang) * 0.34, Math.sin(ang) * 0.34);
      combustor.add(can);
      meshes.push(can);
    }
    add(combustor, lathe([[0.52, -0.16], [0.58, 0.20], [0.58, 0.72], [0.52, 1.02]], casing()), 0, true);

    const turbine = section('turbine', '3 级轴流涡轮', '从高温燃气中提取功驱动整根单轴压气机，剩余高能燃气全部留给尾喷管加速。', 1.48, 0.72, 0.65);
    add(turbine, cylinder(0.09, 0.09, 0.95, steel()), 1.48);
    for (let i = 0; i < 3; i += 1) {
      rotors.push(stageDisk(turbine, 1.18 + i * 0.24, 0.48 + i * 0.025, 0.22, 22, -0.48, copper()));
    }
    add(turbine, lathe([[0.52, 1.00], [0.55, 1.50], [0.54, 1.92]], casing()), 0, true);

    const nozzle = section('nozzle', '高速尾喷管', '全部燃气高速喷出（喷口马赫数高），高速巡航推力保持出色，但亚声速油耗显著高于大涵道比涡扇。', 2.55, 0.68, 1.15);
    add(nozzle, lathe([[0.54, 1.90], [0.46, 2.55], [0.36, 3.05]], darkMetal()), 0, true);
    add(nozzle, lathe([[0.22, 1.88], [0.15, 2.45], [0.02, 3.02]], titanium()));
    ring(nozzle, 3.04, 0.36, 0.025, titanium(), true);
    jet = buildJetPlume(3.05, 0.36, 2.0, 3);
  }

  return { root, parts, meshes, shells, rotors, jet, shockRings, nozzleFlaps, abGlowMat };
};
