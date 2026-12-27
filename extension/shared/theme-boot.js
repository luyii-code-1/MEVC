/* Synchronously apply saved theme before first paint to prevent FOUC */
(function bootTheme() {
  try {
    var mode = localStorage.getItem('mevc-theme') || 'system';
    if (mode === 'light' || mode === 'dark') {
      document.documentElement.setAttribute('data-theme', mode);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  } catch (e) {
    // Ignore restricted storage
  }
})();
