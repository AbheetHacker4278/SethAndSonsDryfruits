(function () {
  try {
    var path = (window.location && window.location.pathname) || '';
    var isAdmin = path.indexOf('/admin') === 0 || (window.location && window.location.port === '8000');
    var root = document.documentElement;
    if (isAdmin) {
      root.dataset.admin = 'true';
      root.removeAttribute('data-theme');
      root.classList.remove('light', 'dark');
      root.style.colorScheme = 'light';
      return;
    }
    delete root.dataset.admin;
    var stored = window.localStorage.getItem('rh_theme');
    var prefersDark =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var theme =
      stored === 'light' || stored === 'dark' ? stored : prefersDark ? 'dark' : 'light';
    root.dataset.theme = theme;
    root.classList.remove('light', 'dark');
    root.classList.add(theme);
    root.style.colorScheme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#10100F' : '#FAF8F3');
    }
  } catch (e) {
    document.documentElement.dataset.theme = 'light';
    document.documentElement.classList.add('light');
  }
})();
