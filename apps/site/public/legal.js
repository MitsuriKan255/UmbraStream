// Idioma de la página legal: el mismo que se eligió en la portada (inglés por defecto).
let lang = 'en';
try { if (localStorage.getItem('umbra-lang') === 'es') lang = 'es'; } catch {}
const toggle = document.getElementById('lang');
function apply() {
  document.documentElement.lang = lang;
  toggle.textContent = lang === 'es' ? 'EN' : 'ES';
  toggle.setAttribute('aria-label', lang === 'es' ? 'English' : 'Español');
  document.title = lang === 'es' ? 'UmbraStream · Privacidad y términos' : 'UmbraStream · Privacy and terms';
}
toggle.addEventListener('click', () => {
  lang = lang === 'es' ? 'en' : 'es';
  try { localStorage.setItem('umbra-lang', lang); } catch {}
  apply();
});
apply();
