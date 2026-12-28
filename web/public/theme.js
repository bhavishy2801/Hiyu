// Runs before first paint so the page never flashes the wrong theme.
(function () {
  var t = 'system';
  try { t = localStorage.getItem('hiyu.theme') || t; } catch (e) {}
  if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
})();
