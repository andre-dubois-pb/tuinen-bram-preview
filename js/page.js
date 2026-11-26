/* Tuinen Bram VdP — dienst- en projectpagina's */
(() => {
  document.documentElement.classList.add('js');
  const burger = document.querySelector('.nav__burger');
  const menu = document.getElementById('mobile-menu');
  if (burger && menu) {
    burger.addEventListener('click', () => {
      const open = menu.hidden;
      menu.hidden = !open;
      burger.setAttribute('aria-expanded', String(open));
      burger.setAttribute('aria-label', open ? 'Menu sluiten' : 'Menu openen');
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { menu.hidden = true; burger.setAttribute('aria-expanded', 'false'); burger.focus(); } });
  }
  const year = document.getElementById('year');
  if (year) year.textContent = new Date().getFullYear();
})();
