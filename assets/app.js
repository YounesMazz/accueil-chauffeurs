/* Accueil Chauffeurs Numérique — socle commun (données, règles métier, icônes).
   Utilisé par les 4 pages. Fonctionne avec le Worker Cloudflare (API_URL renseignée)
   ou en mode démo (données fictives dans le navigateur). */
(function () {
  'use strict';
  const CFG = window.APP_CONFIG;
  const STATUT = { ATTENTE: 'EN ATTENTE', QUAI: 'A QUAI', FIN: 'OPERATION TERMINEE' };
  const ORDRE = { 'EN ATTENTE': 0, 'A QUAI': 1, 'OPERATION TERMINEE': 2 };
  // Un quai mis hors service est une ligne de la même table : typologie « Quai hors service »,
  // statut A QUAI tant qu'il est bloqué, OPERATION TERMINEE une fois remis en service.
  const TYPO_HS = 'Quai hors service';
  const estHS = (r) => !!r && r.typologie === TYPO_HS;
  // Camion = transporteur ou autre fournisseur : il passe par un quai. Les autres visiteurs sont seulement « accueillis » puis « partis ».
  // Nom abrégé pour l'écran public : « Piotr Kowalski » → « Piotr K. »
  function nomCourt(nom) {
    const m = String(nom || '').trim().split(/\s+/);
    return m.length < 2 ? m[0] || '' : m[0] + ' ' + m[m.length - 1].charAt(0).toUpperCase() + '.';
  }
  // Jour calendaire du site, pour le ticket du jour
  const jourDe = (iso) => new Intl.DateTimeFormat('fr-CA', { timeZone: CFG.FUSEAU || 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  function prochainTicket(rows, iso) {
    const j = jourDe(iso), L = rows.filter(r => !estHS(r) && r.horodatage_arrivee && jourDe(r.horodatage_arrivee) === j);
    return Math.max(L.length, ...L.map(r => r.ticket || 0)) + 1;
  }
  const estCamion = (r) => !!r && !estHS(r) && !!(CFG.TYPOLOGIES.find(t => t.libelle === r.typologie) || CFG.TYPOLOGIES[0]).consignes;

  /* ---------- Stockage local tolérant (certains navigateurs le bloquent) ---------- */
  const memoire = {};
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return k in memoire ? memoire[k] : null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { memoire[k] = v; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { delete memoire[k]; } }
  };

  /* ---------- Temps ---------- */
  let decalage = 0; // écart horloge serveur - horloge locale (ms)
  const maintenant = () => Date.now() + decalage;
  const fmtHeure = (iso) => iso ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: CFG.FUSEAU }) : '';
  const fmtDate = (iso, opts) => new Date(iso).toLocaleDateString('fr-FR', Object.assign({ timeZone: CFG.FUSEAU }, opts || { day: '2-digit', month: '2-digit' }));
  const minutesEntre = (a, b) => (a && b) ? (new Date(b) - new Date(a)) / 60000 : null;
  const minutesDepuis = (iso) => iso ? (maintenant() - new Date(iso)) / 60000 : null;
  function duree(min) {
    if (min == null || isNaN(min)) return '';
    const m = Math.max(0, Math.floor(min));
    if (m < 60) return m + ' min';
    const h = Math.floor(m / 60), r = m % 60;
    return h + ' h ' + String(r).padStart(2, '0');
  }
  // Heure et jour dans le fuseau du site, quel que soit le fuseau du poste
  const partsFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: CFG.FUSEAU, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  function partiesLocales(iso) {
    const p = {}; partsFmt.formatToParts(new Date(iso)).forEach(x => { p[x.type] = x.value; });
    return { jour: p.year + '-' + p.month + '-' + p.day, heure: parseInt(p.hour, 10) };
  }
  function equipeDe(iso) {
    const h = partiesLocales(iso).heure;
    for (const e of CFG.EQUIPES) {
      if (e.debut < e.fin ? (h >= e.debut && h < e.fin) : (h >= e.debut || h < e.fin)) return e.nom;
    }
    return CFG.EQUIPES[0].nom;
  }

  /* ---------- Règles métier ---------- */
  function etat(row) {
    if (row.statut === STATUT.FIN) return 'fin';
    if (row.statut === STATUT.QUAI) return 'quai';
    return row.quai ? 'appel' : 'attente';
  }
  function celluleDe(q) {
    const c = CFG.CELLULES.find(c => c.quais.includes(Number(q)));
    return c ? c.nom : '';
  }
  const tousLesQuais = () => CFG.CELLULES.flatMap(c => c.quais);
  const typologie = (libelle) => CFG.TYPOLOGIES.find(t => t.libelle === libelle) || CFG.TYPOLOGIES[0];
  // Quais tenus par une visite en cours (réservé ou occupé)
  function quaisPris(rows, saufId) {
    const m = new Map();
    rows.forEach(r => { if (r.quai && r.statut !== STATUT.FIN && r.id !== saufId) m.set(Number(r.quai), r); });
    return m;
  }

  /* Changement de statut / quai : horodatages posés une seule fois, effacés si l'on revient en arrière.
     Même règle que dans le Worker (worker/worker.js). */
  function transition(row, patch, nowIso) {
    const out = {};
    const quaiFinal = ('quai' in patch) ? patch.quai : row.quai;
    if ('quai' in patch && patch.quai !== row.quai) {
      out.quai = patch.quai || null;
      out.horodatage_affectation = patch.quai ? nowIso : null;
    }
    if ('statut' in patch && patch.statut !== row.statut) {
      const de = ORDRE[row.statut], vers = ORDRE[patch.statut];
      if (vers === undefined) throw erreur('Statut inconnu', 400);
      // Visiteur : A QUAI veut dire « accueilli » (pas de quai) ; l'heure d'accueil va dans horodatage_mise_a_quai
      const visiteur = !estCamion(row) && !estHS(row);
      if (vers === 1 && !quaiFinal && !visiteur) throw erreur("Attribuez d'abord un quai.", 400);
      out.statut = patch.statut;
      if (!row.horodatage_mise_a_quai && ((vers >= 1 && quaiFinal) || (vers === 1 && visiteur))) out.horodatage_mise_a_quai = nowIso;
      if (vers === 2 && !row.horodatage_sortie) out.horodatage_sortie = nowIso;
      if (vers < de) {
        if (vers < 2) out.horodatage_sortie = null;
        if (vers < 1) out.horodatage_mise_a_quai = null;
      }
    }
    return out;
  }
  function erreur(msg, status) { const e = new Error(msg); e.status = status; return e; }

  function normaliserNom(s) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    if (s && (s === s.toUpperCase() || s === s.toLowerCase())) {
      s = s.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
    }
    return s.slice(0, 60);
  }
  const normaliserEntreprise = (s) => String(s || '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 60);
  const normaliserPlaque = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9 -]/g, '').replace(/\s+/g, ' ').trim().slice(0, 15);
  const normaliserCommande = (s) => String(s || '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);

  /* Position dans la file et attente estimée (même calcul que le Worker).
     Seules les visites qui attendent un quai comptent ; la cadence est l'écart moyen
     entre les attributions de quai des 3 dernières heures. */
  function fileAttente(rows, nowMs) {
    const types = new Set(CFG.TYPOLOGIES.filter(t => t.consignes).map(t => t.libelle));
    const file = rows.filter(r => r.statut === STATUT.ATTENTE && !r.quai && types.has(r.typologie) && r.horodatage_arrivee)
      .sort((a, b) => Date.parse(a.horodatage_arrivee) - Date.parse(b.horodatage_arrivee));
    const attributions = rows.map(r => r.horodatage_affectation).filter(Boolean).map(Date.parse)
      .filter(t => t <= nowMs && nowMs - t < 3 * 3600e3).sort((a, b) => a - b);
    let cadence = null;
    if (attributions.length >= 3) cadence = Math.min(45, Math.max(3, (attributions[attributions.length - 1] - attributions[0]) / 60000 / (attributions.length - 1)));
    const m = new Map();
    file.forEach((r, i) => m.set(r.id, { rang: i + 1, estime: cadence ? Math.max(5, Math.round((i + 1) * cadence / 5) * 5) : null }));
    return m;
  }

  /* ---------- Icônes (traits 24 px) ---------- */
  const P = {
    vest: '<path d="M8.5 2.5h2.2L12 6.2l1.3-3.7h2.2L19 5.5l-1.6 3.3V21.5H6.6V8.8L5 5.5z"/><path d="M12 6.2V21.5"/><path d="M6.6 13.5h10.8M6.6 17.2h10.8"/>',
    route: '<path d="M8 21.5l2.6-19M16 21.5l-2.6-19"/><path d="M12 7v2.2M12 12.4v2.2M12 17.8V20"/>',
    parking: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M10 17.5v-11h3.6a3.2 3.2 0 0 1 0 6.4H10"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="M5.7 5.7l12.6 12.6"/>',
    flame: '<path d="M12 21.5c-3.9 0-7-2.8-7-6.6 0-3.3 2.4-5.4 3.9-7.9.5 1.6 1.5 2.7 2.6 3.2C11.3 7 12.6 4.3 15 2.5c.2 3.4 4 6.2 4 11.4 0 4.3-3.1 7.6-7 7.6z"/><path d="M12 21.5c-1.7 0-3-1.3-3-3 0-1.9 1.6-2.9 2.3-4.4.9 1.3 3.7 2.4 3.7 4.6 0 1.6-1.3 2.8-3 2.8z"/>',
    doc: '<path d="M14 2.5H6.5a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8z"/><path d="M14 2.5V8h5.5"/><path d="M8.5 13h7M8.5 17h5"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5"/>',
    sortie: '<path d="M10 3.5H5.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2H10"/><path d="M15.5 7.5L20 12l-4.5 4.5"/><path d="M20 12H9"/>',
    entree: '<path d="M14 3.5h4.5a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H14"/><path d="M9.5 7.5L14 12l-4.5 4.5"/><path d="M14 12H3.5"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    profil: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20.5c.6-3.6 3.2-5.5 6.5-5.5 1.6 0 3 .4 4.1 1.2"/><path d="M15 18.2l2 2 4-4.4"/>',
    truck: '<path d="M2.5 5.5h11v10.5h-11z"/><path d="M13.5 9H18l3.5 4v3h-8"/><circle cx="6.5" cy="17.5" r="2"/><circle cx="17.5" cy="17.5" r="2"/>',
    hourglass: '<path d="M6 2.5h12M6 21.5h12"/><path d="M7 2.5v2a5 5 0 0 0 2.4 4.3L12 10.5l2.6-1.7A5 5 0 0 0 17 4.5v-2"/><path d="M7 21.5v-2a5 5 0 0 1 2.4-4.3l2.6-1.7 2.6 1.7a5 5 0 0 1 2.4 4.3v2"/>',
    go: '<path d="M2.5 12h13"/><path d="M11 6.5l5.5 5.5-5.5 5.5"/><path d="M20.5 3.5v17"/>',
    dock: '<path d="M3.5 3v18"/><rect x="7" y="6.5" width="14" height="9.5" rx="1"/><circle cx="11" cy="18.5" r="1.6"/><circle cx="17" cy="18.5" r="1.6"/>',
    check: '<path d="M4.5 12.5l5 5L20 7"/>',
    badge: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M8 17.5c1-2 2.4-3 4-3s3 1 4 3"/>',
    brief: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M3 13h18"/>',
    wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L4 16.8V20h3.2l5.3-5.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.5-.6-.6-2.5z"/>',
    box: '<path d="M3 7.5L12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5l9 4.5 9-4.5"/><path d="M12 12v9"/>',
    people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.6-3.4 3-5.5 6-5.5s5.4 2.1 6 5.5"/><path d="M16 5.2a3 3 0 0 1 0 5.6"/><path d="M18 14.8c1.7.7 2.8 2.5 3 5.2"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    next: '<path d="M9 5l7 7-7 7"/>',
    key: '<circle cx="7.5" cy="12" r="3.5"/><path d="M11 12h10"/><path d="M17.5 12v3.5"/><path d="M20.5 12v2.5"/>',
    soundOn: '<path d="M4 9h3.5L12 5v14l-4.5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6"/><path d="M18.5 6.5a7.5 7.5 0 0 1 0 11"/>',
    soundOff: '<path d="M4 9h3.5L12 5v14l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
    alert: '<path d="M12 3.5L22 20H2z"/><path d="M12 10v4.5"/><path d="M12 17.3v.2"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
    screen: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/>',
    chart: '<path d="M5 20V11M11 20V5M17 20v-6M2 20h20"/>',
    tablet: '<rect x="5" y="2.5" width="14" height="19" rx="2"/><path d="M11 18.5h2"/>',
    tower: '<path d="M4 21h16"/><path d="M7 21l1.5-10h7L17 21"/><path d="M6 11h12l-1.5-5h-9z"/><path d="M12 6V3"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    undo: '<path d="M9 14l-5-5 5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    download: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 20h16"/>',
    lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    more: '<circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
    cloudOff: '<path d="M3 3l18 18"/><path d="M8.5 6.3A5.5 5.5 0 0 1 17.5 10H18a3.5 3.5 0 0 1 2.4 6"/><path d="M6 9.5A4 4 0 0 0 7 17.5h10"/>',
    star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    visage3: '<circle cx="12" cy="12" r="9.5"/><g style="fill:currentColor;stroke:none"><circle cx="9" cy="10" r="1.3"/><circle cx="15" cy="10" r="1.3"/></g><path d="M7.8 14.2c1.1 1.7 2.5 2.5 4.2 2.5s3.1-.8 4.2-2.5"/>',
    visage2: '<circle cx="12" cy="12" r="9.5"/><g style="fill:currentColor;stroke:none"><circle cx="9" cy="10" r="1.3"/><circle cx="15" cy="10" r="1.3"/></g><path d="M8.3 15.4h7.4"/>',
    visage1: '<circle cx="12" cy="12" r="9.5"/><g style="fill:currentColor;stroke:none"><circle cx="9" cy="10" r="1.3"/><circle cx="15" cy="10" r="1.3"/></g><path d="M7.8 16.6c1.1-1.7 2.5-2.5 4.2-2.5s3.1.8 4.2 2.5"/>',
    grip: '<g style="fill:currentColor;stroke:none"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></g>',
    hand: '<path d="M9.5 13.5V7a1.5 1.5 0 0 1 3 0v4.6l4.4.8a2 2 0 0 1 1.6 2.2l-.5 4A2.8 2.8 0 0 1 15.2 21H11a3 3 0 0 1-2.4-1.2l-3-4a1.4 1.4 0 0 1 2.1-1.8z"/><path d="M7 7.5a4 4 0 0 1 8 0"/><path d="M4.5 7.5a6.5 6.5 0 0 1 13 0"/>',
    person: '<circle cx="12" cy="6.5" r="3"/><path d="M6.5 21v-6a5.5 5.5 0 0 1 11 0v6"/>'
  };
  const icone = (nom, cls) => '<svg class="ico ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (P[nom] || '') + '</svg>';
  const ICONE_ETAT = { attente: 'hourglass', appel: 'go', quai: 'dock', fin: 'check' };

  /* ---------- Pictogrammes des consignes (signalétique d'obligation / interdiction) ---------- */
  const PICTO = {
    cale: '<circle cx="32" cy="32" r="31" fill="#1F5FAE"/><circle cx="32" cy="32" r="29.2" fill="none" stroke="#fff" stroke-width="1.6"/>' +
      '<rect x="9" y="14" width="39" height="12" rx="1.5" fill="#fff"/><rect x="9" y="27.5" width="39" height="2.2" fill="#fff"/>' +
      '<circle cx="22" cy="37" r="8" fill="#1F5FAE" stroke="#fff" stroke-width="4.2"/><circle cx="22" cy="37" r="2.4" fill="#fff"/>' +
      '<g class="mv-cale"><path d="M30.6 46.5L34.2 38L45.5 46.5z" fill="#fff" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></g>' +
      '<path d="M11 48.3h42" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>',
    cles: '<circle cx="32" cy="32" r="31" fill="#1F5FAE"/><circle cx="32" cy="32" r="29.2" fill="none" stroke="#fff" stroke-width="1.6"/>' +
      '<g class="mv-cle"><circle cx="21" cy="32" r="7.5" fill="none" stroke="#fff" stroke-width="4.5"/><rect x="28" y="29.5" width="23" height="5" rx="1" fill="#fff"/>' +
      '<rect x="40" y="33" width="4.2" height="7" fill="#fff"/><rect x="46.5" y="33" width="4.2" height="9" fill="#fff"/></g>',
    cabine: '<circle cx="32" cy="32" r="31" fill="#fff"/><circle cx="32" cy="32" r="27" fill="none" stroke="#C61F19" stroke-width="6"/>' +
      '<path d="M17 44V26.5a3 3 0 0 1 3-3h13.5l9.5 10.5V44z" fill="#1d1d1b"/><path d="M21 27.5h11l6.2 6.8H21z" fill="#fff"/>' +
      '<circle cx="27.5" cy="31" r="2.6" fill="#1d1d1b"/><circle cx="36" cy="44.5" r="4" fill="#1d1d1b" stroke="#fff" stroke-width="1.5"/>' +
      '<path class="mv-barre" pathLength="1" d="M13.5 13.5l37 37" stroke="#C61F19" stroke-width="6"/>',
    danger: '<path d="M32 5L61 56H3z" fill="#C61F19"/><path d="M32 15.5L52 50.5H12z" fill="#fff"/>' +
      '<path d="M32 26v12" stroke="#1d1d1b" stroke-width="5" stroke-linecap="round"/><circle cx="32" cy="45" r="3" fill="#1d1d1b"/>'
  };
  const picto = (nom, cls) => '<svg class="picto ' + (cls || '') + '" viewBox="0 0 64 64" aria-hidden="true">' + PICTO[nom] + '</svg>';
  const PICTOS_CONSIGNES = ['cale', 'cles', 'cabine'];

  /* ---------- Drapeaux ---------- */
  const tri = (dir, a, b, c) => dir === 'v'
    ? '<rect width="1" height="3" fill="' + a + '"/><rect x="1" width="1" height="3" fill="' + b + '"/><rect x="2" width="1" height="3" fill="' + c + '"/>'
    : '<rect width="3" height="1" fill="' + a + '"/><rect y="1" width="3" height="1" fill="' + b + '"/><rect y="2" width="3" height="1" fill="' + c + '"/>';
  const DRAP = {
    fr: ['0 0 3 3', tri('v', '#0055A4', '#fff', '#EF4135')],
    it: ['0 0 3 3', tri('v', '#009246', '#fff', '#CE2B37')],
    ro: ['0 0 3 3', tri('v', '#002B7F', '#FCD116', '#CE1126')],
    de: ['0 0 3 3', tri('h', '#000', '#DD0000', '#FFCE00')],
    ru: ['0 0 3 3', tri('h', '#fff', '#0039A6', '#D52B1E')],
    bg: ['0 0 3 3', tri('h', '#fff', '#00966E', '#D62612')],
    lt: ['0 0 3 3', tri('h', '#FDB913', '#006A44', '#C1272D')],
    pl: ['0 0 3 2', '<rect width="3" height="1" fill="#fff"/><rect y="1" width="3" height="1" fill="#DC143C"/>'],
    es: ['0 0 3 2', '<rect width="3" height="2" fill="#AA151B"/><rect y=".5" width="3" height="1" fill="#F1BF00"/>'],
    pt: ['0 0 600 400', '<rect width="600" height="400" fill="#FF0000"/><rect width="240" height="400" fill="#006600"/><circle cx="240" cy="200" r="80" fill="#FFCC00"/><circle cx="240" cy="200" r="62" fill="#006600"/><path d="M205 155h70v55a35 35 0 0 1-70 0z" fill="#fff" stroke="#FF0000" stroke-width="12"/>'],
    tr: ['0 0 1200 800', '<rect width="1200" height="800" fill="#E30A17"/><circle cx="400" cy="400" r="200" fill="#fff"/><circle cx="450" cy="400" r="160" fill="#E30A17"/><polygon fill="#fff" points="556.7,400 625.8,377.5 625.8,304.9 668.5,363.7 737.6,341.2 694.9,400 737.6,458.8 668.5,436.3 625.8,495.1 625.8,422.5"/>'],
    en: ['0 0 60 30', '<clipPath id="ukc"><path d="M30 15h30v15zv15H0zH0V0zV0h30z"/></clipPath><path d="M0 0v30h60V0z" fill="#012169"/><path d="M0 0l60 30m0-30L0 30" stroke="#fff" stroke-width="6"/><path d="M0 0l60 30m0-30L0 30" clip-path="url(#ukc)" stroke="#C8102E" stroke-width="4"/><path d="M30 0v30M0 15h60" stroke="#fff" stroke-width="10"/><path d="M30 0v30M0 15h60" stroke="#C8102E" stroke-width="6"/>']
  };
  let ukN = 0;
  function drapeau(code, cls) {
    const d = DRAP[code]; if (!d) return '';
    let corps = d[1];
    if (code === 'en') { ukN++; corps = corps.replace(/ukc/g, 'ukc' + ukN); }
    return '<svg class="drapeau ' + (cls || '') + '" viewBox="' + d[0] + '" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + corps + '</svg>';
  }

  /* ---------- Plan du site (d'après la maquette : cellules à gauche, quais 1 à 12 à droite,
     salle d'attente juste sous le dernier quai, cour le long des quais) ---------- */
  function planSite(o) {
    o = o || {};
    const H_Q = 28, GAP = 10, X_B = 12, X_D = 176, X_D2 = 222, X_C = 232, X_C2 = 302, Y0 = 14;
    let y = Y0, cellules = '', portes = '', yCible = null;
    CFG.CELLULES.forEach((c, ci) => {
      const h = c.quais.length * H_Q;
      cellules += '<rect x="' + X_B + '" y="' + y + '" width="' + (X_D - X_B) + '" height="' + h + '" rx="4" fill="#C9D3CC"/>' +
        '<text x="' + ((X_B + X_D) / 2) + '" y="' + (y + h / 2 + 6) + '" text-anchor="middle" font-size="17" font-weight="600" fill="#0F2B1E">Cellule ' + esc(c.nom) + '</text>';
      c.quais.forEach((q, i) => {
        const yq = y + i * H_Q, cible = Number(o.quai) === q;
        if (cible) yCible = yq + H_Q / 2;
        portes += '<rect x="' + X_D + '" y="' + (yq + 1.5) + '" width="' + (X_D2 - X_D) + '" height="' + (H_Q - 3) + '" rx="3" fill="' + (cible ? '#F7C600' : '#3A4640') + '"' + (cible ? ' class="cible"' : '') + '/>' +
          '<text x="' + ((X_D + X_D2) / 2) + '" y="' + (yq + H_Q / 2 + 5.5) + '" text-anchor="middle" font-size="15" font-weight="700" fill="' + (cible ? '#1A1600' : '#fff') + '">' + q + '</text>';
      });
      y += h + (ci < CFG.CELLULES.length - 1 ? GAP : 0);
    });
    // Salle d'attente sous la cellule HCB ; la route longe les quais et descend jusqu'en bas du plan
    const yS = y + 12, hS = 46, XS1 = X_B, XS2 = X_D, yPorte = yS + hS / 2;
    const nomSalle = o.salle || "Salle d'attente", fsSalle = nomSalle.length > 14 ? 12.5 : 14;
    const H = yS + hS + (o.ici ? 26 : 8);
    const salle = '<rect x="' + XS1 + '" y="' + yS + '" width="' + (XS2 - XS1) + '" height="' + hS + '" rx="5" fill="#fff"/>' +
      '<g transform="translate(' + (XS1 + 10) + ' ' + (yS + 11) + ')" fill="none" stroke="#0F2B1E" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="6.5" r="3"/><path d="M6.5 21v-6a5.5 5.5 0 0 1 11 0v6"/></g>' +
      '<text x="' + (XS1 + 38) + '" y="' + (yS + hS / 2 + 5) + '" font-size="' + fsSalle + '" font-weight="700" fill="#0F2B1E">' + esc(nomSalle) + '</text>';
    const cour = '<rect x="' + X_C + '" y="6" width="' + (X_C2 - X_C) + '" height="' + (H - 12) + '" rx="4" fill="#26302B"/>' +
      '<path d="M' + ((X_C + X_C2) / 2) + ' 14V' + (H - 14) + '" stroke="rgba(255,255,255,.25)" stroke-width="2" stroke-dasharray="8 8"/>';
    let route = '';
    if (o.route && yCible != null) {
      const xm = (X_C + X_C2) / 2 + 8;
      route = '<path class="route" d="M' + (XS2 + 4) + ' ' + yPorte + 'H' + xm + 'V' + yCible + 'H' + (X_D2 + 9) + '" fill="none" stroke="#F7C600" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="2 12"/>' +
        '<path d="M' + (X_D2 + 13) + ' ' + (yCible - 8) + 'L' + (X_D2 + 3) + ' ' + yCible + 'L' + (X_D2 + 13) + ' ' + (yCible + 8) + '" fill="none" stroke="#F7C600" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>' +
        (o.ici ? '<circle cx="' + XS2 + '" cy="' + yPorte + '" r="6" fill="#C61F19" stroke="#fff" stroke-width="2.5"/>' +
          '<text x="' + XS2 + '" y="' + (yS + hS + 16) + '" text-anchor="end" font-size="12.5" font-weight="700" fill="#fff">' + esc(o.ici) + '</text>' : '');
    }
    return '<svg class="plan-site" viewBox="0 0 ' + (X_C2 + 6) + ' ' + H + '" role="img" aria-label="' + esc((o.salle || "Salle d'attente") + (o.quai ? ' → ' + o.quai : '')) + '">' +
      '<g font-family="Barlow, \'Fira Sans Condensed\', sans-serif">' + cour + cellules + portes + salle + route + '</g></svg>';
  }

  /* ---------- Effet « panneau des départs » : les chiffres défilent puis se figent ---------- */
  const mouvementReduit = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function flap(el, texte) {
    const car = String(texte).split('');
    el.classList.add('flap');
    el.innerHTML = car.map(() => '<span class="fl"><span></span></span>').join('');
    const cases = Array.from(el.querySelectorAll('.fl'));
    cases.forEach((c, i) => {
      const fin = car[i], span = c.firstChild;
      if (mouvementReduit() || !/\d/.test(fin)) { span.textContent = fin; return; }
      let n = 9 + i * 4;
      const tic = () => {
        span.textContent = n > 0 ? String(Math.floor(Math.random() * 10)) : fin;
        c.classList.remove('tic'); void c.offsetWidth; c.classList.add('tic');
        if (n-- > 0) setTimeout(tic, 65);
      };
      tic();
    });
  }

  /* ---------- Échappement HTML ---------- */
  /* Logos de l'entreprise (config LOGOS_ENTREPRISE) */
  const logos = (cls) => (CFG.LOGOS_ENTREPRISE || []).length
    ? '<div class="logos ' + (cls || '') + '">' + CFG.LOGOS_ENTREPRISE.map(l => '<img src="' + esc(l.src) + '" alt="' + esc(l.alt || '') + '">').join('') + '</div>' : '';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tpl = (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => vars[k] != null ? vars[k] : m);

  /* =====================================================================
     API — Worker Cloudflare
     ===================================================================== */
  const distant = {
    async appel(chemin, { method = 'GET', body, pin } = {}) {
      const headers = {};
      if (body) headers['Content-Type'] = 'application/json';
      if (pin) headers['X-Pin'] = pin;
      let r;
      try {
        r = await fetch(CFG.API_URL + chemin, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
      } catch (e) { throw erreur('Connexion au serveur impossible', 0); }
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw erreur(data.erreur || ('Erreur ' + r.status), r.status);
      if (data.now) decalage = new Date(data.now) - Date.now();
      return data;
    },
    tableau() { return this.appel('/board'); },
    enregistrer(p) { return this.appel('/checkin', { method: 'POST', body: p }); },
    visite(id, jeton) { return this.appel('/visit?id=' + encodeURIComponent(id) + '&t=' + encodeURIComponent(jeton)); },
    maj(id, patch) { return this.appel('/update', { method: 'POST', body: Object.assign({ id }, patch), pin: API.pin() }); },
    supprimer(id) { return this.appel('/delete', { method: 'POST', body: { id }, pin: API.pin() }); },
    historique(page) { return this.appel('/history?page=' + page, { pin: API.pin() }); },
    bloquer(quai, motif) { return this.appel('/block', { method: 'POST', body: { quai, motif }, pin: API.pin() }); },
    avis(id, jeton, note) { return this.appel('/feedback', { method: 'POST', body: { id, t: jeton, note } }); },
    partir(id, jeton) { return this.appel('/leave', { method: 'POST', body: { id, t: jeton } }); },
    // v2.6 — chauffeurs habituels et accueil visiteurs
    profils(q, cle) { return this.appel('/profiles?q=' + encodeURIComponent(q || '') + '&k=' + encodeURIComponent(cle || '')); },
    visiteurs(cle, avecPin) { return this.appel('/visitors?k=' + encodeURIComponent(cle || ''), { pin: avecPin ? API.pin() : '' }); },
    visiteurArrivee(p, avecPin) { return this.appel('/visitors/checkin', { method: 'POST', body: p, pin: avecPin ? API.pin() : '' }); },
    groupeArrivee(id, nb, cle, avecPin) { return this.appel('/visitors/arrive', { method: 'POST', body: { id, nb_present: nb, consignes_ok: true, cle }, pin: avecPin ? API.pin() : '' }); },
    visiteurSortie(id, cle, avecPin) { return this.appel('/visitors/leave', { method: 'POST', body: { id, cle }, pin: avecPin ? API.pin() : '' }); },
    visitePrevue(p) { return this.appel('/visitors/plan', { method: 'POST', body: p, pin: API.pin() }); },
    visiteurCorrection(id, statut) { return this.appel('/visitors/update', { method: 'POST', body: { id, statut }, pin: API.pin() }); },
    visiteurSupprimer(id) { return this.appel('/visitors/delete', { method: 'POST', body: { id }, pin: API.pin() }); },
    async verifierPin(pin) { try { await this.appel('/auth', { pin }); return true; } catch (e) { if (e.status === 401) return false; throw e; } }
  };

  /* =====================================================================
     API — mode démo (localStorage, mêmes règles que le Worker)
     ===================================================================== */
  const CLE_DEMO = 'acn_demo_v4';
  const pause = (ms) => new Promise(r => setTimeout(r, ms));
  const demo = {
    lire() {
      let db = null;
      try { db = JSON.parse(store.get(CLE_DEMO) || 'null'); } catch (e) { db = null; }
      // Données régénérées si absentes ou vieilles de plus de 6 h (les chronos resteraient figés sinon)
      if (!db || !db.rows || Date.now() - db.genere > 6 * 3600e3) { db = genererDemo(Date.now()); this.ecrire(db); }
      return db;
    },
    ecrire(db) { store.set(CLE_DEMO, JSON.stringify(db)); },
    publique(r) { const c = Object.assign({}, r); delete c.jeton; return c; },
    async tableau() {
      await pause(60);
      const db = this.lire(), t = Date.now();
      const rows = db.rows.filter(r => r.statut !== STATUT.FIN || (r.horodatage_sortie && t - new Date(r.horodatage_sortie) < 24 * 3600e3));
      return { now: new Date(t).toISOString(), rows: rows.map(this.publique) };
    },
    async enregistrer(p) {
      await pause(350);
      if (p.website) throw erreur('Refusé', 400);
      const db = this.lire();
      let t = new Date().toISOString();
      const tc = Date.parse(p.arrivee_client || '');
      if (Number.isFinite(tc) && Date.now() - tc > 30e3 && Date.now() - tc < 2 * 3600e3) t = new Date(tc).toISOString();
      if (p.profil_id) {
        const pr = PROFILS_DEMO.find(x => x.id === Number(p.profil_id));
        if (!pr) throw erreur('Profil introuvable', 404);
        p = Object.assign({}, p, { chauffeur: pr.nom, entreprise: pr.entreprise, plaque: p.plaque || pr.plaque, typologie: pr.typologie || 'Transporteur' });
      }
      const chauffeur = normaliserNom(p.chauffeur), entreprise = normaliserEntreprise(p.entreprise);
      if (chauffeur.length < 2 || !entreprise) throw erreur('Champs manquants', 400);
      const doublon = db.rows.find(r => r.statut === STATUT.ATTENTE && r.chauffeur.toLowerCase() === chauffeur.toLowerCase() && r.entreprise === entreprise && Date.now() - new Date(r.horodatage_arrivee) < 15 * 60e3);
      if (doublon) return { id: doublon.id, jeton: doublon.jeton, horodatage_arrivee: doublon.horodatage_arrivee, ticket: doublon.ticket, chauffeur: doublon.chauffeur, entreprise: doublon.entreprise, plaque: doublon.plaque };
      const ticket = prochainTicket(db.rows, t);
      const row = {
        id: ++db.dernierId, chauffeur, entreprise, typologie: p.typologie, statut: STATUT.ATTENTE, quai: null,
        langue: p.langue, canal: p.canal, consignes_ok: !!p.consignes_ok, horodatage_arrivee: t,
        horodatage_affectation: null, horodatage_mise_a_quai: null, horodatage_sortie: null,
        code_site: CFG.SITE_CODE, plaque: normaliserPlaque(p.plaque), commande: normaliserCommande(p.commande),
        motif_attente: '', dernier_appel: null, avis: null, ticket, protocole_ok: !!p.protocole_ok, jeton: Math.random().toString(36).slice(2, 12)
      };
      db.rows.push(row); this.ecrire(db);
      return p.profil_id ? { id: row.id, jeton: row.jeton, horodatage_arrivee: t, ticket, chauffeur: nomCourt(chauffeur), entreprise }
        : { id: row.id, jeton: row.jeton, horodatage_arrivee: t, ticket, chauffeur, entreprise, plaque: row.plaque };
    },
    async visite(id, jeton) {
      await pause(80);
      const rows = this.lire().rows, r = rows.find(x => String(x.id) === String(id));
      if (!r || r.jeton !== jeton) throw erreur('Visite introuvable', 404);
      const f = fileAttente(rows, Date.now()).get(r.id) || {};
      return { statut: r.statut, quai: r.quai, horodatage_arrivee: r.horodatage_arrivee, dernier_appel: r.dernier_appel, avis: r.avis || null, ticket: r.ticket || null, rang: f.rang || null, estime: f.estime || null };
    },
    async maj(id, patch) {
      await pause(120);
      const db = this.lire(), r = db.rows.find(x => x.id === id);
      if (!r) throw erreur('Visite introuvable (déjà supprimée ?)', 404);
      if (!estCamion(r) && !estHS(r) && patch.quai) throw erreur('Un visiteur ne reçoit pas de quai.', 400);
      if (estHS(r) && (('quai' in patch) || patch.statut === STATUT.ATTENTE || patch.rappel)) throw erreur('Un quai hors service peut seulement être remis en service.', 400);
      const quaiVise = ('quai' in patch) ? patch.quai : r.quai;
      const reouverture = r.statut === STATUT.FIN && patch.statut && patch.statut !== STATUT.FIN;
      if (quaiVise && (('quai' in patch && patch.quai !== r.quai) || reouverture)) {
        const pris = quaisPris(db.rows, id).get(Number(quaiVise));
        if (pris) throw erreur('Le quai ' + quaiVise + ' est déjà pris par ' + pris.chauffeur + '.', 409);
      }
      const now = new Date().toISOString(), ch = transition(r, patch, now);
      if ('motif' in patch) ch.motif_attente = String(patch.motif || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (patch.rappel) {
        const st = ch.statut || r.statut, q = ('quai' in ch) ? ch.quai : r.quai;
        if (st !== STATUT.ATTENTE || !q) throw erreur('Seul un chauffeur appelé à quai peut être rappelé.', 400);
        ch.dernier_appel = now;
      }
      Object.assign(r, ch);
      this.ecrire(db);
      return { row: this.publique(r) };
    },
    async supprimer(id) {
      await pause(100);
      const db = this.lire(); db.rows = db.rows.filter(x => x.id !== id); this.ecrire(db);
      return { ok: true };
    },
    async historique(page) {
      await pause(40);
      const rows = this.lire().rows.slice().sort((a, b) => new Date(b.horodatage_arrivee) - new Date(a.horodatage_arrivee));
      const parPage = 200, debut = (page - 1) * parPage;
      return { rows: rows.slice(debut, debut + parPage).map(this.publique), suivant: debut + parPage < rows.length };
    },
    async verifierPin() { return true; },
    async bloquer(quai, motif) {
      await pause(120);
      const db = this.lire(), q = Number(quai);
      if (!tousLesQuais().includes(q)) throw erreur('Quai inconnu', 400);
      const pris = quaisPris(db.rows).get(q);
      if (pris) throw erreur(estHS(pris) ? 'Le quai ' + q + ' est déjà hors service.' : 'Le quai ' + q + ' est occupé par ' + pris.chauffeur + ' : libérez-le d\'abord.', 409);
      const now = new Date().toISOString();
      const row = {
        id: ++db.dernierId, chauffeur: TYPO_HS, entreprise: '', typologie: TYPO_HS, statut: STATUT.QUAI, quai: q, langue: '', canal: 'pilotage',
        consignes_ok: false, horodatage_arrivee: now, horodatage_affectation: null, horodatage_mise_a_quai: now, horodatage_sortie: null,
        code_site: CFG.SITE_CODE, plaque: '', commande: '', motif_attente: String(motif || 'Autre').slice(0, 60), dernier_appel: null, avis: null, jeton: ''
      };
      db.rows.push(row); this.ecrire(db);
      return { row: this.publique(row) };
    },
    async partir(id, jeton) {
      await pause(120);
      const db = this.lire(), r = db.rows.find(x => String(x.id) === String(id));
      if (!r || r.jeton !== jeton) throw erreur('Visite introuvable', 404);
      if (estCamion(r)) throw erreur('Réservé aux visiteurs : la sortie d\'un camion est enregistrée par l\'exploitation.', 400);
      if (r.statut !== STATUT.FIN) { Object.assign(r, transition(r, { statut: STATUT.FIN }, new Date().toISOString())); this.ecrire(db); }
      return { ok: true, statut: r.statut };
    },
    async avis(id, jeton, note) {
      await pause(120);
      const db = this.lire(), r = db.rows.find(x => String(x.id) === String(id));
      if (!r || r.jeton !== jeton) throw erreur('Visite introuvable', 404);
      if (r.statut !== STATUT.FIN) throw erreur('La visite n\'est pas terminée.', 400);
      const n = Number(note); if (![1, 2, 3].includes(n)) throw erreur('Note invalide', 400);
      r.avis = n; this.ecrire(db);
      return { ok: true, avis: n };
    },
    // Ajoute un chauffeur fictif (bouton « Simuler une arrivée »)
    simulerArrivee() {
      const db = this.lire(), rnd = Math.random, ch = CHAUFFEURS_DEMO[Math.floor(rnd() * CHAUFFEURS_DEMO.length)];
      db.rows.push({
        ticket: prochainTicket(db.rows, new Date().toISOString()),
        id: ++db.dernierId, chauffeur: ch[0], entreprise: tirage(rnd, ENTREPRISES_DEMO), typologie: 'Transporteur',
        statut: STATUT.ATTENTE, quai: null, langue: ch[1], canal: rnd() < .7 ? 'qr' : 'borne', consignes_ok: true,
        horodatage_arrivee: new Date().toISOString(), horodatage_affectation: null, horodatage_mise_a_quai: null,
        horodatage_sortie: null, code_site: CFG.SITE_CODE, plaque: plaqueDemo(rnd, ch[1]), commande: rnd() < .6 ? commandeDemo(rnd) : '',
        motif_attente: '', dernier_appel: null, jeton: Math.random().toString(36).slice(2, 12)
      });
      this.ecrire(db);
    },
    // Attribue le premier quai libre au chauffeur qui attend depuis le plus longtemps (bouton « Simuler un appel »)
    simulerAppel() {
      const db = this.lire(), pris = quaisPris(db.rows);
      const r = db.rows.filter(x => x.statut === STATUT.ATTENTE && !x.quai).sort((a, b) => new Date(a.horodatage_arrivee) - new Date(b.horodatage_arrivee))[0];
      const q = tousLesQuais().find(n => !pris.has(n));
      if (!r || !q) return;
      Object.assign(r, transition(r, { quai: q }, new Date().toISOString()));
      this.ecrire(db);
    },
    reinitialiser() { this.ecrire(genererDemo(Date.now())); store.del(CLE_DEMO_V); },

    /* ----- v2.6 : chauffeurs habituels ----- */
    async profils(q) {
      await pause(120);
      q = String(q || '').trim().toLowerCase();
      if (q.length < 3) return { actif: true, profils: [] };
      const sa = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return { actif: true, profils: PROFILS_DEMO.filter(p => sa(p.nom).includes(sa(q))).slice(0, 8)
        .map(p => ({ id: p.id, nom: nomCourt(p.nom), entreprise: p.entreprise, typologie: p.typologie, langue: p.langue })) };
    },

    /* ----- v2.6 : accueil visiteurs ----- */
    lireV() {
      let db = null;
      try { db = JSON.parse(store.get(CLE_DEMO_V) || 'null'); } catch (e) { db = null; }
      if (!db || !db.rows || jourDe(new Date(db.genere).toISOString()) !== jourDe(new Date().toISOString())) { db = genererVisiteursDemo(Date.now()); this.ecrireV(db); }
      return db;
    },
    ecrireV(db) { store.set(CLE_DEMO_V, JSON.stringify(db)); },
    async visiteurs(cle, avecPin) {
      await pause(80);
      const db = this.lireV(), now = new Date().toISOString(), j = jourDe(now);
      const L = db.rows.filter(v => v.statut === 'PRESENT' || (v.statut === 'PREVU' && (avecPin || v.date_prevue === j)) ||
        (v.statut === 'PARTI' && v.horodatage_sortie && jourDe(v.horodatage_sortie) === j));
      return { now, aujourdhui: j, visiteurs: avecPin ? L : L.map(visiteurPublic) };
    },
    async visiteurArrivee(p) {
      await pause(300);
      const db = this.lireV();
      const prenom = normaliserNom(p.prenom).slice(0, 40), nom = normaliserNom(p.nom).slice(0, 40);
      if (!prenom || !nom || String(p.societe || '').trim().length < 2 || !p.motif) throw erreur('Champs manquants', 400);
      if (!p.consignes_ok) throw erreur('Les consignes de sécurité doivent être acceptées', 400);
      const v = { id: ++db.dernierId, type: 'Individuel', prenom, nom, societe: String(p.societe).trim().slice(0, 60), personne_visitee: normaliserNom(p.personne_visitee),
        motif: String(p.motif).trim().slice(0, 60), statut: 'PRESENT', date_prevue: '', heure_prevue: '', nb_prevu: null, nb_present: 1, liste_noms: '',
        horodatage_arrivee: new Date().toISOString(), horodatage_sortie: null, consignes_ok: true, canal: 'tablette' };
      db.rows.push(v); this.ecrireV(db);
      return { visiteur: visiteurPublic(v) };
    },
    async groupeArrivee(id, nb) {
      await pause(250);
      const db = this.lireV(), v = db.rows.find(x => x.id === Number(id));
      if (!v || v.type !== 'Groupe') throw erreur('Visite introuvable', 404);
      if (v.statut === 'PREVU') Object.assign(v, { statut: 'PRESENT', nb_present: Math.max(1, Math.min(500, Number(nb) || 1)), horodatage_arrivee: new Date().toISOString(), consignes_ok: true });
      this.ecrireV(db);
      return { visiteur: visiteurPublic(v) };
    },
    async visiteurSortie(id) {
      await pause(200);
      const db = this.lireV(), v = db.rows.find(x => x.id === Number(id));
      if (!v) throw erreur('Visite introuvable', 404);
      if (v.statut === 'PRESENT') Object.assign(v, { statut: 'PARTI', horodatage_sortie: new Date().toISOString() });
      this.ecrireV(db);
      return { visiteur: visiteurPublic(v) };
    },
    async visitePrevue(p) {
      await pause(200);
      const db = this.lireV();
      if (String(p.nom || '').trim().length < 2) throw erreur('Nom de la visite manquant', 400);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date_prevue || '')) throw erreur('Date invalide', 400);
      const nb = parseInt(p.nb_prevu, 10); if (!(nb >= 1 && nb <= 500)) throw erreur('Nombre de personnes prévu invalide (1 à 500)', 400);
      const champs = { nom: String(p.nom).trim().slice(0, 60), societe: String(p.societe || '').trim().slice(0, 60), personne_visitee: normaliserNom(p.personne_visitee),
        motif: String(p.motif || '').trim().slice(0, 60), date_prevue: p.date_prevue, heure_prevue: p.heure_prevue || '', nb_prevu: nb,
        liste_noms: String(p.liste_noms || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).join('\n') };
      let v = p.id ? db.rows.find(x => x.id === Number(p.id)) : null;
      if (v) Object.assign(v, champs);
      else { v = Object.assign({ id: ++db.dernierId, type: 'Groupe', prenom: '', statut: 'PREVU', nb_present: null, horodatage_arrivee: null, horodatage_sortie: null, consignes_ok: false, canal: 'tour' }, champs); db.rows.push(v); }
      this.ecrireV(db);
      return { visiteur: v };
    },
    async visiteurCorrection(id, statut) {
      await pause(150);
      const db = this.lireV(), v = db.rows.find(x => x.id === Number(id));
      if (!v) throw erreur('Visite introuvable', 404);
      if (statut === 'PRESENT' && v.statut === 'PARTI') Object.assign(v, { statut: 'PRESENT', horodatage_sortie: null });
      else if (statut === 'PREVU' && v.statut === 'PRESENT' && v.type === 'Groupe') Object.assign(v, { statut: 'PREVU', horodatage_arrivee: null, nb_present: null });
      else throw erreur('Correction impossible', 400);
      this.ecrireV(db);
      return { visiteur: v };
    },
    async visiteurSupprimer(id) {
      await pause(120);
      const db = this.lireV(); db.rows = db.rows.filter(x => x.id !== Number(id)); this.ecrireV(db);
      return { ok: true };
    }
  };

  /* Sur la tablette (sans code PIN) : pas de liste nominative des groupes */
  function visiteurPublic(v) {
    const c = Object.assign({}, v);
    delete c.liste_noms;
    return c;
  }
  const CLE_DEMO_V = 'acn_visiteurs_demo_v1';
  const PROFILS_DEMO = [
    { id: 1, nom: 'Piotr Kowalski', entreprise: 'XPO', plaque: 'WGM 4521K', langue: 'pl', typologie: 'Transporteur' },
    { id: 2, nom: 'Andrei Popescu', entreprise: 'SACHS TRANS', plaque: 'B 482 KPT', langue: 'ro', typologie: 'Transporteur' },
    { id: 3, nom: 'Michel Dupont', entreprise: 'BILS-DEROO', plaque: 'GH-482-KT', langue: 'fr', typologie: 'Transporteur' },
    { id: 4, nom: 'Michał Wójcik', entreprise: "LOG'S", plaque: 'PO 7731C', langue: 'pl', typologie: 'Transporteur' },
    { id: 5, nom: 'Karim Benali', entreprise: 'AMPERE', plaque: 'FR-219-LM', langue: 'fr', typologie: 'Transporteur' },
    { id: 6, nom: 'Jonas Petrauskas', entreprise: 'ITY', plaque: 'KLM 204', langue: 'lt', typologie: 'Transporteur' }
  ];
  function genererVisiteursDemo(t0) {
    const j = jourDe(new Date(t0).toISOString()), demain = jourDe(new Date(t0 + 24 * 3600e3).toISOString());
    const il = (min) => new Date(t0 - min * 60000).toISOString();
    let id = 0;
    const ind = (prenom, nom, societe, personne, motif, arr, dep) => ({ id: ++id, type: 'Individuel', prenom, nom, societe, personne_visitee: personne, motif,
      statut: dep == null ? 'PRESENT' : 'PARTI', date_prevue: '', heure_prevue: '', nb_prevu: null, nb_present: 1, liste_noms: '',
      horodatage_arrivee: il(arr), horodatage_sortie: dep == null ? null : il(dep), consignes_ok: true, canal: 'tablette' });
    const rows = [
      ind('Claire', 'Morel', 'APAVE', 'Sophie Marchand', 'Audit', 190, 70),
      ind('Hugo', 'Lambert', 'KONE', 'Marc Delattre', 'Intervention technique', 150, null),
      ind('Nadia', 'Haddad', 'RENAULT GROUP', 'Younes Mazouz', 'Réunion', 95, null),
      ind('Lucas', 'Petit', 'ADECCO', 'Sophie Marchand', 'Entretien', 60, 25),
      ind('Emma', 'Roussel', 'BILS-DEROO', 'Marc Delattre', 'Formation', 40, null),
      { id: ++id, type: 'Groupe', prenom: '', nom: 'Visite KTN', societe: 'KTN', personne_visitee: 'Younes Mazouz', motif: 'Visite de site', statut: 'PREVU',
        date_prevue: j, heure_prevue: '15:00', nb_prevu: 12, nb_present: null, liste_noms: 'Paul Girard\nInès Lefort\nThomas Caron', horodatage_arrivee: null, horodatage_sortie: null, consignes_ok: false, canal: 'tour' },
      { id: ++id, type: 'Groupe', prenom: '', nom: 'Comité client Renault', societe: 'RENAULT GROUP', personne_visitee: 'Marc Delattre', motif: 'Visite de site', statut: 'PRESENT',
        date_prevue: j, heure_prevue: '09:30', nb_prevu: 6, nb_present: 5, liste_noms: '', horodatage_arrivee: il(120), horodatage_sortie: null, consignes_ok: true, canal: 'tablette' },
      { id: ++id, type: 'Groupe', prenom: '', nom: 'Audit sécurité', societe: 'QHSE GROUPE', personne_visitee: 'Sophie Marchand', motif: 'Audit', statut: 'PREVU',
        date_prevue: demain, heure_prevue: '10:00', nb_prevu: 4, nb_present: null, liste_noms: '', horodatage_arrivee: null, horodatage_sortie: null, consignes_ok: false, canal: 'tour' }
    ];
    return { genere: t0, dernierId: id, rows };
  }

  /* ---------- Jeu de données fictif ---------- */
  const CHAUFFEURS_DEMO = [
    ['Michel Dupont', 'fr'], ['Julien Martin', 'fr'], ['Thomas Leroy', 'fr'], ['Kevin Dubois', 'fr'], ['Sébastien Lefebvre', 'fr'],
    ['Karim Benali', 'fr'], ['Piotr Kowalski', 'pl'], ['Tomasz Nowak', 'pl'], ['Marek Wiśniewski', 'pl'], ['Andrei Popescu', 'ro'],
    ['Florin Ionescu', 'ro'], ['Jonas Petrauskas', 'lt'], ['Darius Kazlauskas', 'lt'], ['Marco Rossi', 'it'], ['Luca Bianchi', 'it'],
    ['Javier García', 'es'], ['Hans Müller', 'de'], ['Georgi Ivanov', 'bg'], ['Ivan Petrov', 'ru'], ['Mehmet Yılmaz', 'tr'],
    ['João Silva', 'pt'], ['David Evans', 'en'], ['Nicolas Robert', 'fr'], ['Paweł Zieliński', 'pl'], ['Mihai Stan', 'ro']
  ];
  const ENTREPRISES_DEMO = [['BILS-DEROO', 24], ['XPO', 17], ["LOG'S", 15], ['AMPERE', 11], ['SACHS TRANS', 10], ['ITY', 8], ['AMBROISE BOUVIER', 8], ['TRANSPORTS LEROY', 4], ['NORD FRET', 3]];
  const POIDS_HEURE = [1, 1, .8, .6, 1.2, 4, 7, 8, 7, 6, 5, 3, 2.2, 5, 6.5, 6, 5, 3.2, 2.2, 1.6, 1.4, 2.2, 1.6, 1.2];
  const POIDS_QUAI = [[1, 6], [2, 5], [3, 8], [4, 5], [5, 4], [6, 3], [7, 6], [8, 10], [9, 9], [10, 6], [11, 5], [12, 3]];
  function tirage(rnd, pairs) {
    const tot = pairs.reduce((s, p) => s + p[1], 0); let x = rnd() * tot;
    for (const p of pairs) { x -= p[1]; if (x <= 0) return p[0]; }
    return pairs[pairs.length - 1][0];
  }
  // Immatriculations fictives au format du pays du chauffeur
  function plaqueDemo(rnd, langue) {
    const L = () => 'ABCDEFGHJKLMNPRSTVWXYZ'[Math.floor(rnd() * 22)], N = () => Math.floor(rnd() * 10);
    const f = {
      fr: () => L() + L() + '-' + N() + N() + N() + '-' + L() + L(), pl: () => 'W' + L() + ' ' + N() + N() + N() + N() + N(),
      ro: () => 'B ' + N() + N() + N() + ' ' + L() + L() + L(), lt: () => L() + L() + L() + ' ' + N() + N() + N(),
      de: () => 'M ' + L() + L() + ' ' + N() + N() + N() + N(), it: () => L() + L() + ' ' + N() + N() + N() + ' ' + L() + L(),
      es: () => N() + N() + N() + N() + ' ' + L() + L() + L(), bg: () => 'CA ' + N() + N() + N() + N() + ' ' + L() + L(),
      tr: () => '34 ' + L() + L() + L() + ' ' + N() + N() + N(), ru: () => 'A' + N() + N() + N() + 'BC 77',
      pt: () => L() + L() + '-' + N() + N() + '-' + L() + L(), en: () => L() + L() + N() + N() + ' ' + L() + L() + L()
    };
    return (f[langue] || f.fr)();
  }
  const commandeDemo = (rnd) => rnd() < .5 ? 'CMD' + String(Math.floor(rnd() * 900000) + 100000) : 'RDV-' + String(Math.floor(rnd() * 90000) + 10000);
  const MOTIFS_DEMO = [['Quai occupé', 40], ['Manque de personnel', 22], ['Marchandise pas prête', 15], ['Documents manquants', 10], ['Arrivée hors créneau', 8], ['Autre', 5]];
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function genererDemo(t0) {
    const rnd = mulberry32(Math.floor(t0 / 3600e3));
    const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
    const iso = (ms) => new Date(ms).toISOString();
    const rows = []; let id = 0;
    const heures = POIDS_HEURE.map((w, h) => [h, w]);
    // v2.6 : les visiteurs passent par l'accueil visiteurs (table à part) ; la borne chauffeurs ne voit que des camions
    const types = [['Transporteur', 95], ['Autre fournisseur', 5]];
    const nouvelle = (o) => {
      const ch = CHAUFFEURS_DEMO[Math.floor(rnd() * CHAUFFEURS_DEMO.length)];
      const langue = o.langue || ch[1];
      return Object.assign({
        id: ++id, chauffeur: ch[0], entreprise: tirage(rnd, ENTREPRISES_DEMO), typologie: 'Transporteur', statut: STATUT.FIN,
        quai: null, langue: ch[1], canal: rnd() < .72 ? 'qr' : 'borne', consignes_ok: true, horodatage_arrivee: null,
        horodatage_affectation: null, horodatage_mise_a_quai: null, horodatage_sortie: null,
        code_site: CFG.SITE_CODE, plaque: plaqueDemo(rnd, langue), commande: rnd() < .6 ? commandeDemo(rnd) : '',
        motif_attente: '', dernier_appel: null, avis: null, jeton: Math.random().toString(36).slice(2, 12)
      }, o);
    };
    // Situation en cours (définie d'abord : ses quais sont réservés dans l'historique)
    const m = (min) => iso(t0 - min * 60e3);
    const live = [
      { statut: STATUT.QUAI, quai: 2, horodatage_arrivee: m(96), horodatage_affectation: m(80), horodatage_mise_a_quai: m(74) },
      { statut: STATUT.QUAI, quai: 5, horodatage_arrivee: m(95), horodatage_affectation: m(58), horodatage_mise_a_quai: m(52), motif_attente: 'Quai occupé' },
      { statut: STATUT.QUAI, quai: 8, horodatage_arrivee: m(60), horodatage_affectation: m(46), horodatage_mise_a_quai: m(41) },
      { statut: STATUT.QUAI, quai: 9, horodatage_arrivee: m(41), horodatage_affectation: m(26), horodatage_mise_a_quai: m(22) },
      { statut: STATUT.QUAI, quai: 11, horodatage_arrivee: m(25), horodatage_affectation: m(12), horodatage_mise_a_quai: m(8) },
      { statut: STATUT.ATTENTE, quai: 4, horodatage_arrivee: m(16), horodatage_affectation: m(2) },
      { statut: STATUT.ATTENTE, horodatage_arrivee: m(37) },
      { statut: STATUT.ATTENTE, horodatage_arrivee: m(12) },
      { statut: STATUT.FIN, quai: 7, horodatage_arrivee: m(110), horodatage_affectation: m(95), horodatage_mise_a_quai: m(90), horodatage_sortie: m(6) },
      { statut: STATUT.FIN, quai: 3, horodatage_arrivee: m(130), horodatage_affectation: m(112), horodatage_mise_a_quai: m(105), horodatage_sortie: m(22), avis: 3 },
      { statut: STATUT.QUAI, quai: 12, typologie: TYPO_HS, chauffeur: TYPO_HS, entreprise: '', langue: '', canal: 'pilotage', consignes_ok: false, plaque: '', commande: '', jeton: '',
        horodatage_arrivee: m(95), horodatage_mise_a_quai: m(95), motif_attente: 'Panne de niveleur' }
    ];
    // Occupation de chaque quai, pour ne jamais mettre deux camions au même quai en même temps
    const occupe = {};
    const reserver = (q, a, b) => { (occupe[q] = occupe[q] || []).push([a, b]); };
    const libre = (q, a, b) => !(occupe[q] || []).some(([x, y]) => a < y + 5 * 60e3 && b + 5 * 60e3 > x);
    live.forEach(o => { if (o.quai) reserver(o.quai, Date.parse(o.horodatage_affectation || o.horodatage_mise_a_quai), o.horodatage_sortie ? Date.parse(o.horodatage_sortie) : Infinity); });

    // Quelques quais mis hors service ces dernières semaines (réservés avant de placer les camions)
    const minuitHS = new Date(t0); minuitHS.setHours(0, 0, 0, 0);
    [19, 13, 8, 4, 1].forEach(j => {
      const q = tirage(rnd, POIDS_QUAI), debut = minuitHS.getTime() - j * 864e5 + (6 + rnd() * 9) * 3600e3, fin = debut + (70 + rnd() * 170) * 60e3;
      if (!libre(q, debut, fin)) return;
      reserver(q, debut, fin);
      rows.push(nouvelle({ typologie: TYPO_HS, chauffeur: TYPO_HS, entreprise: '', langue: '', canal: 'pilotage', consignes_ok: false, plaque: '', commande: '', jeton: '',
        quai: q, horodatage_arrivee: iso(debut), horodatage_mise_a_quai: iso(debut), horodatage_sortie: iso(fin),
        motif_attente: tirage(rnd, [['Panne de porte', 30], ['Panne de niveleur', 25], ['Nettoyage', 20], ['Maintenance préventive', 15], ['Autre', 10]]) }));
    });

    // Historique : 21 jours, visites terminées
    const minuit = new Date(t0); minuit.setHours(0, 0, 0, 0);
    for (let j = 21; j >= 0; j--) {
      const jour = new Date(minuit); jour.setDate(jour.getDate() - j);
      const dow = jour.getDay();
      const n = dow === 0 ? 3 + Math.floor(rnd() * 4) : dow === 6 ? 12 + Math.floor(rnd() * 7) : 30 + Math.floor(rnd() * 15);
      const arrivees = Array.from({ length: n }, () => jour.getTime() + tirage(rnd, heures) * 3600e3 + Math.floor(rnd() * 60) * 60e3).sort((a, b) => a - b);
      for (const arr of arrivees) {
        if (arr > t0 - 2.5 * 3600e3) continue;
        const typ = tirage(rnd, types);
        const surQuai = typ === 'Transporteur' || typ === 'Autre fournisseur';
        const ent = tirage(rnd, ENTREPRISES_DEMO);
        const lent = ent === 'SACHS TRANS' || ent === 'NORD FRET' ? 1.35 : ent === 'XPO' ? .85 : 1;
        let attente = Math.min(115, Math.max(3, lent * Math.exp(Math.log(17) + .62 * gauss())));
        const occ = Math.min(160, Math.max(12, lent * Math.exp(Math.log(41) + .38 * gauss())));
        if (surQuai) {
          // Premier quai libre (pondéré) ; si tout est pris, le camion attend 10 min de plus
          let quai = null, mise, aff;
          for (let essai = 0; essai < 8 && !quai; essai++) {
            mise = arr + attente * 60e3; aff = mise - Math.min(attente, 4 + rnd() * 6) * 60e3;
            const libres = POIDS_QUAI.filter(([q]) => libre(q, aff, mise + occ * 60e3));
            if (libres.length) quai = tirage(rnd, libres); else attente += 10;
          }
          if (!quai || mise + occ * 60e3 > t0) continue;
          reserver(quai, aff, mise + occ * 60e3);
          // Avis laissé sur le téléphone (environ 1 chauffeur sur 2 passés par le QR code), plus sévère après une longue attente
          const canal = rnd() < .72 ? 'qr' : 'borne';
          const avis = canal === 'qr' && rnd() < .55 ? tirage(rnd, attente < 20 ? [[3, 80], [2, 15], [1, 5]] : attente < 45 ? [[3, 55], [2, 30], [1, 15]] : [[3, 22], [2, 35], [1, 43]]) : null;
          rows.push(nouvelle({ avis, canal, typologie: typ, entreprise: ent, quai, horodatage_arrivee: iso(arr),
            horodatage_affectation: iso(aff), horodatage_mise_a_quai: iso(mise), horodatage_sortie: iso(mise + occ * 60e3),
            motif_attente: attente > CFG.SEUIL_ATTENTE_MIN && rnd() > .12 ? tirage(rnd, attente > 50 ? [['Quai occupé', 60], ['Manque de personnel', 25], ['Autre', 5]] : MOTIFS_DEMO) : '' }));
        } else {
          rows.push(nouvelle({ typologie: typ, entreprise: typ === 'Collaborateur interne' ? 'BILS-DEROO' : 'SERVITEC', consignes_ok: false, plaque: '', commande: '',
            horodatage_arrivee: iso(arr), horodatage_mise_a_quai: iso(arr + (2 + rnd() * 9) * 60e3), horodatage_sortie: iso(arr + (25 + rnd() * 120) * 60e3) }));
        }
      }
    }
    const deja = new Set();
    live.forEach(o => {
      let ch; do { ch = CHAUFFEURS_DEMO[Math.floor(rnd() * CHAUFFEURS_DEMO.length)]; } while (deja.has(ch[0]));
      deja.add(ch[0]);
      rows.push(nouvelle(Object.assign({ chauffeur: ch[0], langue: ch[1] }, o)));
    });
    // Tickets du jour : numérotés dans l'ordre d'arrivée, chaque jour (les quais hors service ne comptent pas)
    const parJour = new Map();
    rows.filter(r => !estHS(r)).sort((a, b) => new Date(a.horodatage_arrivee) - new Date(b.horodatage_arrivee)).forEach(r => {
      const j = jourDe(r.horodatage_arrivee), n = (parJour.get(j) || 0) + 1;
      parJour.set(j, n); r.ticket = n;
    });
    return { genere: t0, dernierId: id, rows };
  }

  /* ---------- Point d'entrée unique ---------- */
  const API = Object.assign(Object.create(null), {
    demo: !CFG.API_URL,
    pin() { return store.get('acn_pin') || ''; },
    memoriserPin(p) { store.set('acn_pin', p); },
    oublierPin() { store.del('acn_pin'); }
  });
  ['tableau', 'enregistrer', 'visite', 'maj', 'supprimer', 'historique', 'verifierPin', 'bloquer', 'avis', 'partir',
    'profils', 'visiteurs', 'visiteurArrivee', 'groupeArrivee', 'visiteurSortie', 'visitePrevue', 'visiteurCorrection', 'visiteurSupprimer'].forEach(k => {
    API[k] = (...a) => (API.demo ? demo : distant)[k](...a);
  });
  API.demoOutils = demo;

  /* Bandeau « mode démo » */
  function bandeauDemo(opts) {
    if (!API.demo) return;
    opts = opts || {};
    const b = document.createElement('div');
    b.className = 'demo' + (opts.discret ? ' discret' : '') + (opts.haut ? ' haut' : '');
    b.innerHTML = '<span>Mode démo</span>' + (opts.simuler ? '<button type="button" data-a="sim">Simuler une arrivée</button>' : '') +
      (opts.appeler ? '<button type="button" data-a="appel">Simuler un appel à quai</button>' : '') +
      '<button type="button" class="sec" data-a="reset">Réinitialiser</button>';
    b.addEventListener('click', (e) => {
      const a = e.target.closest('button'); if (!a) return;
      if (a.dataset.a === 'sim') demo.simulerArrivee(); else if (a.dataset.a === 'appel') demo.simulerAppel(); else demo.reinitialiser();
      if (opts.onChange) opts.onChange();
    });
    document.body.appendChild(b);
  }

  /* ---------- Liens entre écrans ----------
     Dans le cadre d'une page Pingflow, un bouton qui ouvre un nouvel onglet pointe vers la page
     Pingflow (CFG.LIENS) ; un lien qui reste dans le même onglet garde l'adresse directe, qui
     s'ouvre dans le cadre (sinon la page Pingflow s'afficherait dans elle-même). Hors cadre et
     en démo : adresse directe, comme avant. */
  const DANS_CADRE = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
  function lien(nom, direct, nouvelOnglet) {
    const p = (CFG.LIENS || {})[nom];
    return (p && DANS_CADRE && nouvelOnglet && !API.demo) ? p : direct;
  }

  window.ACN = {
    lien, DANS_CADRE,
    CFG, STATUT, ORDRE, store, maintenant, fmtHeure, fmtDate, minutesEntre, minutesDepuis, duree, partiesLocales, equipeDe,
    etat, celluleDe, tousLesQuais, typologie, quaisPris, transition, normaliserNom, normaliserEntreprise,
    normaliserPlaque, normaliserCommande, fileAttente, CLE_DEMO, planSite, flap, mouvementReduit, TYPO_HS, estHS, estCamion, nomCourt,
    icone, ICONE_ETAT, picto, PICTOS_CONSIGNES, drapeau, esc, tpl, API, bandeauDemo, logos, jourDe
  };
  // Emplacements marqués data-logos : remplis automatiquement
  document.querySelectorAll('[data-logos]').forEach(el => { el.outerHTML = logos(el.getAttribute('data-logos')); });
})();
