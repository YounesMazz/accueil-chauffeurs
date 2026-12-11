/* Annonces vocales de l'écran de la salle d'attente.
   Synthèse vocale intégrée au navigateur (Web Speech API) : gratuite, sans serveur.
   Quand un quai est attribué, l'écran joue un carillon puis annonce, dans la langue
   choisie par le chauffeur sur la borne : « Piotr Kowalski. Proszę podjechać do rampy 4… ». */
(function () {
  'use strict';
  const { CFG, etat, tpl } = window.ACN;
  const I18N = window.I18N;
  const P = Object.assign({
    active: true, repetitions: 2, rappel_min: 10, rappels_max: 2, annoncer_fin: true, langue_secours: 'en', vitesse: 0.92
  }, CFG.VOIX || {});
  const BCP47 = { fr: 'fr-FR', en: 'en-GB', es: 'es-ES', it: 'it-IT', pl: 'pl-PL', de: 'de-DE', pt: 'pt-PT', ro: 'ro-RO', lt: 'lt-LT', bg: 'bg-BG', tr: 'tr-TR', ru: 'ru-RU' };
  const synth = ('speechSynthesis' in window) ? window.speechSynthesis : null;

  let voix = [], file = [], parle = false, debloque = false, actif = false, ctx = null, enCours = null, premier = true;
  let surChangement = () => {}, surBlocage = () => {};
  const suivis = new Map();

  function chargerVoix() { voix = synth ? synth.getVoices() : []; }

  // Meilleure voix pour une langue : région exacte, puis voix « naturelles » (Edge, Google), puis la première trouvée
  function voixPour(code) {
    const cible = (BCP47[code] || code).toLowerCase();
    const cands = voix.filter(v => v.lang && v.lang.replace('_', '-').toLowerCase().split('-')[0] === code);
    if (!cands.length) return null;
    const score = (v) => (v.lang.replace('_', '-').toLowerCase() === cible ? 4 : 0) + (/natural|neural|online|google|premium|enhanced/i.test(v.name) ? 2 : 0);
    return cands.sort((a, b) => score(b) - score(a))[0];
  }
  function choisir(langue) {
    let code = I18N[langue] ? langue : 'fr', v = voixPour(code);
    if (!v && code !== P.langue_secours) { const s = voixPour(P.langue_secours); if (s) { code = P.langue_secours; v = s; } }
    return { code, voix: v };
  }
  function texte(row, type, code) {
    const T = I18N[code];
    return type === 'fin'
      ? row.chauffeur + '. ' + T.st_fin_titre + '. ' + T.st_fin_txt
      : row.chauffeur + '. ' + tpl(T.st_appel_titre, { q: row.quai }) + '. ' + T.st_appel_txt;
  }

  // Carillon deux tons avant chaque annonce
  function carillon() {
    return new Promise((ok) => {
      if (!ctx || ctx.state !== 'running') return ok();
      try {
        const t = ctx.currentTime;
        [[784, 0], [587, .42]].forEach(([f, d]) => {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
          g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(.35, t + d + .03); g.gain.exponentialRampToValueAtTime(.001, t + d + 1.1);
          o.start(t + d); o.stop(t + d + 1.15);
        });
        setTimeout(ok, 1500);
      } catch (e) { ok(); }
    });
  }

  function annoncer(row, type) {
    if (!actif) return;
    file = file.filter(a => a.id !== row.id);
    const c = choisir(row.langue);
    file.push({ id: row.id, type, texte: texte(row, type, c.code), voix: c.voix, lang: BCP47[c.code] });
    traiter();
  }

  function dire(a, apres) {
    const u = new SpeechSynthesisUtterance(a.texte);
    u.lang = a.lang; if (a.voix) u.voice = a.voix; u.rate = P.vitesse; u.volume = 1;
    let fini = false;
    const garde = setTimeout(() => { synth.cancel(); fin(); }, 25000); // sécurité si le navigateur ne signale pas la fin
    function fin(e) { if (fini) return; fini = true; clearTimeout(garde); apres(e); }
    u.onend = () => fin();
    u.onerror = (e) => fin(e);
    synth.speak(u);
  }

  function traiter() {
    if (parle || !debloque || !file.length) return;
    parle = true;
    const a = file.shift();
    enCours = a.id; surChangement();
    carillon().then(() => {
      let n = 0;
      const suite = (e) => {
        if (e && e.error === 'not-allowed') {
          debloque = false; parle = false; enCours = null; file.unshift(a); surChangement(); surBlocage(); return;
        }
        if (++n < P.repetitions) setTimeout(() => dire(a, suite), 1200);
        else { parle = false; enCours = null; surChangement(); setTimeout(traiter, 1500); }
      };
      dire(a, suite);
    });
  }

  /* Suit les changements d'état à chaque rafraîchissement de l'écran */
  function suivre(rows) {
    if (!actif) return;
    const t = Date.now();
    rows.forEach(r => {
      const e = etat(r), s = suivis.get(r.id);
      if (!s) {
        suivis.set(r.id, { e, q: r.quai, t, n: 0, da: r.dernier_appel || null });
        if (!premier && e === 'appel') annoncer(r, 'appel');
        return;
      }
      const rappel = e === 'appel' && r.dernier_appel && r.dernier_appel !== s.da; // bouton « Rappeler » de la tour de contrôle
      s.da = r.dernier_appel || null;
      if (e === 'appel' && (s.e !== 'appel' || s.q !== r.quai || rappel)) { annoncer(r, 'appel'); s.t = t; s.n = 0; }
      else if (e === 'appel' && P.rappel_min > 0 && s.n < P.rappels_max && t - s.t > P.rappel_min * 60e3) { annoncer(r, 'appel'); s.t = t; s.n++; }
      else if (e === 'fin' && s.e !== 'fin' && P.annoncer_fin) annoncer(r, 'fin');
      s.e = e; s.q = r.quai;
    });
    // Annonces devenues inutiles (chauffeur déjà à quai, visite supprimée) retirées de la file
    file = file.filter(a => { if (typeof a.id === 'string') return true; const r = rows.find(x => x.id === a.id); return r && etat(r) === (a.type === 'fin' ? 'fin' : 'appel'); });
    premier = false;
  }

  /* Le navigateur n'autorise le son qu'après un clic, sauf si Chrome/Edge est lancé
     avec --autoplay-policy=no-user-gesture-required. On teste avec une phrase muette. */
  function sonder(cb) {
    let rep = false;
    const repondre = (ok) => { if (!rep) { rep = true; cb(ok); } };
    const u = new SpeechSynthesisUtterance('.');
    u.volume = 0; u.lang = 'fr-FR';
    u.onstart = () => repondre(true);
    u.onend = () => repondre(true);
    u.onerror = (e) => repondre(e.error !== 'not-allowed');
    setTimeout(() => { if (!rep) { synth.cancel(); repondre(false); } }, 3000);
    synth.speak(u);
  }

  function debloquer() { // à appeler depuis un clic
    if (!synth) return;
    try { if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); ctx.resume(); } catch (e) { ctx = null; }
    const u = new SpeechSynthesisUtterance(' '); u.volume = 0; synth.speak(u);
    debloque = true; traiter();
  }

  function init(o) {
    o = o || {};
    surChangement = o.surChangement || surChangement;
    surBlocage = o.surBlocage || surBlocage;
    actif = !!synth && P.active && new URLSearchParams(location.search).get('voix') !== '0';
    if (!actif) return false;
    chargerVoix();
    if ('onvoiceschanged' in synth) synth.onvoiceschanged = chargerVoix;
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ctx = null; }
    sonder((ok) => { if (ok) { debloque = true; traiter(); } else surBlocage(); });
    return true;
  }

  /* Page de test (ecran.html?voix=test) : quelle voix pour chaque langue */
  function diagnostic() {
    chargerVoix();
    return CFG.LANGUES.map(code => {
      const v = voixPour(code), s = choisir(code);
      return { code, nom: I18N[code].nom, voix: v ? v.name : null, secours: v ? null : (s.voix ? s.voix.name + ' (' + I18N[s.code].nom + ')' : null) };
    });
  }
  function essayer(code) {
    debloquer();
    annoncerTexte({ id: 'test-' + code, type: 'appel', langue: code });
  }
  function annoncerTexte(o) {
    const c = choisir(o.langue);
    file.push({ id: o.id, type: o.type, texte: texte({ chauffeur: 'Michel Dupont', quai: 4 }, o.type, c.code), voix: c.voix, lang: BCP47[c.code] });
    actif = true; traiter();
  }

  window.ANNONCES = { init, suivre, debloquer, diagnostic, essayer, enCours: () => enCours, actif: () => actif, debloque: () => debloque };
})();
