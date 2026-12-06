/* 航发智擎 · 多构型喷气发动机工况台控件（与 cruise_ui.js 对称） */
window.bindJetControls = function (onUpdate) {
  const { evaluate } = window.AERO_JET_MODELS;
  const $ = (id) => document.getElementById(id);

  const n1El = $('jetN1');
  const hEl = $('jetH');
  const maEl = $('jetMa');
  const t4El = $('jetT4');
  const abEl = $('jetAb');
  const t4Wrap = $('jetT4Wrap');
  const abWrap = $('jetAbWrap');
  const source = $('jetSource');
  const saved = new Map();
  let profile = null;

  function readInputs() {
    return {
      n1: n1El.valueAsNumber,
      h: hEl.valueAsNumber,
      ma: maEl.valueAsNumber,
      t4: profile.hasAfterburner ? profile.design.t4Design : t4El.valueAsNumber,
      ab: profile.hasAfterburner ? abEl.valueAsNumber : 0
    };
  }

  function refresh() {
    if (!profile) return;
    const inputs = readInputs();
    const result = evaluate(profile, inputs);
    saved.set(profile.id, inputs);

    $('jetN1Value').textContent = inputs.n1.toFixed(0) + '%';
    $('jetHValue').textContent = inputs.h.toFixed(0) + ' m';
    $('jetMaValue').textContent = 'Ma ' + inputs.ma.toFixed(2);
    if (profile.hasAfterburner) {
      $('jetAbValue').textContent = inputs.ab > 0 ? inputs.ab.toFixed(0) + '%（加力开）' : '0%（干推）';
    } else {
      $('jetT4Value').textContent = inputs.t4.toFixed(0) + ' K';
    }

    const metaBits = [
      '涵道比 BPR ' + result.bpr.toFixed(2),
      '喷口 Ma ' + result.nozzleMach.toFixed(2),
      '耗油 ' + result.mf.toFixed(2) + ' kg/s'
    ];
    if (result.abActive > 0) metaBits.push('加力燃气 ' + result.exhaustTempC.toFixed(0) + '°C');
    $('jetMeta').textContent = metaBits.join(' · ');

    const alertBox = $('jetAlert');
    if (result.alerts.length) {
      alertBox.hidden = false;
      alertBox.dataset.level = result.alerts[0].level;
      alertBox.textContent = result.alerts.map((a) => a.text).join('；');
    } else {
      alertBox.hidden = true;
      alertBox.textContent = '';
    }

    onUpdate(inputs, result);
  }

  function loadValues(vals) {
    n1El.value = vals.n1;
    hEl.value = vals.h;
    maEl.value = vals.ma;
    if (profile.hasAfterburner) {
      abEl.value = vals.ab ?? 0;
    } else {
      t4El.value = vals.t4 ?? profile.defaults.t4;
    }
    refresh();
  }

  $('jetControls').addEventListener('input', refresh);
  $('jetPresetIdle').addEventListener('click', () => profile && loadValues(profile.presets.idle));
  $('jetPresetCruise').addEventListener('click', () => profile && loadValues(profile.presets.cruise));
  $('jetPresetTakeoff').addEventListener('click', () => profile && loadValues(profile.presets.takeoff));
  $('jetReset').addEventListener('click', () => profile && loadValues(profile.defaults));

  function select(next) {
    profile = next;
    const env = profile.envelope;

    n1El.min = ''; n1El.max = '';
    [n1El.min, n1El.max] = env.n1;

    hEl.min = ''; hEl.max = '';
    [hEl.min, hEl.max] = env.h;

    maEl.min = ''; maEl.max = '';
    [maEl.min, maEl.max] = env.ma;

    t4Wrap.hidden = profile.hasAfterburner;
    abWrap.hidden = !profile.hasAfterburner;
    if (!profile.hasAfterburner && env.t4) {
      t4El.min = ''; t4El.max = '';
      [t4El.min, t4El.max] = env.t4;
    } else {
      abEl.min = 0; abEl.max = 100;
    }

    $('jetPresetIdle').textContent = profile.presets.idle.label;
    $('jetPresetCruise').textContent = profile.presets.cruise.label;
    $('jetPresetTakeoff').textContent = profile.presets.takeoff.label;
    $('jetAssumption').textContent = profile.assumption;
    source.textContent = profile.source;
    source.href = profile.sourceUrl;

    loadValues(saved.get(profile.id) || profile.defaults);
  }

  return { select, loadValues };
};
