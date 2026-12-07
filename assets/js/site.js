/* Shared header and footer for every page */
const PAGES = [
  ['index.html', 'Overview'],
  ['isa.html', 'ISA spec'],
  ['playground.html', 'Playground'],
  ['research.html', 'Research'],
  ['design-notes.html', 'Design notes'],
];

const here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

const header = document.createElement('header');
header.className = 'site-header';
header.innerHTML = `
  <nav class="wrap nav" aria-label="Main">
    <a class="brand" href="index.html"><span class="brand-mark" aria-hidden="true"></span>Lumina <small>research platform</small></a>
    <button class="nav-toggle" aria-label="Open menu" aria-expanded="false">Menu</button>
    <div class="nav-links">
      ${PAGES.map(([href, label]) => `<a href="${href}"${href === here ? ' class="active" aria-current="page"' : ''}>${label}</a>`).join('')}
      <a href="https://github.com/1324Sa" target="_blank" rel="noopener">GitHub</a>
    </div>
  </nav>`;
document.body.prepend(header);
const toggle = header.querySelector('.nav-toggle');
const links = header.querySelector('.nav-links');
toggle.addEventListener('click', () => {
  const open = links.classList.toggle('open');
  toggle.setAttribute('aria-expanded', String(open));
});

const footer = document.createElement('footer');
footer.className = 'site-footer';
footer.innerHTML = `
  <div class="wrap">
    <div>
      <div><b style="color:var(--text)">Lumina</b> &middot; ISA v0.1 &middot; research prototype</div>
      <div>Hardware is simulated. Timing and energy numbers are model outputs from editable assumptions, not silicon measurements.</div>
    </div>
    <div>
      &copy; ${new Date().getFullYear()} Saleh Khaled Saleh Alzhrani &middot;
      <a href="https://github.com/1324Sa" target="_blank" rel="noopener">GitHub</a> &middot;
      <a href="https://linkedin.com/in/salehkhaledal-zhrani" target="_blank" rel="noopener">LinkedIn</a> &middot;
      <a href="https://1324sa.github.io" target="_blank" rel="noopener">Portfolio</a>
    </div>
  </div>`;
document.body.append(footer);
