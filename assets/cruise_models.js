(function (root) {
  'use strict';

  const profiles = Object.freeze({
    turboprop: Object.freeze({
      id: 'turboprop',
      name: '支线涡桨',
      mission: '支线运输 · 24,000 ft · 270 kt 真空速参考',
      speedKt: 270,
      speedBounds: [215, 290],
      maxShaftKw: 1600,
      diameterM: 3.9,
      densityKgM3: 0.57,
      efficiencyPct: 82,
      demandKn: 8,
      demandStep: 0.1,
      maxDemandKn: 14,
      source: 'ATR 72-600 公开巡航资料',
      sourceUrl: 'https://www.atr-aircraft.com/wp-content/uploads/2022/06/ATR_Fiche72-600-3.pdf',
      assumption: '1,600 kW 是教学场景设定的单台可用轴功率。只估算螺旋桨推力，涡轮尾喷推力略去。'
    }),
    electric: Object.freeze({
      id: 'electric',
      name: '轻型电动螺旋桨',
      mission: '轻型短途飞行 · 8,000 ft · 150 kt 真空速参考',
      speedKt: 150,
      speedBounds: [105, 165],
      maxShaftKw: 40,
      diameterM: 1.5,
      densityKgM3: 0.96,
      efficiencyPct: 78,
      demandKn: 0.35,
      demandStep: 0.01,
      maxDemandKn: 0.65,
      source: 'NASA X-57 公开巡航设计',
      sourceUrl: 'https://ntrs.nasa.gov/citations/20180003474',
      assumption: '40 kW 是教学场景设定的单台可用轴功率，涵盖一台巡航电机驱动的螺旋桨。电池容量及电损耗未纳入计算。'
    })
  });

  const diameterBounds = Object.freeze([90, 110]);

  // Axial actuator disk: T = 2 ρ A v_i (V + v_i), and ideal power = T (V + v_i).
  function inducedSpeed(thrustKn, speedMps, density, areaM2) {
    const q = thrustKn * 1000 / (2 * density * areaM2);
    return 2 * q / (Math.sqrt(speedMps ** 2 + 4 * q) + speedMps);
  }

  function evaluate(profile, { speedKt, efficiencyPct, demandKn, diameterPct = 100 }) {
    const [minSpeed, maxSpeed] = profile.speedBounds;
    if (![speedKt, efficiencyPct, demandKn, diameterPct].every(Number.isFinite) ||
        speedKt < minSpeed || speedKt > maxSpeed ||
        efficiencyPct < 60 || efficiencyPct > 90 ||
        demandKn < 0 || demandKn > profile.maxDemandKn ||
        diameterPct < diameterBounds[0] || diameterPct > diameterBounds[1]) {
      throw new RangeError('巡航输入超出教学实验范围');
    }

    const speedMps = speedKt * 1852 / 3600;
    const density = profile.densityKgM3;
    const referenceArea = Math.PI * (profile.diameterM / 2) ** 2;
    const diameterM = profile.diameterM * diameterPct / 100;
    const diskAreaM2 = Math.PI * (diameterM / 2) ** 2;
    const powerAt = (thrust, area) => thrust * (speedMps + inducedSpeed(thrust, speedMps, density, area));

    // Calibrate at the baseline disk and power limit using the reference effective efficiency.
    const referenceThrust = profile.maxShaftKw * (efficiencyPct / 100) / speedMps;
    const diskPowerLimit = powerAt(referenceThrust, referenceArea);
    const diskPowerFraction = diskPowerLimit / profile.maxShaftKw;
    const referenceRequiredKw = powerAt(demandKn, referenceArea) / diskPowerFraction;
    const requiredShaftKw = powerAt(demandKn, diskAreaM2) / diskPowerFraction;

    let low = 0, high = diskPowerLimit / speedMps;
    for (let i = 0; i < 32; i += 1) {
      const thrust = (low + high) / 2;
      if (powerAt(thrust, diskAreaM2) <= diskPowerLimit) low = thrust;
      else high = thrust;
    }
    const availableThrustKn = (low + high) / 2;
    const reserveKw = profile.maxShaftKw - requiredShaftKw;
    return { availableThrustKn, requiredShaftKw, reserveKw, diameterM, diskAreaM2, referenceArea,
      referenceRequiredKw, shaftDeltaKw: requiredShaftKw - referenceRequiredKw };
  }

  const models = { profiles, diameterBounds, evaluate };
  if (typeof module !== 'undefined' && module.exports) module.exports = models;
  else root.AERO_CRUISE_MODELS = models;
})(globalThis);
