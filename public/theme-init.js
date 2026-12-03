// Apply the saved theme before first paint (no light/dark flash). A file, not inline, so the
// Content-Security-Policy can allow only the site's own scripts.
try {
  if (localStorage.getItem('koko-theme-v2') === 'dark') document.documentElement.classList.add('dark')
} catch (e) {}
