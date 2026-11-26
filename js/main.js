/* Tuinen Bram VdP — interactions */
(() => {
  const doc = document.documentElement;
  doc.classList.add('js');
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isMobile = matchMedia('(max-width: 860px)').matches || matchMedia('(pointer: coarse)').matches;
  const hasGsap = typeof window.gsap !== 'undefined';
  if (hasGsap) gsap.registerPlugin(ScrollTrigger, ...(window.Flip ? [Flip] : []));

  /* ---------- smooth scroll ---------- */
  let lenis = null;
  if (!reduced && window.Lenis) {
    lenis = new Lenis({ lerp: 0.11, smoothWheel: true, wheelMultiplier: 0.95 });
    if (hasGsap) {
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add((t) => lenis.raf(t * 1000));
      gsap.ticker.lagSmoothing(0);
    } else {
      const raf = (t) => { lenis.raf(t); requestAnimationFrame(raf); };
      requestAnimationFrame(raf);
    }
  }
  const navH = () => $('.nav').offsetHeight;
  function scrollToTarget(target) {
    const el = typeof target === 'string' ? $(target) : target;
    if (!el) return;
    const offset = el.id === 'contact' || el.closest('.scene-track') ? 0 : -navH();
    if (lenis) lenis.scrollTo(el, { offset: el.classList.contains('step') ? innerHeight * 0.05 : offset, duration: 1.6 });
    else el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href');
    if (id.length < 2) return;
    const el = $(id);
    if (!el) return;
    e.preventDefault();
    closeMenu();
    if (a.hasAttribute('data-close-viewer')) $('#viewer').close();
    scrollToTarget(el);
    history.replaceState(null, '', id);
  });

  /* ---------- nav ---------- */
  const nav = $('.nav');
  let lastY = 0;
  const dock = $('.dock');
  function onScroll() {
    const y = scrollY;
    nav.classList.toggle('is-solid', y > 40);
    if (y > 400 && y > lastY + 4 && menu.hidden) nav.classList.add('is-hidden');
    if (y < lastY - 4) nav.classList.remove('is-hidden');
    lastY = y;
    dock.classList.toggle('is-visible', y > innerHeight * 0.8 && y < document.body.scrollHeight - innerHeight * 1.6);
  }
  addEventListener('scroll', onScroll, { passive: true });

  const burger = $('.nav__burger');
  const menu = $('#mobile-menu');
  function closeMenu() { menu.hidden = true; burger.setAttribute('aria-expanded', 'false'); burger.setAttribute('aria-label', 'Menu openen'); }
  burger.addEventListener('click', () => {
    const open = menu.hidden;
    menu.hidden = !open;
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Menu sluiten' : 'Menu openen');
    nav.classList.add('is-solid');
  });
  onScroll();

  /* ---------- chips (hero picker syncs into the form) ---------- */
  function wireChips(group) {
    group.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      const on = chip.getAttribute('aria-pressed') !== 'true';
      chip.setAttribute('aria-pressed', String(on));
      if (group.dataset.chips === 'quick') {
        const twin = $(`[data-chips="form"] .chip[data-value="${chip.dataset.value}"]`);
        if (twin) twin.setAttribute('aria-pressed', String(on));
      }
    });
  }
  $$('[data-chips]').forEach(wireChips);
  /* ---------- 3D garden ---------- */
  const track = $('#scene-track');
  const steps = $$('.step');
  const railItems = $$('.rail li');
  const rail = $('.rail');
  let garden = null;

  function webglOK() {
    try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
  }
  const saveData = navigator.connection && navigator.connection.saveData;

  function trackMetrics() {
    const top = track.getBoundingClientRect().top + scrollY;
    const range = Math.max(1, track.offsetHeight - innerHeight);
    return { top, range };
  }
  function computeStages() {
    const { top, range } = trackMetrics();
    return steps.map((s) => {
      const st = s.getBoundingClientRect().top + scrollY - top;
      const h = s.offsetHeight;
      return { start: clamp((st - innerHeight * 0.55) / range), end: clamp((st + h - innerHeight * 0.85) / range) };
    });
  }
  function clamp(v) { return Math.min(1, Math.max(0, v)); }
  function trackProgress() { const { top, range } = trackMetrics(); return clamp((scrollY - top) / range); }

  function updateRail() {
    let active = -1;
    steps.forEach((s, i) => { const r = s.getBoundingClientRect(); if (r.top < innerHeight * 0.55 && r.bottom > innerHeight * 0.55) active = i; });
    steps.forEach((s, i) => s.classList.toggle('is-active', i === active));
    railItems.forEach((li, i) => { li.classList.toggle('is-active', i === active); li.classList.toggle('is-done', active > -1 && i < active); });
    const b = $('#bouw').getBoundingClientRect();
    rail.classList.toggle('is-visible', b.top < innerHeight * 0.5 && b.bottom > innerHeight * 0.9);
  }

  function setPanelHeights() { $$('.panel').forEach((p) => p.style.setProperty('--ph', p.offsetHeight + 'px')); }
  setPanelHeights();

  if (webglOK() && !saveData) {
    const bar = $('.scene-loader span');
    import('/tuinen-bram-preview/js/garden.js').then(({ createGarden }) => createGarden($('#garden'), {
      isMobile, reducedMotion: reduced,
      onProgress: (f) => { if (bar) { bar.style.animation = 'none'; bar.style.width = Math.round(f * 100) + '%'; } },
    })).then((g) => {
      garden = g;
      garden.setStages(computeStages());
      garden.setProgress(trackProgress());
      requestAnimationFrame(() => doc.classList.add('is-3d-ready'));
      const io = new IntersectionObserver(([en]) => garden.setVisible(en.isIntersecting), { rootMargin: '100px' });
      io.observe($('.scene-stage'));
    }).catch((err) => { console.warn('3D niet beschikbaar', err); doc.classList.add('no-3d'); });
  } else {
    doc.classList.add('no-3d');
  }

  function onTrackScroll() {
    if (garden) garden.setProgress(trackProgress());
    updateRail();
  }
  addEventListener('scroll', onTrackScroll, { passive: true });
  let rt;
  addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      setPanelHeights();
      if (garden) { garden.resize(); garden.setStages(computeStages()); garden.setProgress(trackProgress()); }
      if (hasGsap) ScrollTrigger.refresh();
    }, 150);
  });
  updateRail();

  /* ---------- reveals: headings wipe in like a line being drawn ---------- */
  if (hasGsap && !reduced) {
    $$('[data-reveal]').forEach((el) => {
      gsap.fromTo(el, { '--rv': 0, y: 18 }, { '--rv': 1, y: 0, duration: 1.1, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 88%' } });
    });
    gsap.from('.tile', { opacity: 0, y: 40, duration: 1, ease: 'expo.out', stagger: 0.07, scrollTrigger: { trigger: '#bento', start: 'top 80%' } });
    gsap.from('.about__photo', { rotate: 4, y: 60, opacity: 0, duration: 1.3, ease: 'expo.out', scrollTrigger: { trigger: '.about', start: 'top 70%' } });
    gsap.from('.bcard', { rotateX: 25, y: 50, opacity: 0, duration: 1.3, ease: 'expo.out', scrollTrigger: { trigger: '.bcard', start: 'top 85%' } });
  } else {
    $$('[data-reveal]').forEach((el) => el.style.setProperty('--rv', 1));
  }

  /* ---------- gallery: filter + project viewer ---------- */
  const IMG = '/tuinen-bram-preview/img/realisaties/';
  const LARGE = new Set(['totaalproject-oprit-waterdoorlatende-klinkers', 'totaalproject-tuinhuis-gazon-pad', 'totaalproject-oprit-klinkers-afsluiting', 'totaalproject-schuifpoort-oprit', 'totaalproject-terras-gazon-haag', 'totaalproject-tuinhuis-keerwand', 'totaalproject-pad-3d-panelen', 'totaalproject-voortuin-aanplanting', 'roosdaal-keramisch-terras-vijver', 'roosdaal-vijver-cortenstaal', 'roosdaal-terras-witte-keien', 'roosdaal-afvoergoot-blauwe-steen', 'roosdaal-terras-in-uitvoering']);
  const src = (slug, big) => IMG + slug + (big && LARGE.has(slug) ? '-1600' : '-800') + '.webp';
  const PROJECTS = {
    totaal: {
      title: 'Van ruw terrein naar totaalproject', place: 'Totaalaanleg',
      desc: 'Voor deze klant stonden we in voor de volledige tuinaanleg:\n• Oprit en paadjes in waterdoorlatende klinkers\n• Afsluiting in 3D-panelen\n• Plaatsing van het tuinhuis\n• Schuifpoort, geplaatst door partner De Backer\n• Afwerking met planten, hagen en grasmatten',
      photos: [['totaalproject-tuinhuis-gazon-pad', 'Gazon met haag, pad in klinkers en modern tuinhuis'], ['totaalproject-oprit-waterdoorlatende-klinkers', 'Pad in waterdoorlatende klinkers langs de woning'], ['totaalproject-oprit-klinkers-afsluiting', 'Oprit in grijze klinkers met 3D-panelen'], ['totaalproject-schuifpoort-oprit', 'Antraciet schuifpoort aan de oprit'], ['totaalproject-terras-gazon-haag', 'Terras, gazon en jonge haag'], ['totaalproject-tuinhuis-keerwand', 'Tuinhuis met pad en keerwand'], ['totaalproject-pad-3d-panelen', 'Pad langs de afsluiting in 3D-panelen'], ['totaalproject-voortuin-aanplanting', 'Voortuin met nieuwe beplanting']],
    },
    roosdaal: {
      title: 'Keramisch terras met vijver', place: 'Roosdaal',
      desc: 'Een terras in keramische tegels, afgewerkt met een subtiele afvoergoot en een boord in blauwe steen. Vooraan grote witte keien, plantvakken en een vijvertje in cortenstaal en zwart staal.\n\nBij de aanleg voorzagen we meteen de betonfunderingen voor de overkapping, die Winsol nadien plaatste.',
      photos: [['roosdaal-vijver-cortenstaal', 'Vijver in zwart staal voor het terras met overkapping'], ['roosdaal-keramisch-terras-vijver', 'Keramisch terras met afvoergoot en witte keien'], ['roosdaal-terras-overkapping', 'Terras onder de overkapping'], ['roosdaal-terras-witte-keien', 'Terras, witte keien en waterpartij voor de woning'], ['roosdaal-afvoergoot-blauwe-steen', 'Detail van de afvoergoot en blauwe steen'], ['roosdaal-terras-in-uitvoering', 'Keramische tegels in uitvoering']],
    },
    hoeve: { title: 'Kleiklinkers bij een vierkantshoeve', place: 'Erf en oprit', desc: 'Deze vierkantshoeve kreeg rustieke kleiklinkers. Hun warme, authentieke uitstraling past perfect bij het landelijke karakter van de woning. Kleiklinkers zijn bovendien sterk, duurzaam en onderhoudsvriendelijk.', photos: [['vierkantshoeve-kleiklinkers', 'Erf in rustieke kleiklinkers']] },
    nieuwbouw: { title: 'Veilig terras met buitentegels', place: 'Nieuwbouw', desc: 'Bij deze nieuwbouw lag al een terras, maar in binnentegels: bij regen spiegelglad. We braken alles uit en legden het opnieuw aan met degelijke tegels voor buiten. Mooier, en vooral een pak veiliger.', photos: [['nieuwbouw-terras-buitentegels', 'Terras in grote buitentegels']] },
    lennik: { title: 'Oprit met Eccogravel', place: 'Lennik', desc: 'Deze oprit werd volledig vernieuwd met Eccogravel als basis, zodat het grind netjes en strak blijft liggen.\n\nExtra\'s: palissaden in een bocht op maat, een Megadal aan de voordeur, een stukje afsluiting voor privacy, een Velobox voor de fietsen en een nieuwe brievenbus.', photos: [['lennik-oprit-eccogravel', 'Oprit in grind met Eccogravel in Lennik']] },
    rockstones: { title: 'Oprit in Rockstones Dark Intense', place: 'Uitbreiding oprit', desc: 'Een stuk oprit bijgelegd in Stone & Style Rockstones Dark Intense, mooi aansluitend op het bestaande deel en netjes afgewerkt rond de putdeksels.', photos: [['oprit-rockstones-dark-intense', 'Oprit in donkere Rockstones']] },
    megadal: { title: 'Compacte oprit in megadallen', place: '100 x 100 cm', desc: 'Een compacte oprit met een grote uitstraling: megadallen van 100 x 100 van Ebema Stone & Style. Strak, praktisch en duurzaam.', photos: [['oprit-megadallen', 'Oprit in megadallen']] },
    beton: { title: 'Betonnen afsluiting met hout', place: 'Afsluiting en dolomiet', desc: 'Een betonnen afsluiting afgewerkt met hout, en een strook dolomiet voor een nette afwerking. Ook kleinere werken maken vaak een groot verschil.', photos: [['betonnen-afsluiting-dolomiet', 'Betonnen afsluiting met hout en dolomiet']] },
  };

  const PROJECT_PAGES = {"totaal": "totaalproject-van-ruw-terrein-tot-tuin", "roosdaal": "keramisch-terras-met-vijver-roosdaal", "hoeve": "kleiklinkers-vierkantshoeve", "nieuwbouw": "terras-buitentegels-nieuwbouw", "lennik": "oprit-eccogravel-lennik", "rockstones": "oprit-rockstones-dark-intense", "megadal": "oprit-megadallen", "beton": "betonnen-afsluiting-hout-dolomiet"};
  const bento = $('#bento');
  $$('.filter').forEach((btn) => btn.addEventListener('click', () => {
    $$('.filter').forEach((b) => { b.classList.toggle('is-active', b === btn); b.setAttribute('aria-pressed', String(b === btn)); });
    const f = btn.dataset.filter;
    const tiles = $$('.tile', bento);
    const state = window.Flip && !reduced ? Flip.getState(tiles) : null;
    tiles.forEach((t) => t.classList.toggle('is-hidden', f !== 'alles' && !t.dataset.cats.split(' ').includes(f)));
    if (state) Flip.from(state, { duration: 0.7, ease: 'expo.out', scale: true, absolute: true, onEnter: (els) => gsap.fromTo(els, { opacity: 0, scale: 0.9 }, { opacity: 1, scale: 1, duration: 0.6 }), onLeave: (els) => gsap.to(els, { opacity: 0, scale: 0.9, duration: 0.3 }) });
  }));

  // hover: flick through a project's photos
  if (!isMobile && !reduced) {
    $$('.tile').forEach((tile) => {
      const p = PROJECTS[tile.dataset.project];
      if (!p || p.photos.length < 2) return;
      const img = $('img', tile); const orig = img.currentSrc || img.src; let i = 0, timer = null;
      p.photos.slice(1, 5).forEach(([s]) => { const pre = new Image(); pre.src = src(s, false); });
      tile.addEventListener('mouseenter', () => { timer = setInterval(() => { i = (i + 1) % Math.min(p.photos.length, 5); img.srcset = ''; img.src = src(p.photos[i][0], false); }, 900); });
      tile.addEventListener('mouseleave', () => { clearInterval(timer); i = 0; img.src = orig; });
    });
  }

  const viewer = $('#viewer');
  const vFig = $('.viewer__fig', viewer);
  let vProject = null, vIndex = 0;
  function showPhoto(i) {
    const ph = vProject.photos; vIndex = (i + ph.length) % ph.length;
    const [slug, alt] = ph[vIndex];
    const img = new Image(); img.src = src(slug, true); img.alt = alt; img.decoding = 'async';
    vFig.replaceChildren(img);
    if (!reduced) img.animate([{ opacity: 0, transform: 'scale(1.03)' }, { opacity: 1, transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.16,1,.3,1)' });
    $('.viewer__count', viewer).textContent = `${vIndex + 1} / ${ph.length}`;
    $$('.viewer__thumbs button', viewer).forEach((b, k) => b.setAttribute('aria-current', String(k === vIndex)));
  }
  function openProject(key) {
    vProject = PROJECTS[key]; if (!vProject) return;
    $('#viewer-title').textContent = vProject.title;
    $('.viewer__place', viewer).textContent = vProject.place;
    $('.viewer__desc', viewer).textContent = vProject.desc;
    $('.viewer__page', viewer).href = `/tuinen-bram-preview/realisaties/${PROJECT_PAGES[key]}/`;
    const thumbs = $('.viewer__thumbs', viewer);
    thumbs.replaceChildren(...vProject.photos.map(([s, alt], k) => {
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', `Foto ${k + 1}: ${alt}`);
      const im = new Image(); im.src = src(s, false); im.alt = ''; im.loading = 'lazy'; b.append(im);
      b.addEventListener('click', () => showPhoto(k)); return b;
    }));
    const multi = vProject.photos.length > 1;
    $$('.viewer__nav', viewer).forEach((b) => (b.hidden = !multi));
    thumbs.hidden = !multi;
    showPhoto(0);
    viewer.showModal();
    if (lenis) lenis.stop();
  }
  $$('.tile__btn').forEach((b) => b.addEventListener('click', () => openProject(b.closest('.tile').dataset.project)));
  $('.viewer__prev').addEventListener('click', () => showPhoto(vIndex - 1));
  $('.viewer__next').addEventListener('click', () => showPhoto(vIndex + 1));
  $('.viewer__close').addEventListener('click', () => viewer.close());
  viewer.addEventListener('close', () => lenis && lenis.start());
  viewer.addEventListener('click', (e) => { if (e.target === viewer) viewer.close(); });
  viewer.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') showPhoto(vIndex - 1); if (e.key === 'ArrowRight') showPhoto(vIndex + 1); });
  let tx = null;
  vFig.addEventListener('touchstart', (e) => (tx = e.touches[0].clientX), { passive: true });
  vFig.addEventListener('touchend', (e) => { if (tx === null) return; const d = e.changedTouches[0].clientX - tx; if (Math.abs(d) > 40) showPhoto(vIndex + (d < 0 ? 1 : -1)); tx = null; });

  /* ---------- reviews marquee (duplicate for a seamless loop) ---------- */
  const mt = $('.marquee__track');
  [...mt.children].forEach((li) => { const c = li.cloneNode(true); c.setAttribute('aria-hidden', 'true'); mt.append(c); });

  /* ---------- werkgebied map ---------- */
  const TOWNS = [ // approx. km offsets from Roosdaal (east, north)
    ['Roosdaal', 0, 0], ['Ninove', -4.2, -0.9], ['Liedekerke', 0.4, 3.7], ['Denderleeuw', -0.6, 5.5], ['Affligem', 2.1, 8.1],
    ['Ternat', 6.1, 3.3], ['Lennik', 5.6, -3.3], ['Gooik', 2.0, -4.6], ['Dilbeek', 11.8, 1.4],
  ];
  const mapEl = $('#area-map');
  if (mapEl) {
    const NS = 'http://www.w3.org/2000/svg';
    const S = 22, cx = 250, cy = 330;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 640 640');
    let html = '';
    [5, 10].forEach((km) => { html += `<circle class="map-ring" cx="${cx}" cy="${cy}" r="${km * S}"/><text class="map-ring-label" x="${cx + 6}" y="${cy - km * S - 6}">${km} km</text>`; });
    TOWNS.slice(1).forEach(([n, x, y]) => { html += `<line class="map-spoke" data-spoke="${n}" x1="${cx}" y1="${cy}" x2="${cx + x * S}" y2="${cy - y * S}"/>`; });
    TOWNS.slice(1).forEach(([n, x, y]) => {
      const px = cx + x * S, py = cy - y * S, km = Math.round(Math.hypot(x, y));
      const right = x > 7 ? -1 : 1;
      html += `<g class="map-town" data-town="${n}" tabindex="0" role="button" aria-label="${n}, ongeveer ${km} km van Roosdaal"><circle cx="${px}" cy="${py}" r="9"/><text x="${px + 16 * right}" y="${py + 6}" text-anchor="${right > 0 ? 'start' : 'end'}">${n}</text><text class="km" x="${px + 16 * right}" y="${py + 24}" text-anchor="${right > 0 ? 'start' : 'end'}">± ${km} km</text></g>`;
    });
    html += `<g class="map-home" data-town="Roosdaal"><circle class="pulse" cx="${cx}" cy="${cy}" r="30"/><circle cx="${cx}" cy="${cy}" r="30" fill="#fff" stroke="#121712" stroke-width="3"/><image href="/tuinen-bram-preview/img/logo-b.png" x="${cx - 16}" y="${cy - 21}" width="32" height="41"/><text x="${cx}" y="${cy + 56}" text-anchor="middle" style="font-family:var(--f-cond);font-weight:700;font-size:20px;letter-spacing:.06em;text-transform:uppercase;fill:#2f6b3a;paint-order:stroke;stroke:#fff;stroke-width:6px">Roosdaal</text></g>`;
    svg.innerHTML = html;
    mapEl.append(svg);
    const setHot = (name, on) => {
      $$(`[data-town="${name}"]`).forEach((el) => el.classList.toggle('is-hot', on));
      const sp = $(`[data-spoke="${name}"]`, svg); if (sp) sp.classList.toggle('is-hot', on);
    };
    $$('[data-town]').forEach((el) => {
      const n = el.dataset.town;
      el.addEventListener('mouseenter', () => setHot(n, true));
      el.addEventListener('mouseleave', () => setHot(n, false));
      el.addEventListener('focus', () => setHot(n, true));
      el.addEventListener('blur', () => setHot(n, false));
    });
    if (hasGsap && !reduced) {
      gsap.from($$('.map-town', svg), { opacity: 0, scale: 0.4, transformOrigin: '50% 50%', duration: 0.8, ease: 'back.out(2)', stagger: 0.08, scrollTrigger: { trigger: mapEl, start: 'top 75%' } });
      gsap.from($$('.map-ring', svg), { attr: { r: 0 }, duration: 1.4, ease: 'expo.out', scrollTrigger: { trigger: mapEl, start: 'top 75%' } });
    }
  }

  /* ---------- FAQ smooth open ---------- */
  $$('.faq details').forEach((d) => {
    const s = $('summary', d), body = $('div', d);
    s.addEventListener('click', (e) => {
      if (reduced) return;
      e.preventDefault();
      if (d.open) {
        body.animate([{ height: body.offsetHeight + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 350, easing: 'cubic-bezier(.16,1,.3,1)' }).onfinish = () => (d.open = false);
      } else {
        d.open = true;
        const h = body.offsetHeight;
        body.animate([{ height: '0px', opacity: 0 }, { height: h + 'px', opacity: 1 }], { duration: 450, easing: 'cubic-bezier(.16,1,.3,1)' });
      }
    });
  });

  /* ---------- business card: tilt + flip ---------- */
  const bcard = $('#bcard');
  if (bcard) {
    const inner = $('.bcard__inner', bcard);
    inner.addEventListener('click', () => bcard.classList.toggle('is-flipped'));
    if (!reduced && !isMobile) {
      bcard.addEventListener('pointermove', (e) => {
        const r = inner.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        inner.style.setProperty('--ry', `${x * 16}deg`); inner.style.setProperty('--rx', `${-y * 12}deg`);
        inner.style.transition = 'transform .15s ease-out';
      });
      bcard.addEventListener('pointerleave', () => { inner.style.setProperty('--ry', '0deg'); inner.style.setProperty('--rx', '0deg'); inner.style.transition = ''; });
      inner.addEventListener('click', () => (inner.style.transition = ''));
    }
  }

  /* ---------- contact form ---------- */
  const form = $('#contact-form');
  const status = $('.form__status', form);
  const started = Date.now();
  function setErr(name, msg) {
    const em = $(`[data-err="${name}"]`, form); if (em) em.textContent = msg || '';
    const field = form.elements[name]?.closest('.field'); if (field) field.classList.toggle('has-error', !!msg);
  }
  function validate() {
    const v = (n) => form.elements[n].value.trim();
    const errs = {};
    if (v('naam').length < 2) errs.naam = 'Vul je naam in.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v('email'))) errs.email = 'Vul een geldig e-mailadres in, bv. naam@voorbeeld.be.';
    if (v('telefoon') && !/^[+()0-9 ./-]{8,}$/.test(v('telefoon'))) errs.telefoon = 'Dit telefoonnummer lijkt niet te kloppen.';
    if (v('bericht').length < 10) errs.bericht = 'Vertel kort wat je wil laten doen (minstens 10 tekens).';
    ['naam', 'email', 'telefoon', 'bericht'].forEach((n) => setErr(n, errs[n]));
    return errs;
  }
  ['naam', 'email', 'telefoon', 'bericht'].forEach((n) => form.elements[n].addEventListener('blur', () => { if (form.dataset.tried) validate(); }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    form.dataset.tried = '1';
    status.textContent = ''; status.classList.remove('is-error');
    const errs = validate();
    if (Object.keys(errs).length) { form.elements[Object.keys(errs)[0]].focus(); status.textContent = 'Kijk de aangeduide velden even na.'; status.classList.add('is-error'); return; }
    status.textContent = 'Testversie: dit formulier verstuurt nog niets. Bel 0496 86 08 10 of mail tuinenbramvdp@gmail.com.'; status.classList.add('is-error'); return;
    const btn = $('button[type="submit"]', form);
    btn.disabled = true; form.classList.add('is-loading'); $('.btn__label', btn).textContent = 'Versturen';
    const data = Object.fromEntries(new FormData(form));
    data.diensten = $$('[data-chips="form"] .chip[aria-pressed="true"]').map((c) => c.dataset.value);
    data.t = started;
    try {
      const res = await fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok) {
        const done = $('.form__done', form); done.hidden = false;
        if (!reduced) done.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500 });
        form.reset(); $$('.chip', form).forEach((c) => c.setAttribute('aria-pressed', 'false'));
      } else if (json.errors) {
        Object.entries(json.errors).forEach(([k, m]) => setErr(k, m));
        status.textContent = 'Kijk de aangeduide velden even na.'; status.classList.add('is-error');
      } else {
        status.textContent = json.error || 'Versturen lukte niet. Probeer opnieuw of bel 0496 86 08 10.'; status.classList.add('is-error');
      }
    } catch {
      status.textContent = 'Geen verbinding. Probeer opnieuw of bel 0496 86 08 10.'; status.classList.add('is-error');
    } finally {
      btn.disabled = false; form.classList.remove('is-loading'); $('.btn__label', btn).textContent = 'Verstuur aanvraag';
    }
  });

  $('#year').textContent = new Date().getFullYear();
})();
