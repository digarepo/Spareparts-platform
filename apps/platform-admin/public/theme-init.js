try {
  var t = localStorage.getItem('ui-theme');
  if (t !== 'light' && t !== 'dark') {
    t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.classList.add(t);
} catch {
  /* theme bootstrap is best-effort */
}
