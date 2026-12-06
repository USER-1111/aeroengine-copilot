(() => {
  const engines = [
    { id: 'turbofan', name: '双轴分开排气涡扇', mission: '窄体运输机高速巡航 · 3D 剖视与喷口参考实验' },
    ...Object.values(window.AERO_JET_MODELS?.profiles || {}),
    ...Object.values(window.AERO_CRUISE_MODELS.profiles)
  ];
  const library = document.getElementById('engineLibrary');
  const entries = document.getElementById('engineEntries');
  const open = document.getElementById('openEngineLibrary');

  function render() {
    const current = window.ENGINE_UI.getModelId();
    open.title = '当前模型：' + engines.find(engine => engine.id === current).name;
    entries.replaceChildren();
    for (const engine of engines) {
      const row = document.createElement('li');
      const active = engine.id === current;
      const title = document.createElement(active ? 'strong' : 'button');
      title.textContent = engine.name;
      if (active) {
        title.setAttribute('aria-current', 'true');
        const status = document.createElement('small');
        status.textContent = '当前模型';
        title.append(status);
      } else {
        title.type = 'button';
        title.addEventListener('click', () => {
          if (window.ENGINE_UI.selectModel(engine.id).ok) {
            library.close();
            render();
            open.focus();
          }
        });
      }
      const description = document.createElement('p');
      description.textContent = engine.mission;
      row.append(title, description);
      entries.append(row);
    }
  }

  render();
  open.addEventListener('click', () => {
    render();
    library.showModal();
  });
})();
