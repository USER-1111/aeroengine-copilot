window.buildCruiseGeometry = function (id, { makeMat, lathe, cylinder }) {
  const T = window.THREE;
  const root = new T.Group();
  root.name = id;
  const parts = {};
  const meshes = [];
  const shells = [];
  const steel = () => makeMat(0xa7bdd4, { roughness: 0.31 });
  const blue = () => makeMat(0x417aab, { metalness: 0.58 });
  const copper = () => makeMat(0xc68656, { metalness: 0.63 });
  const casing = () => makeMat(0x95c3e7, { transparent: true, opacity: 0.23, depthWrite: false });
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

  function ring(group, x, radius, surface, shell = false) {
    const mesh = new T.Mesh(new T.TorusGeometry(radius, 0.025, 10, 48), surface);
    mesh.rotation.y = Math.PI / 2;
    add(group, mesh, x, shell);
  }

  function bladedDisk(group, x, count, geo, pitch, surface) {
    const mesh = new T.InstancedMesh(geo, surface, count);
    const spin = new T.Group();
    spin.position.x = x;
    group.add(spin);
    for (let i = 0; i < count; i += 1) {
      transform.rotation.set(2 * Math.PI * i / count, 0, 0);
      transform.rotateY(pitch);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
    }
    add(spin, mesh);
    return spin;
  }

  function coreStage(group, x, radius, surface) {
    const blades = new T.BoxGeometry(0.06, 0.22, 0.105);
    blades.translate(0, radius - 0.10, 0);
    const rotor = bladedDisk(group, x, 18, blades, 0.53, surface);
    add(rotor, cylinder(radius - 0.18, radius - 0.18, 0.09, surface));
    return rotor;
  }

  const propeller = section('propeller', '螺旋桨', '将轴功率转换为桨推力。当前巡航估算使用工况台的真空速与桨效率。', -2.62, 1.1, -0.85);
  const blade = new T.Shape();
  blade.moveTo(-0.06, 0.18);
  blade.quadraticCurveTo(-0.20, 0.82, -0.12, 1.36);
  blade.quadraticCurveTo(-0.08, 1.57, 0.04, 1.51);
  blade.quadraticCurveTo(0.23, 1.09, 0.12, 0.36);
  blade.lineTo(0.06, 0.18);
  blade.closePath();
  const bladeGeo = new T.ExtrudeGeometry(blade, { depth: 0.045, bevelEnabled: true, bevelSize: 0.022, bevelThickness: 0.013, bevelSegments: 2, curveSegments: 12 });
  const turboprop = id === 'turboprop';
  let bladeSurface = steel();
  if (!turboprop) {
    const positions = bladeGeo.attributes.position;
    const colors = [];
    const graphite = new T.Color(0x414b55);
    const tip = new T.Color(0xd5c58e);
    for (let i = 0; i < positions.count; i++) {
      const span = T.MathUtils.clamp((positions.getY(i) - 0.18) / 1.36, 0, 1);
      const pitch = 0.93 + 0.50 * span;
      const chord = positions.getX(i);
      const thickness = (positions.getZ(i) - 0.0225) * (1 - 0.48 * span);
      positions.setXYZ(i, chord * Math.cos(pitch) + thickness * Math.sin(pitch),
        positions.getY(i), -chord * Math.sin(pitch) + thickness * Math.cos(pitch) + 0.11 * span * span);
      const color = span > 0.92 ? tip : graphite;
      colors.push(color.r, color.g, color.b);
    }
    bladeGeo.computeVertexNormals();
    bladeGeo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    bladeSurface = makeMat(0xffffff, { metalness: 0.28, roughness: 0.44, vertexColors: true });
  }
  const propRotor = bladedDisk(propeller, -2.62, turboprop ? 6 : 3, bladeGeo, turboprop ? 0.50 : 0, bladeSurface);
  add(propRotor, lathe([[0, -0.40], [0.10, -0.33], [0.21, -0.11], [0.23, 0.12], [0, 0.12]], turboprop ? blue() : steel()));
  if (!turboprop) ring(propRotor, 0.10, 0.22, steel());
  const propReference = new T.Mesh(
    new T.TorusGeometry(1.54, 0.012, 8, 72),
    new T.MeshBasicMaterial({ color: 0xecc575, transparent: true, opacity: 0.75, depthWrite: false })
  );
  propReference.position.x = -2.62;
  propReference.rotation.y = Math.PI / 2;
  propReference.visible = false;
  propeller.add(propReference);
  const rotors = [propRotor];

  if (turboprop) {
    const gearbox = section('gearbox', '减速器', '把高速涡轮轴的动力传给低转速螺旋桨。齿轮和主轴随剖切显示。', -1.73, 0.55, -0.45);
    add(gearbox, cylinder(0.11, 0.11, 1.30, steel()), -2.08);
    add(gearbox, lathe([[0.31, -2.02], [0.54, -1.85], [0.54, -1.47], [0.38, -1.35]], casing()), 0, true);
    for (const x of [-1.85, -1.47]) ring(gearbox, x, 0.54, blue(), true);
    add(gearbox, cylinder(0.39, 0.39, 0.16, copper(), 24), -1.67);
    const tooth = new T.BoxGeometry(0.15, 0.08, 0.085);
    tooth.translate(0, 0.39, 0);
    bladedDisk(gearbox, -1.67, 24, tooth, 0, steel());

    const turbine = section('powerTurbine', '动力涡轮', '从燃气中提取功，并通过传动轴输出给螺旋桨。桨推力在本实验中由轴功率估算。', -0.78, 0.62, -0.10);
    add(turbine, cylinder(0.085, 0.085, 1.1, steel()), -0.88);
    for (const x of [-1.22, -0.93, -0.60]) rotors.push(coreStage(turbine, x, 0.49, copper()));
    add(turbine, lathe([[0.47, -1.39], [0.57, -1.23], [0.59, -0.52], [0.48, -0.34]], casing()), 0, true);
    ring(turbine, -0.52, 0.59, steel(), true);

    const combustor = section('burner', '燃烧室', '在压缩空气中燃烧燃油，为涡轮提供高温燃气。铜色表示结构区段。', 0.17, 0.68, 0.35);
    add(combustor, lathe([[0.34, -0.40], [0.50, -0.11], [0.51, 0.33], [0.32, 0.63]], copper()));
    add(combustor, lathe([[0.48, -0.41], [0.64, -0.09], [0.63, 0.37], [0.46, 0.65]], casing()), 0, true);
    for (const x of [-0.07, 0.34]) ring(combustor, x, 0.63, steel(), true);

    const compressor = section('compressor', '压气机', '为燃烧室提供压缩空气。可旋转并剖切观察各级叶片。', 1.3, 0.66, 0.78);
    add(compressor, cylinder(0.09, 0.09, 1.5, steel()), 1.23);
    for (let i = 0; i < 5; i += 1) rotors.push(coreStage(compressor, 0.70 + i * 0.27, 0.36 + i * 0.033, steel()));
    add(compressor, lathe([[0.43, 0.56], [0.55, 1.05], [0.57, 1.72], [0.46, 2.05]], casing()), 0, true);
    ring(compressor, 1.94, 0.51, blue(), true);
  } else {
    const motor = section('motor', '巡航电机', '电机将电功率转换成轴功率。剖切可看到定子线圈和转子。', -1.18, 0.68, -0.15);
    add(motor, cylinder(0.10, 0.10, 1.47, steel()), -1.91);
    const rotor = new T.Group();
    motor.add(rotor);
    add(rotor, cylinder(0.29, 0.29, 1.0, steel()), -1.22);
    rotors.push(rotor);
    const iron = makeMat(0x58616a, { metalness: 0.85, roughness: 0.38 });
    const magnets = new T.BoxGeometry(0.80, 0.046, 0.11);
    magnets.translate(0, 0.295, 0);
    bladedDisk(rotor, -1.22, 12, magnets, 0, iron);

    // Each elongated loop wraps around a stationary axial tooth.
    const windingPath = new T.CatmullRomCurve3([
      [-0.37, 0.40, -0.065], [0.37, 0.40, -0.065], [0.43, 0.41, 0],
      [0.37, 0.40, 0.065], [-0.37, 0.40, 0.065], [-0.43, 0.41, 0]
    ].map(point => new T.Vector3(...point)), true, 'centripetal');
    const enamel = makeMat(0xb36a39, { metalness: 0.72, roughness: 0.32 });
    for (let turn = 0; turn < 3; turn++) {
      const winding = new T.TubeGeometry(windingPath, 48, 0.017, 8, true);
      bladedDisk(motor, -1.22, 12, winding, 0, enamel);
      if (turn < 2) {
        // Instances share each turn's geometry; offset the next turn separately.
        windingPath.points.forEach(point => { point.y += 0.027; });
      }
    }
    for (const x of [-1.70, -0.75]) ring(motor, x, 0.53, steel(), true);
    add(motor, lathe([[0.37, -1.95], [0.53, -1.75], [0.53, -0.72], [0.39, -0.6]], casing()), 0, true);

    const inverter = section('inverter', '逆变器', '将电池直流电变换为电机所需的交流电，并控制输出。', -0.09, 0.56, 0.28);
    add(inverter, new T.Mesh(new T.BoxGeometry(0.86, 0.64, 0.94), iron), -0.08, true);
    for (let i = 0; i < 6; i += 1) {
      const fin = add(inverter, new T.Mesh(new T.BoxGeometry(0.07, 0.16, 0.80), steel()), -0.42 + i * 0.13, true);
      fin.position.y = 0.36;
    }
    const boards = makeMat(0x24645b, { metalness: 0.2 });
    add(inverter, new T.Mesh(new T.BoxGeometry(0.70, 0.045, 0.73), boards), -0.06);

    const moduleSurface = makeMat(0x323a40, { metalness: 0.25, roughness: 0.55 });
    for (const x of [-0.27, -0.06, 0.15]) {
      const module = add(inverter, new T.Mesh(new T.BoxGeometry(0.13, 0.10, 0.39), moduleSurface), x);
      module.position.y = 0.07;
    }
    const battery = section('battery', '电池组', '为逆变器提供电能。本实验计算单台电机的轴功率余量。', 1.37, 0.56, 0.75);
    add(battery, new T.Mesh(new T.BoxGeometry(1.98, 0.77, 1.12), casing()), 1.40, true);
    const cellSurface = makeMat(0x527570, { metalness: 0.52, roughness: 0.39 });
    const cell = new T.BoxGeometry(0.29, 0.58, 0.83);
    const terminal = new T.CylinderGeometry(0.044, 0.044, 0.065, 12);
    const contacts = steel();
    for (let i = 0; i < 5; i++) {
      const x = 0.69 + i * 0.35;
      add(battery, new T.Mesh(cell, cellSurface), x);
      for (const z of [-0.28, 0.28]) {
        add(battery, new T.Mesh(terminal, contacts), x).position.set(x, 0.324, z);
      }
    }
    for (const z of [-0.28, 0.28]) {
      const bus = add(battery, new T.Mesh(new T.BoxGeometry(1.79, 0.05, 0.085), copper()), 1.40);
      bus.position.set(1.40, 0.323, z);
    }
  }

  return { root, parts, meshes, shells, rotors, propReference };
};
