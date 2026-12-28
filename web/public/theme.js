// Runs before first paint so the page never flashes the wrong theme.
(function () {
  var known = ['midnight', 'carbon', 'evergreen', 'daylight', 'sand'];
  var t = null;
  try { t = localStorage.getItem('hiyu.theme'); } catch (e) {}
  if (t === 'light') t = 'daylight';
  if (t === 'dark') t = 'midnight';
  if (known.indexOf(t) < 0) t = matchMedia('(prefers-color-scheme: light)').matches ? 'daylight' : 'midnight';
  document.documentElement.dataset.theme = t;
})();
