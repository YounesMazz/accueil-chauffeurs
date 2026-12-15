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
  let surChangement = () => {}, surBlocage = () => {}, surEtat = () => {};
  const suivis = new Map();

  /* État du son, affiché par l'écran (pastille haut-parleur) :
     ok (vert) | secours (orange : la voix en ligne a échoué, la voix installée sur le PC a pris le relais)
     erreur (rouge : annonce ratée) | bloque (rouge : le navigateur attend un clic) */
  const son = { etat: 'ok', t: null, detail: '' };
  function noterSon(etat, detail) { son.etat = etat; son.t = Date.now(); son.detail = detail || ''; try { surEtat(Object.assign({}, son)); } catch (e) { /* écran */ } }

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
  // Voix installée sur le PC (sans internet) pour une langue, si elle existe
  function voixLocale(code) {
    const cible = (BCP47[code] || code).toLowerCase();
    const cands = voix.filter(v => v.localService && v.lang && v.lang.replace('_', '-').toLowerCase().split('-')[0] === code);
    return cands.sort((a, b) => (b.lang.replace('_', '-').toLowerCase() === cible) - (a.lang.replace('_', '-').toLowerCase() === cible))[0] || null;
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

  /* Anti-doublon : la même annonce (même chauffeur, même quai) n'est pas refaite dans les 90 s,
     même si l'état lu au rafraîchissement a « clignoté » (réponse réseau en retard, réponse ancienne…).
     Seuls le bouton « Rappeler » et le rappel automatique au bout de 10 min forcent une nouvelle annonce. */
  const dejaDit = new Map();
  const ANTI_DOUBLON_MS = 90000;
  function annoncer(row, type, force) {
    if (!actif) return;
    const d = dejaDit.get(row.id), t = Date.now();
    if (!force && d && d.type === type && d.q === row.quai && t - d.t < ANTI_DOUBLON_MS) return;
    dejaDit.set(row.id, { type, q: row.quai, t });
    for (const [id, x] of dejaDit) if (t - x.t > 3 * ANTI_DOUBLON_MS) dejaDit.delete(id);
    file = file.filter(a => a.id !== row.id);
    const c = choisir(row.langue);
    file.push({ id: row.id, type, texte: texte(row, type, c.code), voix: c.voix, lang: BCP47[c.code], code: c.code, row });
    traiter();
  }

  /* Une annonce = un énoncé. Comme avant la v2.6 : on ne coupe jamais une voix qui parle,
     on laisse le navigateur signaler la fin. « parti » = la voix a commencé à parler. */
  function dire(a, apres) {
    try { if (synth.paused) synth.resume(); } catch (e) { /* navigateur */ }
    const u = new SpeechSynthesisUtterance(a.texte);
    u.lang = a.lang; if (a.voix) u.voice = a.voix; u.rate = P.vitesse; u.volume = 1;
    let fini = false, parti = false;
    const garde = setTimeout(() => { synth.cancel(); fin(); }, 30000); // sécurité si le navigateur ne signale jamais la fin
    function fin(e) { if (fini) return; fini = true; clearTimeout(garde); apres(e, parti); }
    u.onstart = () => { parti = true; };
    u.onboundary = () => { parti = true; };
    u.onend = () => fin();
    u.onerror = (e) => fin(e);
    synth.speak(u);
  }
  // Erreurs qui signifient « la voix n'a pas pu parler » (voix en ligne sans réseau, voix indisponible…)
  const ECHECS_VOIX = ['network', 'synthesis-failed', 'synthesis-unavailable', 'voice-unavailable', 'language-unavailable', 'audio-busy', 'audio-hardware'];
  // Voix installée sur le PC, pour remplacer une voix en ligne qui n'a pas pu parler (une seule fois par annonce)
  function versionLocale(a) {
    if (a.local || !a.voix || a.voix.localService) return null;
    const v = voixLocale(a.code) || (a.code !== P.langue_secours ? voixLocale(P.langue_secours) : null);
    if (!v) return null;
    const code = v.lang.replace('_', '-').toLowerCase().split('-')[0];
    return Object.assign({}, a, { voix: v, lang: v.lang, code, local: true, texte: a.row ? texte(a.row, a.type, code) : a.texte });
  }
  const PAUSE_MS = Math.max(0, Number(P.pause_s ?? 2)) * 1000; // silence entre deux répétitions

  function traiter() {
    if (parle || !debloque || !file.length) return;
    parle = true;
    const a = file.shift();
    enCours = a.id; surChangement();
    carillon().then(() => {
      let n = 0, courante = a, reussi = false, secours = false;
      const suite = (e, parti) => {
        if (e && e.error === 'not-allowed') {
          debloque = false; parle = false; enCours = null; file.unshift(a); surChangement(); noterSon('bloque'); surBlocage(); return;
        }
        // La voix en ligne n'a pas pu parler du tout : on remplace CETTE répétition par la voix du PC (jamais en plus)
        if (e && !parti && ECHECS_VOIX.indexOf(e.error) >= 0 && !secours) {
          secours = true;
          const loc = versionLocale(courante);
          if (loc) { courante = loc; setTimeout(() => dire(courante, suite), 600); return; }
        }
        if (!e || parti) {
          // La voix a parlé (même si le navigateur signale une erreur une fois la phrase terminée)
          reussi = true;
          if (courante.local) noterSon('secours', courante.voix ? courante.voix.name : '');
          else if (son.etat !== 'ok' || son.t === null) noterSon('ok');
          else son.t = Date.now();
        } else if (ECHECS_VOIX.indexOf(e.error) >= 0 && !reussi) noterSon('erreur', e.error);
        if (++n < P.repetitions) setTimeout(() => dire(courante, suite), PAUSE_MS);
        else { parle = false; enCours = null; surChangement(); setTimeout(traiter, 1500); }
      };
      dire(courante, suite);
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
      if (e === 'appel' && (s.e !== 'appel' || s.q !== r.quai || rappel)) { annoncer(r, 'appel', rappel); s.t = t; s.n = 0; }
      else if (e === 'appel' && P.rappel_min > 0 && s.n < P.rappels_max && t - s.t > P.rappel_min * 60e3) { annoncer(r, 'appel', true); s.t = t; s.n++; }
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
    debloque = true; if (son.etat === 'bloque') noterSon('ok'); traiter();
  }

  function init(o) {
    o = o || {};
    surChangement = o.surChangement || surChangement;
    surBlocage = o.surBlocage || surBlocage;
    surEtat = o.surEtat || surEtat;
    actif = !!synth && P.active && new URLSearchParams(location.search).get('voix') !== '0';
    if (!actif) return false;
    chargerVoix();
    if ('onvoiceschanged' in synth) synth.onvoiceschanged = chargerVoix;
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ctx = null; }
    sonder((ok) => { if (ok) { debloque = true; traiter(); } else { noterSon('bloque'); surBlocage(); } });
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
    const row = { chauffeur: 'Michel Dupont', quai: 4 };
    file.push({ id: o.id, type: o.type, texte: texte(row, o.type, c.code), voix: c.voix, lang: BCP47[c.code], code: c.code, row });
    actif = true; traiter();
  }

  window.ANNONCES = { init, suivre, debloquer, diagnostic, essayer, enCours: () => enCours, actif: () => actif, debloque: () => debloque, son: () => Object.assign({}, son) };
})();
