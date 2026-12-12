/* 航发智擎 · 多构型喷气发动机 0D 热力循环模型（Role C）
 * 职责：
 *   提供宽体超大涵道比涡扇、加力低涵道比战斗机涡扇、单轴无外涵涡喷三款
 *   与现有窄体涡扇结构与参数量级截然不同的发动机模型，供模型库、3D 建模与工况台共用。
 *
 * 物理口径：
 *   - 标准大气 ISA（含 11 km 对流层顶与平流层恒温段，0–20 km）
 *   - 超声速进气道总压恢复（MIL-E-5008B：Ma > 1 时 η_r = 1 - 0.075·(Ma - 1)^1.35）
 *   - 0D 稳态布雷顿循环（风扇/外涵分流 + 核心压气机 + 燃烧室 + 涡轮功平衡 + 可选加力燃烧室 + 收扩喷管）
 *   - 全部数字为基于公开资料校准的教学演示量级，非真实型号台架试验数据。
 */
(function (root) {
  'use strict';

  const R_GAS = 287.05;
  const CP_AIR = 1004.5;
  const GAMMA_C = 1.4;
  const CP_GAS = 1148.0;
  const GAMMA_H = 1.333;
  const LHV = 43.0e6;

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  // 标准大气 ISA（0–20,000 m，含 11 km 对流层顶）
  function isaAtm(h) {
    const alt = clamp(h, 0, 20000);
    if (alt <= 11000) {
      const T = 288.15 - 0.0065 * alt;
      const P = 101325 * Math.pow(T / 288.15, 5.25588);
      return { T, P, rho: P / (R_GAS * T) };
    }
    const T11 = 216.65;
    const P11 = 22632.1;
    const P = P11 * Math.exp(-9.80665 * (alt - 11000) / (R_GAS * T11));
    return { T: T11, P, rho: P / (R_GAS * T11) };
  }

  const profiles = Object.freeze({
    widebody_turbofan: Object.freeze({
      id: 'widebody_turbofan',
      name: '宽体超大涵道比涡扇',
      mission: '远程宽体客机 · 35,000 ft / Ma 0.84 · 超大风扇低耗油',
      source: 'GE90-115B 公开适航资料（FAA/EASA TCDS）',
      sourceUrl: 'https://www.easa.europa.eu/en/document-library/type-certificates/engine-cs-e',
      assumption: '参考 GE90-115B 教学量级（风扇直径 3.25 m、设计涵道比 9.0、总压比 ~42、海平面起飞 ~510 kN）。0D 稳态循环不计引气与安装阻力。',
      hasAfterburner: false,
      design: Object.freeze({
        bpr: 9.0,
        oprDesign: 42.0,
        fanPrDesign: 1.58,
        mDotDesign: 1580,
        t4Design: 1980,
        etaFan: 0.91,
        etaComp: 0.89,
        etaTurb: 0.91,
        etaNoz: 0.975,
        egtRedline: 1020
      }),
      envelope: Object.freeze({
        n1: [20, 100],
        h: [0, 13000],
        ma: [0, 0.88],
        t4: [1650, 2050]
      }),
      defaults: Object.freeze({ n1: 86, h: 10668, ma: 0.84, t4: 1840, ab: 0 }),
      presets: Object.freeze({
        idle: Object.freeze({ label: '地面慢车', n1: 24, h: 0, ma: 0, t4: 1700, ab: 0 }),
        cruise: Object.freeze({ label: '远程巡航', n1: 86, h: 10668, ma: 0.84, t4: 1840, ab: 0 }),
        takeoff: Object.freeze({ label: '满载起飞', n1: 100, h: 0, ma: 0.22, t4: 1980, ab: 0 })
      })
    }),

    fighter_turbofan: Object.freeze({
      id: 'fighter_turbofan',
      name: '加力低涵道比战机涡扇',
      mission: '超声速战斗机 · Ma 0–2.0 · 加力燃烧室与可调收扩喷管',
      source: 'F110-GE-129 / NASA Glenn 公开教学参数',
      sourceUrl: 'https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/afterburning-turbofan/',
      assumption: '参考 F110-GE-129 教学量级（低涵道比 0.76、总压比 ~30.7、干推 ~79 kN、满加力 ~125 kN）。开启加力后喷口扩张、推力大幅跃升但耗油率翻倍。',
      hasAfterburner: true,
      design: Object.freeze({
        bpr: 0.76,
        oprDesign: 30.7,
        fanPrDesign: 3.2,
        mDotDesign: 108,
        t4Design: 1780,
        t7Max: 2280,
        etaFan: 0.87,
        etaComp: 0.86,
        etaTurb: 0.89,
        etaNoz: 0.96,
        etaAb: 0.90,
        egtRedline: 1050
      }),
      envelope: Object.freeze({
        n1: [30, 100],
        h: [0, 15000],
        ma: [0, 2.0],
        ab: [0, 100]
      }),
      defaults: Object.freeze({ n1: 100, h: 0, ma: 0.25, t4: 1780, ab: 0 }),
      presets: Object.freeze({
        idle: Object.freeze({ label: '地面慢车', n1: 35, h: 0, ma: 0, t4: 1780, ab: 0 }),
        cruise: Object.freeze({ label: '军推巡航', n1: 86, h: 11000, ma: 0.85, t4: 1780, ab: 0 }),
        takeoff: Object.freeze({ label: '满加力冲刺', n1: 100, h: 6000, ma: 1.45, t4: 1780, ab: 100 })
      })
    }),

    turbojet: Object.freeze({
      id: 'turbojet',
      name: '单轴无外涵涡喷',
      mission: '经典超声速构型 · 无外涵道（BPR = 0）· 高喷流速度对比',
      source: 'GE J79 / NASA Glenn 涡喷教学模型',
      sourceUrl: 'https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/turbojet-engine/',
      assumption: '参考 J79 干推力教学量级（单轴无外涵 BPR = 0、总压比 ~13.5、海平面干推 ~54 kN）。高速推力保持好，但亚声速推进效率低于大涵道比涡扇。',
      hasAfterburner: false,
      design: Object.freeze({
        bpr: 0.0,
        oprDesign: 13.5,
        fanPrDesign: 1.0,
        mDotDesign: 60,
        t4Design: 1520,
        etaFan: 0.88,
        etaComp: 0.85,
        etaTurb: 0.88,
        etaNoz: 0.96,
        egtRedline: 920
      }),
      envelope: Object.freeze({
        n1: [30, 100],
        h: [0, 16000],
        ma: [0, 2.0],
        t4: [1250, 1680]
      }),
      defaults: Object.freeze({ n1: 92, h: 11000, ma: 1.2, t4: 1520, ab: 0 }),
      presets: Object.freeze({
        idle: Object.freeze({ label: '地面慢车', n1: 36, h: 0, ma: 0, t4: 1350, ab: 0 }),
        cruise: Object.freeze({ label: '亚声速巡航', n1: 85, h: 10668, ma: 0.80, t4: 1460, ab: 0 }),
        takeoff: Object.freeze({ label: '超声速巡航', n1: 98, h: 14000, ma: 1.80, t4: 1580, ab: 0 })
      })
    })
  });

  function evaluate(profile, rawInputs) {
    if (!profile || !profile.design) throw new Error('未知喷气发动机配置');
    const d = profile.design;
    const env = profile.envelope;

    const n1 = clamp(Number(rawInputs.n1 ?? profile.defaults.n1), env.n1[0], env.n1[1]);
    const h = clamp(Number(rawInputs.h ?? profile.defaults.h), env.h[0], env.h[1]);
    const ma = clamp(Number(rawInputs.ma ?? profile.defaults.ma), env.ma[0], env.ma[1]);
    const ab = profile.hasAfterburner
      ? clamp(Number(rawInputs.ab ?? 0), 0, 100)
      : 0;
    const t4Max = profile.hasAfterburner
      ? d.t4Design
      : clamp(Number(rawInputs.t4 ?? profile.defaults.t4), env.t4[0], env.t4[1]);

    // 1) 环境与进气道冲压恢复（含超声速激波损失 MIL-E-5008B）
    const atm = isaAtm(h);
    const a0 = Math.sqrt(GAMMA_C * R_GAS * atm.T);
    const v0 = ma * a0;
    const ramTempRatio = 1 + 0.5 * (GAMMA_C - 1) * ma * ma;
    const etaInlet = ma <= 1.0
      ? 0.99
      : Math.max(0.72, 0.99 * (1 - 0.075 * Math.pow(ma - 1.0, 1.35)));
    const T02 = atm.T * ramTempRatio;
    const P02 = atm.P * etaInlet * Math.pow(ramTempRatio, GAMMA_C / (GAMMA_C - 1));

    // 2) 转速映射：压比、流量与实际 T4
    const nNorm = n1 / 100;
    const opr = 1 + (d.oprDesign - 1) * Math.pow(nNorm, 2.05);
    const fpr = d.bpr > 0 ? 1 + (d.fanPrDesign - 1) * Math.pow(nNorm, 1.85) : 1.0;
    const cpr = Math.max(1.05, opr / fpr);

    // 修正流量按入口总压总温缩放
    const theta = T02 / 288.15;
    const delta = P02 / 101325;
    const mDotTotal = d.mDotDesign * (delta / Math.sqrt(theta)) * Math.pow(nNorm, 1.25);
    const bprEff = d.bpr > 0 ? d.bpr * (1 + 0.12 * (1 - nNorm)) : 0;
    const mDotCore = mDotTotal / (1 + bprEff);
    const mDotBypass = mDotTotal - mDotCore;

    // 3) 压缩过程：风扇 + 高压压气机
    const expC = (GAMMA_C - 1) / GAMMA_C;
    const T021 = T02 * (1 + (Math.pow(fpr, expC) - 1) / d.etaFan);
    const P021 = P02 * fpr;
    const T03 = T021 * (1 + (Math.pow(cpr, expC) - 1) / d.etaComp);
    const P03 = P021 * cpr;

    // 4) 燃烧室（实际 T4 随油门爬升，并保证高于 T03 + 120 K）
    const t4Throttle = 0.56 + 0.44 * Math.pow(nNorm, 1.45);
    const T04 = Math.max(T03 + 120, t4Max * t4Throttle);
    const P04 = P03 * 0.955; // 燃烧室总压损失 4.5%
    const fCore = Math.max(0.002, (CP_GAS * (T04 - T03)) / (0.985 * LHV));
    const mfCore = mDotCore * fCore;

    // 5) 涡轮功平衡（驱动核心压气机 + 风扇）
    const wComp = CP_AIR * (T03 - T021);
    const wFan = bprEff > 0 ? (1 + bprEff) * CP_AIR * (T021 - T02) : 0;
    const wTurb = (wComp + wFan) / 0.99; // 机械效率 99%
    const T05 = Math.max(atm.T + 80, T04 - wTurb / ((1 + fCore) * CP_GAS));
    const expH = GAMMA_H / (GAMMA_H - 1);
    const turbRatio = Math.max(0.25, 1 - (1 - T05 / T04) / d.etaTurb);
    const P05 = Math.max(atm.P * 1.04, P04 * Math.pow(turbRatio, expH));

    // 6) 核心喷管 / 加力燃烧室 + 外涵喷管
    let T07 = T05;
    let P07 = P05;
    let mfAb = 0;
    let mDotHot = mDotCore * (1 + fCore);
    let mDotCold = mDotBypass;

    if (profile.hasAfterburner && ab > 0 && n1 >= 70) {
      // 战斗机低涵道比混排进入加力燃烧室
      const abFrac = ab / 100;
      const Tmix = (mDotHot * CP_GAS * T05 + mDotCold * CP_AIR * T021) /
        (mDotHot * CP_GAS + mDotCold * CP_AIR);
      const Pmix = Math.max(atm.P * 1.08, Math.min(P05, P021) * 0.94);
      const targetT7 = Tmix + abFrac * Math.max(0, d.t7Max - Tmix);
      T07 = Math.max(Tmix, targetT7);
      P07 = Pmix * (1 - 0.04 * abFrac);
      const mTotalGas = mDotHot + mDotCold;
      const fAb = Math.max(0, (CP_GAS * (T07 - Tmix)) / (d.etaAb * LHV));
      mfAb = mTotalGas * fAb;
      mDotHot = mTotalGas + mfAb;
      mDotCold = 0;
    }

    // 热流喷口完全膨胀近似（可调收扩喷管或收敛喷管）
    const nprHot = Math.max(1.01, P07 / atm.P);
    const invExpH = (GAMMA_H - 1) / GAMMA_H;
    const tExitHot = T07 * (1 - d.etaNoz * (1 - Math.pow(1 / nprHot, invExpH)));
    const vJetHot = Math.sqrt(Math.max(0, 2 * CP_GAS * Math.max(0, T07 - tExitHot)));
    const aExitHot = Math.sqrt(GAMMA_H * R_GAS * Math.max(200, tExitHot));
    const nozzleMach = vJetHot / aExitHot;

    // 外涵冷喷口（非加力混排时）
    let vJetCold = 0;
    if (mDotCold > 0) {
      const nprCold = Math.max(1.01, (P021 * 0.985) / atm.P);
      const tExitCold = T021 * (1 - 0.97 * (1 - Math.pow(1 / nprCold, expC)));
      vJetCold = Math.sqrt(Math.max(0, 2 * CP_AIR * Math.max(0, T021 - tExitCold)));
    }

    // 7) 净推力、耗油率、EGT 与告警
    const thrustN = Math.max(
      0,
      mDotHot * vJetHot + mDotCold * vJetCold - mDotTotal * v0
    );
    const F = thrustN / 1000;
    const mfTotal = mfCore + mfAb; // kg/s
    const sfc = F > 0.5 ? (mfTotal * 3600) / F : 0; // kg/(kN·h)
    const egt = T05 - 273.15; // 涡轮后常规 EGT (°C)
    const exhaustTempC = T07 - 273.15;

    const alerts = [];
    if (egt > d.egtRedline) {
      alerts.push({ level: 'danger', text: 'EGT 超红线（>' + d.egtRedline + '°C），建议收油门或降低 T4' });
    }
    if (profile.hasAfterburner && ab > 0 && n1 < 70) {
      alerts.push({ level: 'warn', text: '低转速下加力未点火，推满 N1 ≥ 70% 后加力生效' });
    }
    if (F <= 0.5 && ma > 0.3) {
      alerts.push({ level: 'warn', text: '当前油门下净推力接近零，无法维持该马赫数平飞' });
    }

    return {
      F,
      egt,
      exhaustTempC,
      stations: { t3C: T03 - 273.15, t4C: T04 - 273.15, t5C: egt },
      sfc,
      opr,
      bpr: bprEff,
      mf: mfTotal,
      mDotTotal,
      vJetHot,
      nozzleMach,
      abActive: profile.hasAfterburner && ab > 0 && n1 >= 70 ? ab / 100 : 0,
      alerts
    };
  }

  const api = { profiles, evaluate, isaAtm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AERO_JET_MODELS = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
