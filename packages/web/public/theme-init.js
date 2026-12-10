(function () {
  try {
    var saved = localStorage.getItem('replaylens:theme');
    if (saved === 'light') {
      document.documentElement.classList.remove('dark');
      document.documentElement.dataset.theme = 'light';
    } else {
      document.documentElement.classList.add('dark');
      document.documentElement.dataset.theme = 'dark';
    }
  } catch {
    document.documentElement.classList.add('dark');
    document.documentElement.dataset.theme = 'dark';
  }
})();
