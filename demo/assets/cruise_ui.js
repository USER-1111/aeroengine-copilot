window.bindCruiseControls = function (onUpdate) {
  const { evaluate, diameterBounds } = window.AERO_CRUISE_MODELS;
  const $ = (id) => document.getElementById(id);
  const speed = $('cruiseSpeed');
  const efficiency = $('propEfficiency');
  const demand = $('thrustDemand');
  const diameter = $('propDiameter');
  const verdict = $('cruiseVerdict');
  const source = $('cruiseSource');
  const saved = new Map();
  let profile;
  [diameter.min, diameter.max] = diameterBounds;

  function refresh() {
    const inputs = { speedKt: speed.valueAsNumber, efficiencyPct: efficiency.valueAsNumber,
      demandKn: demand.valueAsNumber, diameterPct: diameter.valueAsNumber };
    const result = evaluate(profile, inputs);
    const digits = profile.maxShaftKw < 100 ? 2 : 1;
    const fits = result.reserveKw >= 0;
    saved.set(profile.id, inputs);
    $('speedValue').textContent = inputs.speedKt + ' kt';
    $('efficiencyValue').textContent = inputs.efficiencyPct + '%';
    $('demandValue').textContent = inputs.demandKn.toFixed(2) + ' kN';
    $('propDiameterValue').textContent = inputs.diameterPct + '% · ' + result.diameterM.toFixed(2) + ' m';
    $('requiredPower').textContent = result.requiredShaftKw.toFixed(digits);
    $('powerReserve').textContent = result.reserveKw.toFixed(digits);
    $('powerReserve').parentElement.classList.toggle('warn', !fits);
    verdict.dataset.fits = fits;
    verdict.textContent = fits ? '满足单台巡航推力要求' : '所需轴功率超出设定上限';
    $('propDiameterComparison').textContent = [
      '基准 100% → 当前 ' + inputs.diameterPct + '%',
      '桨盘面积 ' + result.referenceArea.toFixed(2) + ' → ' + result.diskAreaM2.toFixed(2) + ' m²',
      '所需轴功率 ' + result.referenceRequiredKw.toFixed(digits) + ' → ' + result.requiredShaftKw.toFixed(digits) + ' kW'
    ].join('\n');
    onUpdate(inputs, result);
  }

  function loadValues(inputs) {
    speed.value = inputs.speedKt;
    efficiency.value = inputs.efficiencyPct;
    demand.value = inputs.demandKn;
    diameter.value = inputs.diameterPct ?? 100;
    refresh();
  }

  $('cruiseControls').addEventListener('input', refresh);
  $('cruiseReset').addEventListener('click', () => loadValues(profile));
  function setDiameter(percent) {
    diameter.value = percent;
    $('propellerLab').open = true;
    refresh();
  }
  $('propDiameterExample').addEventListener('click', () => setDiameter(110));
  $('propDiameterReset').addEventListener('click', () => setDiameter(100));

  function select(next) {
    profile = next;
    // Reset both ends before assigning a new interval on the shared slider.
    speed.min = '';
    speed.max = '';
    [speed.min, speed.max] = profile.speedBounds;
    demand.max = profile.maxDemandKn;
    demand.step = profile.demandStep;
    $('cruiseAssumption').textContent = profile.assumption;
    source.textContent = profile.source;
    source.href = profile.sourceUrl;
    loadValues(saved.get(profile.id) || profile);
  }
  return { select, setDiameter };
};
