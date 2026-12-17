// Applies the saved theme before the first paint, so dark mode does not flash white.
(function () {
  try {
    var pref = localStorage.getItem('mypa.theme') || 'system';
    var dark = pref === 'dark' || (pref === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  } catch (e) { /* storage unavailable: keep light */ }
})();
