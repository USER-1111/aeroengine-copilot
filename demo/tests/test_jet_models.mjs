/* 航发智擎 · 多构型喷气发动机 0D 模型自动化验证（test_jet_models.mjs） */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../assets/jet_models.js');

const { profiles, evaluate, isaAtm } = M;

// 1. 确认 3 款新构型均已注册且字段完整
const ids = ['widebody_turbofan', 'fighter_turbofan', 'turbojet'];
for (const id of ids) {
  const p = profiles[id];
  assert.ok(p, `missing profile ${id}`);
  assert.ok(p.name && p.mission && p.source && p.assumption, `incomplete metadata for ${id}`);
  assert.ok(p.presets.idle && p.presets.cruise && p.presets.takeoff, `missing presets for ${id}`);
}
console.log('[PASS] 1. All 3 jet profiles registered with complete metadata & presets');

// 2. ISA 标准大气：含 11 km 对流层顶与平流层恒温段
const sl = isaAtm(0);
const t11 = isaAtm(11000);
const t16 = isaAtm(16000);
assert.ok(Math.abs(sl.T - 288.15) < 0.01 && Math.abs(sl.P - 101325) < 1);
assert.ok(Math.abs(t11.T - 216.65) < 0.1);
assert.ok(Math.abs(t16.T - 216.65) < 0.01 && t16.P < t11.P * 0.5);
console.log('[PASS] 2. ISA atmosphere (0–20 km including 11 km tropopause) verified');

// 3. 宽体超大涵道比涡扇（GE90-115B 级）：海平面静推力 ~480–530 kN，高涵道比、低巡航耗油
const wb = profiles.widebody_turbofan;
const wbIdle = evaluate(wb, wb.presets.idle);
const wbCruise = evaluate(wb, wb.presets.cruise);
const wbSL = evaluate(wb, { n1: 100, h: 0, ma: 0, t4: 1980 });
assert.ok(wbSL.F >= 470 && wbSL.F <= 540, `widebody SL static F=${wbSL.F.toFixed(1)} out of expected 470–540 kN`);
assert.ok(wbIdle.F < wbCruise.F && wbCruise.F < wbSL.F, 'widebody thrust ordering idle < cruise < takeoff');
assert.ok(wbSL.bpr >= 8.5 && wbSL.opr >= 40, `widebody BPR=${wbSL.bpr}, OPR=${wbSL.opr}`);
console.log(`[PASS] 3. Widebody turbofan: SL=${wbSL.F.toFixed(1)} kN, cruise=${wbCruise.F.toFixed(1)} kN (SFC=${wbCruise.sfc.toFixed(1)}), OPR=${wbSL.opr.toFixed(1)}, BPR=${wbSL.bpr.toFixed(1)}`);

// 4. 加力低涵道比战斗机涡扇（F110-GE-129 级）：开加力推力跃升 45–80%，SFC 飙升 1.8–2.8x
const fg = profiles.fighter_turbofan;
const fgDry = evaluate(fg, { n1: 100, h: 0, ma: 0, ab: 0 });
const fgWet = evaluate(fg, { n1: 100, h: 0, ma: 0, ab: 100 });
const fgDash = evaluate(fg, fg.presets.takeoff);
const abBoost = fgWet.F / fgDry.F;
const sfcRatio = fgWet.sfc / fgDry.sfc;
assert.ok(fgDry.F >= 70 && fgDry.F <= 90, `fighter dry F=${fgDry.F.toFixed(1)}`);
assert.ok(abBoost >= 1.45 && abBoost <= 1.85, `fighter AB boost=${abBoost.toFixed(2)}x`);
assert.ok(sfcRatio >= 1.8 && sfcRatio <= 2.8, `fighter AB SFC ratio=${sfcRatio.toFixed(2)}x`);
assert.ok(fgDash.F > 100 && fgDash.abActive === 1, `fighter supersonic dash F=${fgDash.F.toFixed(1)}`);
console.log(`[PASS] 4. Fighter turbofan: dry=${fgDry.F.toFixed(1)} kN -> AB100=${fgWet.F.toFixed(1)} kN (${abBoost.toFixed(2)}x, SFC ${sfcRatio.toFixed(2)}x), Ma1.45 dash=${fgDash.F.toFixed(1)} kN`);

// 5. 单轴无外涵涡喷（J79 级）：BPR = 0，亚声速巡航 SFC 明显高于宽体涡扇，Ma 1.8 超声速推力充沛
const tj = profiles.turbojet;
const tjSL = evaluate(tj, { n1: 100, h: 0, ma: 0, t4: 1520 });
const tjSub = evaluate(tj, tj.presets.cruise);
const tjSup = evaluate(tj, tj.presets.takeoff);
assert.equal(tjSL.bpr, 0, 'turbojet must have BPR = 0');
assert.ok(tjSL.F >= 45 && tjSL.F <= 65, `turbojet SL F=${tjSL.F.toFixed(1)}`);
assert.ok(tjSub.sfc > wbCruise.sfc * 1.4, `turbojet subsonic SFC (${tjSub.sfc.toFixed(1)}) should be much higher than widebody (${wbCruise.sfc.toFixed(1)})`);
assert.ok(tjSup.F > tjSub.F && tjSup.nozzleMach > 1.8, `turbojet supersonic Ma1.8 F=${tjSup.F.toFixed(1)}`);
console.log(`[PASS] 5. Single-spool turbojet: SL=${tjSL.F.toFixed(1)} kN, BPR=0, subsonic SFC=${tjSub.sfc.toFixed(1)} >> widebody ${wbCruise.sfc.toFixed(1)}, Ma1.8=${tjSup.F.toFixed(1)} kN`);

// 6. 极端输入鲁棒性：全包线边界无 NaN / Infinity，超低转速开加力触发提醒
for (const id of ids) {
  const p = profiles[id];
  const samples = [
    { n1: -10, h: -500, ma: -1, t4: 500, ab: -20 },
    { n1: 150, h: 25000, ma: 3.0, t4: 3000, ab: 200 },
    { n1: p.envelope.n1[0], h: p.envelope.h[1], ma: p.envelope.ma[1], t4: p.defaults.t4, ab: 50 }
  ];
  for (const s of samples) {
    const r = evaluate(p, s);
    for (const k of ['F', 'egt', 'sfc', 'opr', 'bpr', 'mf', 'nozzleMach']) {
      assert.ok(Number.isFinite(r[k]), `${id} returned non-finite ${k}=${r[k]}`);
    }
  }
}
const lowN1Ab = evaluate(fg, { n1: 45, h: 0, ma: 0, ab: 80 });
assert.equal(lowN1Ab.abActive, 0, 'afterburner should not ignite below N1 70%');
assert.ok(lowN1Ab.alerts.length > 0, 'low N1 afterburner should emit warning');
console.log('[PASS] 6. Boundary resilience & safety alerts verified (0 NaN/Inf)');

console.log('\nALL 6 MULTI-CONFIGURATION JET MODEL CHECKS PASSED.');
