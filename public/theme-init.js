(function () {
  var isDark = false;
  var explicit = null;
  try {
    var stored = window.localStorage.getItem('contacts-tree:theme');
    explicit = stored === 'light' || stored === 'dark' ? stored : null;
  } catch {
    explicit = null;
  }

  var colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (colorSchemeMeta) {
    colorSchemeMeta.content = explicit || 'light dark';
  }

  isDark = explicit
    ? explicit === 'dark'
    : Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);

  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';

  var themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.content = isDark ? '#121316' : '#ffffff';
  }
})();
