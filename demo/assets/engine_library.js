(() => {
  // 新机型使用相对 demo 目录的离线页面地址。
  const engines = [
    { name: '双轴分开排气涡扇', description: '五部件剖视、工况对比与故障教学', page: 'index.html' }
  ];
  const demoRoot = new URL('../', document.currentScript.src);
  const library = document.getElementById('engineLibrary');
  const entries = document.getElementById('engineEntries');
  for (const engine of engines) {
    const url = new URL(engine.page, demoRoot);
    const current = url.pathname === location.pathname.replace(/\/$/, '/index.html');
    const row = document.createElement('li');
    const title = document.createElement(current ? 'strong' : 'a');
    title.textContent = engine.name;
    if (current) {
      title.setAttribute('aria-current', 'page');
      const status = document.createElement('small');
      status.textContent = '当前模型';
      title.append(status);
    } else {
      title.href = url.href;
    }
    const description = document.createElement('p');
    description.textContent = engine.description;
    row.append(title, description);
    entries.append(row);
  }
  document.getElementById('openEngineLibrary').addEventListener('click', () => library.showModal());
})();
