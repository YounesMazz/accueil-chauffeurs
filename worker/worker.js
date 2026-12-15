/**
 * Accueil Chauffeurs Numérique — Worker Cloudflare (proxy Baserow)
 *
 * Rôle : garder le token Baserow secret, valider les données, poser les
 * horodatages côté serveur (non falsifiables depuis un navigateur) et
 * protéger les actions d'exploitation par un code PIN.
 *
 * Variables (Settings > Variables and Secrets) :
 *   BASEROW_URL      https://table.pingflow.io           (texte)
 *   TABLE_ID         id de la table « Accueil chauffeurs » (texte)
 *   SITE_CODE        LAMBRES1                            (texte)
 *   ALLOWED_ORIGINS  https://younesmazz.github.io        (texte, séparer par des virgules)
 *   QUAIS            1-12                                (texte, optionnel)
 *   BASEROW_TOKEN    token Baserow                       (SECRET)
 *   PIN              code de la tour de contrôle         (SECRET)
 *   CHECKIN_KEY      clé ajoutée dans l'URL du QR code   (SECRET, optionnel)
 *   VISITEURS_TABLE_ID  id de la table « Visiteurs »       (texte, accueil visiteurs — v2.6)
 *   VISITEURS_KEY       clé de la tablette visiteurs, dans son adresse ?k= (SECRET, recommandé — v2.6).
 *                       Sans elle, la clé du QR code chauffeurs sert aussi pour les visiteurs, avec des noms abrégés.
 *   PROFILS_TABLE_ID    id de la table « Chauffeurs habituels » (texte, facultatif — v2.6)
 *
 * Routes :
 *   GET  /board                 visites en cours + terminées < 24 h (public, sans jeton)
 *   POST /checkin               enregistrement d'un chauffeur (borne / QR)
 *   GET  /visit?id=&t=          suivi d'une visite par le chauffeur (jeton obligatoire) : statut, quai, position, attente estimée
 *   GET  /auth                  vérification du PIN            (X-Pin)
 *   POST /update {id,statut?,quai?,motif?,rappel?}             (X-Pin)
 *   POST /delete {id}                                          (X-Pin)
 *   GET  /history?page=N        historique, 200 lignes/page    (X-Pin)
 *   POST /block {quai,motif}    met un quai hors service       (X-Pin) — remise en service : /update {id, statut:'OPERATION TERMINEE'}
 *   POST /leave {id,t}          un visiteur (pas un camion) signale son départ depuis son téléphone (jeton obligatoire)
 *   POST /feedback {id,t,note}  avis du chauffeur en fin de visite, note 1 à 3 (jeton obligatoire, champ Baserow « avis »)
 *
 *   Chauffeurs habituels (table PROFILS_TABLE_ID) :
 *   GET  /profiles?q=&k=        recherche d'un profil, 3 lettres minimum ; renvoie le nom abrégé et le transporteur
 *   POST /checkin {profil_id}   le Worker complète nom, transporteur et plaque depuis le profil
 *
 *   Accueil visiteurs (table VISITEURS_TABLE_ID) :
 *   GET  /visitors?k=           présents, partis du jour et visites de groupe prévues (clé visiteurs ou X-Pin : noms complets)
 *   POST /visitors/checkin      enregistrement d'un visiteur sur la tablette (clé)
 *   POST /visitors/arrive       arrivée d'un groupe prévu, nombre de présents (clé)
 *   POST /visitors/leave        sortie d'un visiteur ou d'un groupe (clé ou X-Pin)
 *   POST /visitors/plan         prévoir ou modifier une visite de groupe          (X-Pin)
 *   POST /visitors/update       correction : remettre présent / sorti            (X-Pin)
 *   POST /visitors/delete       supprimer une visite                              (X-Pin)
 */

const STATUT = { ATTENTE: 'EN ATTENTE', QUAI: 'A QUAI', FIN: 'OPERATION TERMINEE' };
const ORDRE = { 'EN ATTENTE': 0, 'A QUAI': 1, 'OPERATION TERMINEE': 2 };
const TYPOLOGIES = ['Transporteur', 'Collaborateur interne', 'Client', 'Prestataire maintenance', 'Autre fournisseur', 'Relations publiques'];
const LANGUES = ['fr', 'en', 'es', 'it', 'pl', 'de', 'pt', 'ro', 'lt', 'bg', 'tr', 'ru'];
const CANAUX = ['qr', 'borne'];
// Visites qui attendent un quai (elles comptent pour la position dans la file)
const TYPES_QUAI = ['Transporteur', 'Autre fournisseur'];
// Quai hors service : ligne de la même table, statut A QUAI tant qu'il est bloqué
const TYPO_HS = 'Quai hors service';
// Visiteur (collaborateur, client, prestataire…) : pas de quai ; A QUAI veut dire « accueilli », l'heure va dans horodatage_mise_a_quai
const estVisiteur = (r) => !TYPES_QUAI.includes(r.typologie) && r.typologie !== TYPO_HS;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; this.expose = true; }
}

export default {
  async fetch(req, env) {
    const cors = enTetesCors(req.headers.get('Origin') || '', env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      const url = new URL(req.url);
      const route = req.method + ' ' + (url.pathname.replace(/\/+$/, '') || '/');
      switch (route) {
        case 'GET /board': return json(await tableau(env), 200, cors);
        case 'POST /checkin': return json(await enregistrer(await lireCorps(req), env), 200, cors);
        case 'GET /visit': return json(await visite(url, env), 200, cors);
        case 'GET /auth': verifierPin(req, env); return json({ ok: true }, 200, cors);
        case 'POST /update': verifierPin(req, env); return json(await mettreAJour(await lireCorps(req), env), 200, cors);
        case 'POST /delete': verifierPin(req, env); return json(await supprimer(await lireCorps(req), env), 200, cors);
        case 'GET /history': verifierPin(req, env); return json(await historique(url, env), 200, cors);
        case 'POST /block': verifierPin(req, env); return json(await bloquer(await lireCorps(req), env), 200, cors);
        case 'POST /feedback': return json(await avis(await lireCorps(req), env), 200, cors);
        case 'POST /leave': return json(await partir(await lireCorps(req), env), 200, cors);
        case 'GET /profiles': return json(await profils(url, env), 200, cors);
        case 'GET /visitors': return json(await visiteurs(req, url, env), 200, cors);
        case 'POST /visitors/checkin': return json(await visiteurArrivee(req, await lireCorps(req), env), 200, cors);
        case 'POST /visitors/arrive': return json(await groupeArrivee(req, await lireCorps(req), env), 200, cors);
        case 'POST /visitors/leave': return json(await visiteurSortie(req, await lireCorps(req), env), 200, cors);
        case 'POST /visitors/plan': verifierPin(req, env); return json(await visitePrevue(await lireCorps(req), env), 200, cors);
        case 'POST /visitors/update': verifierPin(req, env); return json(await visiteurCorrection(await lireCorps(req), env), 200, cors);
        case 'POST /visitors/delete': verifierPin(req, env); return json(await visiteurSupprimer(await lireCorps(req), env), 200, cors);
        case 'GET /': return json({ service: 'Accueil chauffeurs', ok: true }, 200, cors);
        default: return json({ erreur: 'Route inconnue' }, 404, cors);
      }
    } catch (e) {
      if (!e.expose) console.log('Erreur', e && e.stack || e);
      return json({ erreur: e.expose ? e.message : 'Erreur serveur' }, e.status || 500, cors);
    }
  }
};

/* ---------------- Utilitaires HTTP ---------------- */
function enTetesCors(origin, env) {
  const autorisees = String(env.ALLOWED_ORIGINS || '*').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  const ok = autorisees.includes('*') ? '*' : (autorisees.includes(origin) ? origin : autorisees[0] || '');
  return {
    'Access-Control-Allow-Origin': ok,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Pin',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}
function json(data, status, cors) {
  return new Response(JSON.stringify(data), { status, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors) });
}
async function lireCorps(req) {
  const t = await req.text();
  if (t.length > 4000) throw new HttpError(413, 'Requête trop volumineuse');
  try { return JSON.parse(t || '{}'); } catch (e) { throw new HttpError(400, 'JSON invalide'); }
}
function verifierPin(req, env) {
  const pin = req.headers.get('X-Pin') || '';
  if (!env.PIN || pin.length !== String(env.PIN).length || pin !== String(env.PIN)) throw new HttpError(401, "Code d'accès incorrect");
}
const pinValide = (req, env) => { const p = req.headers.get('X-Pin') || ''; return !!env.PIN && p === String(env.PIN); };
function verifierCle(cle, env) {
  if (env.CHECKIN_KEY && String(cle || '') !== String(env.CHECKIN_KEY)) throw new HttpError(403, "Clé invalide : ouvrez la page avec le lien complet (paramètre k).");
}
const site = (env) => env.SITE_CODE || 'LAMBRES1';
// Jour calendaire du site (AAAA-MM-JJ) pour la numérotation des tickets
const jourSite = (iso, env) => new Intl.DateTimeFormat('fr-CA', { timeZone: env.FUSEAU || 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
function listeQuais(env) {
  const v = String(env.QUAIS || '1-12').trim();
  const m = v.match(/^(\d+)\s*-\s*(\d+)$/);
  if (m) { const r = []; for (let q = +m[1]; q <= +m[2]; q++) r.push(q); return r; }
  return v.split(',').map(x => parseInt(x, 10)).filter(Number.isFinite);
}

/* ---------------- Accès Baserow ---------------- */
async function baserow(env, method, chemin, corps) { return baserowTable(env, env.TABLE_ID, method, chemin, corps, 'TABLE_ID'); }
async function baserowTable(env, table, method, chemin, corps, nomVar) {
  if (!env.BASEROW_TOKEN || !table) throw new HttpError(500, 'Worker non configuré (BASEROW_TOKEN / ' + (nomVar || 'TABLE_ID') + ')');
  const base = String(env.BASEROW_URL || 'https://table.pingflow.io').replace(/\/+$/, '');
  const r = await fetch(base + '/api/database/rows/table/' + table + '/' + chemin, {
    method,
    headers: { 'Authorization': 'Token ' + env.BASEROW_TOKEN, 'Content-Type': 'application/json' },
    body: corps ? JSON.stringify(corps) : undefined
  });
  if (r.status === 204) return null;
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    console.log('Baserow', method, chemin, r.status, JSON.stringify(data));
    if (r.status === 404) throw new HttpError(404, 'Visite introuvable');
    throw new HttpError(502, 'Baserow a refusé la requête (' + r.status + (data && data.error ? ', ' + data.error : '') + ')');
  }
  return data;
}
const qs = (o) => new URLSearchParams(o).toString();

function normaliser(r) {
  const d = (v) => v || null;
  return {
    id: r.id,
    chauffeur: r.chauffeur || '',
    entreprise: r.entreprise || '',
    typologie: r.typologie || 'Transporteur',
    statut: ORDRE[r.statut] !== undefined ? r.statut : STATUT.ATTENTE,
    quai: r.quai === null || r.quai === undefined || r.quai === '' ? null : Number(r.quai),
    langue: r.langue || '',
    canal: r.canal || '',
    consignes_ok: !!r.consignes_ok,
    horodatage_arrivee: d(r.horodatage_arrivee),
    horodatage_affectation: d(r.horodatage_affectation),
    horodatage_mise_a_quai: d(r.horodatage_mise_a_quai),
    horodatage_sortie: d(r.horodatage_sortie),
    code_site: r.code_site || '',
    plaque: r.plaque || '',
    commande: r.commande || '',
    motif_attente: r.motif_attente || '',
    dernier_appel: d(r.dernier_appel),
    avis: r.avis === null || r.avis === undefined || r.avis === '' ? null : Number(r.avis),
    ticket: r.ticket === null || r.ticket === undefined || r.ticket === '' ? null : Number(r.ticket),
    protocole_ok: !!r.protocole_ok,
    jeton: r.jeton || ''
  };
}
const publique = (r) => { const c = Object.assign({}, r); delete c.jeton; return c; };

/* Lignes en cours + 200 dernières, mises en cache 2,5 s (les écrans interrogent souvent) */
let cache = { t: 0, lignes: null };
const invalider = () => { cache = { t: 0, lignes: null }; };
async function lignesRecentes(env, forcer) {
  if (!forcer && cache.lignes && Date.now() - cache.t < 2500) return cache.lignes;
  const filtreSite = { 'filter__code_site__equal': site(env) };
  const [actives, recentes] = await Promise.all([
    baserow(env, 'GET', '?' + qs(Object.assign({ user_field_names: 'true', size: '200', 'filter__statut__not_equal': STATUT.FIN }, filtreSite))),
    baserow(env, 'GET', '?' + qs(Object.assign({ user_field_names: 'true', size: '200', order_by: '-horodatage_arrivee' }, filtreSite)))
  ]);
  const m = new Map();
  actives.results.concat(recentes.results).forEach(r => m.set(r.id, normaliser(r)));
  cache = { t: Date.now(), lignes: Array.from(m.values()) };
  return cache.lignes;
}

/* ---------------- Règle des horodatages (identique à assets/app.js) ---------------- */
function transition(row, patch, nowIso) {
  const out = {};
  const quaiFinal = ('quai' in patch) ? patch.quai : row.quai;
  if ('quai' in patch && patch.quai !== row.quai) {
    out.quai = patch.quai || null;
    out.horodatage_affectation = patch.quai ? nowIso : null;
  }
  if ('statut' in patch && patch.statut !== row.statut) {
    const de = ORDRE[row.statut], vers = ORDRE[patch.statut];
    const visiteur = estVisiteur(row);
    if (vers === 1 && !quaiFinal && !visiteur) throw new HttpError(400, "Attribuez d'abord un quai.");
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

/* Position dans la file et attente estimée (même calcul que assets/app.js).
   Cadence = écart moyen entre les attributions de quai des 3 dernières heures. */
function fileAttente(rows, nowMs) {
  const file = rows.filter(r => r.statut === STATUT.ATTENTE && !r.quai && TYPES_QUAI.includes(r.typologie) && r.horodatage_arrivee)
    .sort((a, b) => Date.parse(a.horodatage_arrivee) - Date.parse(b.horodatage_arrivee));
  const attributions = rows.map(r => r.horodatage_affectation).filter(Boolean).map(Date.parse)
    .filter(t => t <= nowMs && nowMs - t < 3 * 3600e3).sort((a, b) => a - b);
  let cadence = null;
  if (attributions.length >= 3) cadence = Math.min(45, Math.max(3, (attributions[attributions.length - 1] - attributions[0]) / 60000 / (attributions.length - 1)));
  const m = new Map();
  file.forEach((r, i) => m.set(r.id, { rang: i + 1, estime: cadence ? Math.max(5, Math.round((i + 1) * cadence / 5) * 5) : null }));
  return m;
}

/* ---------------- Routes ---------------- */
async function tableau(env) {
  const t = Date.now();
  const lignes = (await lignesRecentes(env)).filter(r => r.statut !== STATUT.FIN || (r.horodatage_sortie && t - Date.parse(r.horodatage_sortie) < 24 * 3600e3));
  return { now: new Date().toISOString(), rows: lignes.map(publique) };
}

async function enregistrer(b, env) {
  if (env.CHECKIN_KEY && b.cle !== env.CHECKIN_KEY) throw new HttpError(403, "Clé d'enregistrement invalide : scannez le QR code affiché à l'accueil.");
  if (b.website) throw new HttpError(400, 'Refusé');
  // Chauffeur habituel : nom, transporteur et plaque viennent de son profil (jamais envoyés en clair à la borne)
  if (b.profil_id) {
    const p = await profilParId(b.profil_id, env);
    b = Object.assign({}, b, { chauffeur: p.nom, entreprise: p.entreprise, plaque: b.plaque || p.plaque, typologie: TYPOLOGIES.includes(p.typologie) ? p.typologie : (b.typologie || 'Transporteur') });
  }
  const chauffeur = normaliserNom(b.chauffeur), entreprise = normaliserEntreprise(b.entreprise);
  if (chauffeur.length < 2) throw new HttpError(400, 'Nom du chauffeur manquant');
  if (entreprise.length < 2) throw new HttpError(400, 'Entreprise manquante');
  if (!TYPOLOGIES.includes(b.typologie)) throw new HttpError(400, 'Typologie inconnue');
  const langue = LANGUES.includes(b.langue) ? b.langue : 'fr';
  const canal = CANAUX.includes(b.canal) ? b.canal : 'qr';
  const plaque = normaliserPlaque(b.plaque), commande = normaliserCommande(b.commande);
  // Enregistrement fait hors connexion puis envoyé plus tard : on garde l'heure réelle d'arrivée (2 h maximum)
  let arrivee = new Date().toISOString();
  const tc = Date.parse(b.arrivee_client || '');
  if (Number.isFinite(tc) && Date.now() - tc > 30e3 && Date.now() - tc < 2 * 3600e3) arrivee = new Date(tc).toISOString();

  // Même chauffeur, même entreprise, déjà en attente depuis moins de 15 min : on renvoie la visite existante
  const doublon = (await lignesRecentes(env, true)).find(r => r.statut === STATUT.ATTENTE &&
    r.chauffeur.toLowerCase() === chauffeur.toLowerCase() && r.entreprise === entreprise &&
    r.horodatage_arrivee && Date.now() - Date.parse(r.horodatage_arrivee) < 15 * 60e3);
  if (doublon) return { id: doublon.id, jeton: doublon.jeton, horodatage_arrivee: doublon.horodatage_arrivee, ticket: doublon.ticket, existant: true,
    chauffeur: b.profil_id ? nomCourt(doublon.chauffeur) : doublon.chauffeur, entreprise: doublon.entreprise, plaque: b.profil_id ? '' : doublon.plaque };

  const jeton = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  const ligne = {
    chauffeur, entreprise, typologie: b.typologie, statut: STATUT.ATTENTE, langue, canal,
    consignes_ok: !!b.consignes_ok, horodatage_arrivee: arrivee, code_site: site(env), jeton
  };
  if (plaque) ligne.plaque = plaque;
  if (commande) ligne.commande = commande;
  if ('protocole_ok' in b) ligne.protocole_ok = !!b.protocole_ok;
  // Ticket du jour : 1 pour la première arrivée après minuit, puis +1 (les quais hors service ne comptent pas)
  const jour = jourSite(arrivee, env);
  const duJour = (await lignesRecentes(env)).filter(r => r.typologie !== TYPO_HS && r.horodatage_arrivee && jourSite(r.horodatage_arrivee, env) === jour);
  ligne.ticket = Math.max(duJour.length, ...duJour.map(r => r.ticket || 0)) + 1;
  let cree;
  try { cree = await baserow(env, 'POST', '?user_field_names=true', ligne); }
  catch (e) {
    // Champs ajoutés par les mises à jour (ticket, protocole_ok) pas encore créés dans Baserow : on enregistre quand même sans eux
    const { ticket, protocole_ok, ...sansOptions } = ligne; ligne.ticket = null;
    cree = await baserow(env, 'POST', '?user_field_names=true', sansOptions);
  }
  invalider();
  // Profil : la borne ne reçoit que le nom abrégé (personne ne peut lire le nom complet ou la plaque d'un autre chauffeur)
  return b.profil_id ? { id: cree.id, jeton, horodatage_arrivee: arrivee, ticket: ligne.ticket, chauffeur: nomCourt(chauffeur), entreprise }
    : { id: cree.id, jeton, horodatage_arrivee: arrivee, ticket: ligne.ticket, chauffeur, entreprise, plaque };
}

async function visite(url, env) {
  const id = parseInt(url.searchParams.get('id'), 10), t = url.searchParams.get('t') || '';
  if (!id || !t) throw new HttpError(400, 'Paramètres manquants');
  const lignes = await lignesRecentes(env);
  let r = lignes.find(x => x.id === id);
  if (!r) r = normaliser(await baserow(env, 'GET', id + '/?user_field_names=true'));
  if (!r.jeton || r.jeton !== t) throw new HttpError(404, 'Visite introuvable');
  const f = fileAttente(lignes, Date.now()).get(r.id) || {};
  return { statut: r.statut, quai: r.quai, horodatage_arrivee: r.horodatage_arrivee, dernier_appel: r.dernier_appel, avis: r.avis, ticket: r.ticket, rang: f.rang || null, estime: f.estime || null };
}

async function mettreAJour(b, env) {
  const id = parseInt(b.id, 10);
  if (!id) throw new HttpError(400, 'Identifiant manquant');
  const patch = {};
  if ('statut' in b) {
    if (ORDRE[b.statut] === undefined) throw new HttpError(400, 'Statut inconnu');
    patch.statut = b.statut;
  }
  if ('quai' in b) {
    const q = b.quai === null || b.quai === '' || b.quai === undefined ? null : parseInt(b.quai, 10);
    if (q !== null && !listeQuais(env).includes(q)) throw new HttpError(400, 'Quai inconnu');
    patch.quai = q;
  }
  const row = normaliser(await baserow(env, 'GET', id + '/?user_field_names=true'));
  if (estVisiteur(row) && patch.quai) throw new HttpError(400, 'Un visiteur ne reçoit pas de quai.');
  if (row.typologie === TYPO_HS && ('quai' in patch || patch.statut === STATUT.ATTENTE || b.rappel))
    throw new HttpError(400, 'Un quai hors service peut seulement être remis en service.');
  // Le quai visé doit être libre : nouvelle attribution, ou visite terminée que l'on rouvre
  const quaiVise = ('quai' in patch) ? patch.quai : row.quai;
  const reouverture = row.statut === STATUT.FIN && patch.statut && patch.statut !== STATUT.FIN;
  if (quaiVise && (('quai' in patch && patch.quai !== row.quai) || reouverture)) {
    const pris = (await lignesRecentes(env, true)).find(r => r.id !== id && r.statut !== STATUT.FIN && r.quai === quaiVise);
    if (pris) throw new HttpError(409, 'Le quai ' + quaiVise + ' est déjà pris par ' + pris.chauffeur + '.');
  }
  const now = new Date().toISOString();
  const changements = transition(row, patch, now);
  // Motif d'attente (choisi par l'exploitation quand l'attente a dépassé le seuil)
  if ('motif' in b) changements.motif_attente = String(b.motif || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  // « Rappeler » : relance l'annonce vocale et la vibration du téléphone d'un chauffeur appelé
  if (b.rappel) {
    const st = changements.statut || row.statut, q = ('quai' in changements) ? changements.quai : row.quai;
    if (st !== STATUT.ATTENTE || !q) throw new HttpError(400, "Seul un chauffeur appelé à quai peut être rappelé.");
    changements.dernier_appel = now;
  }
  if (!Object.keys(changements).length) return { row: publique(row) };
  const maj = normaliser(await baserow(env, 'PATCH', id + '/?user_field_names=true', changements));
  invalider();
  return { row: publique(maj) };
}

async function bloquer(b, env) {
  const q = parseInt(b.quai, 10);
  if (!listeQuais(env).includes(q)) throw new HttpError(400, 'Quai inconnu');
  const motif = String(b.motif || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Autre';
  const pris = (await lignesRecentes(env, true)).find(r => r.statut !== STATUT.FIN && r.quai === q);
  if (pris) throw new HttpError(409, pris.typologie === TYPO_HS ? 'Le quai ' + q + ' est déjà hors service.' : 'Le quai ' + q + ' est occupé par ' + pris.chauffeur + " : libérez-le d'abord.");
  const now = new Date().toISOString();
  const cree = await baserow(env, 'POST', '?user_field_names=true', {
    chauffeur: TYPO_HS, entreprise: '', typologie: TYPO_HS, statut: STATUT.QUAI, quai: q, canal: 'pilotage', consignes_ok: false,
    horodatage_arrivee: now, horodatage_mise_a_quai: now, motif_attente: motif, code_site: site(env)
  });
  invalider();
  return { row: publique(normaliser(cree)) };
}

async function partir(b, env) {
  const id = parseInt(b.id, 10), t = String(b.t || '');
  if (!id || !t) throw new HttpError(400, 'Paramètres manquants');
  const r = normaliser(await baserow(env, 'GET', id + '/?user_field_names=true'));
  if (!r.jeton || r.jeton !== t) throw new HttpError(404, 'Visite introuvable');
  if (!estVisiteur(r)) throw new HttpError(400, "Réservé aux visiteurs : la sortie d'un camion est enregistrée par l'exploitation.");
  if (r.statut === STATUT.FIN) return { ok: true, statut: r.statut };
  const maj = normaliser(await baserow(env, 'PATCH', id + '/?user_field_names=true', transition(r, { statut: STATUT.FIN }, new Date().toISOString())));
  invalider();
  return { ok: true, statut: maj.statut };
}

async function avis(b, env) {
  const id = parseInt(b.id, 10), t = String(b.t || ''), note = parseInt(b.note, 10);
  if (!id || !t) throw new HttpError(400, 'Paramètres manquants');
  if (![1, 2, 3].includes(note)) throw new HttpError(400, 'Note invalide');
  const r = normaliser(await baserow(env, 'GET', id + '/?user_field_names=true'));
  if (!r.jeton || r.jeton !== t) throw new HttpError(404, 'Visite introuvable');
  if (r.statut !== STATUT.FIN) throw new HttpError(400, "La visite n'est pas terminée.");
  await baserow(env, 'PATCH', id + '/?user_field_names=true', { avis: note });
  invalider();
  return { ok: true, avis: note };
}

async function supprimer(b, env) {
  const id = parseInt(b.id, 10);
  if (!id) throw new HttpError(400, 'Identifiant manquant');
  await baserow(env, 'DELETE', id + '/');
  invalider();
  return { ok: true };
}

async function historique(url, env) {
  const page = Math.max(1, Math.min(500, parseInt(url.searchParams.get('page'), 10) || 1));
  const data = await baserow(env, 'GET', '?' + qs({
    user_field_names: 'true', size: '200', page: String(page), order_by: '-horodatage_arrivee', 'filter__code_site__equal': site(env)
  }));
  return { rows: data.results.map(normaliser).map(publique), suivant: !!data.next };
}


/* =====================================================================
   v2.6 — Chauffeurs habituels (table « Chauffeurs habituels »)
   Champs : nom, entreprise, plaque, langue, typologie (facultatif), actif (booléen, facultatif)
   ===================================================================== */
const nomCourt = (nom) => { const m = String(nom || '').trim().split(/\s+/); return m.length < 2 ? m[0] || '' : m[0] + ' ' + m[m.length - 1].charAt(0).toUpperCase() + '.'; };
const profilsTable = (env, method, chemin, corps) => baserowTable(env, env.PROFILS_TABLE_ID, method, chemin, corps, 'PROFILS_TABLE_ID');
// « actif » peut être un booléen ou un texte : false, faux, non, no, 0 = profil masqué ; vide = actif
const inactif = (v) => v === false || /^(false|faux|non|no|0)$/i.test(String(v == null ? '' : v).trim());
const profilActif = (r, env) => !inactif(r.actif) && (!r.code_site || r.code_site === site(env));

async function profils(url, env) {
  verifierCle(url.searchParams.get('k'), env);
  if (!env.PROFILS_TABLE_ID) return { actif: false, profils: [] };
  const q = String(url.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (q.length < 3) return { actif: true, profils: [] };
  const data = await profilsTable(env, 'GET', '?' + qs({ user_field_names: 'true', size: '20', 'filter__nom__contains': q }));
  const liste = (data.results || []).filter(r => profilActif(r, env)).slice(0, 8)
    .map(r => ({ id: r.id, nom: nomCourt(normaliserNom(r.nom)), entreprise: normaliserEntreprise(r.entreprise), typologie: r.typologie || 'Transporteur', langue: LANGUES.includes(r.langue) ? r.langue : '' }));
  return { actif: true, profils: liste };
}
async function profilParId(id, env) {
  id = parseInt(id, 10);
  if (!id || !env.PROFILS_TABLE_ID) throw new HttpError(404, 'Profil introuvable');
  let r;
  try { r = await profilsTable(env, 'GET', id + '/?user_field_names=true'); }
  catch (e) { throw new HttpError(404, 'Profil introuvable'); }
  if (!r || !profilActif(r, env)) throw new HttpError(404, 'Profil introuvable');
  const typo = typeof r.typologie === 'object' && r.typologie ? r.typologie.value : r.typologie; // champ texte ou liste déroulante
  return { nom: r.nom, entreprise: r.entreprise, plaque: r.plaque || '', typologie: typo || 'Transporteur' };
}

/* =====================================================================
   v2.6 — Accueil visiteurs (table « Visiteurs »)
   Champs : type (Individuel / Groupe), nom, prenom, societe, personne_visitee, motif, statut (PREVU / PRESENT / PARTI),
            date_prevue (date), heure_prevue, nb_prevu, nb_present, liste_noms, horodatage_arrivee, horodatage_sortie,
            consignes_ok (booléen), canal, code_site
   ===================================================================== */
const VST = { PREVU: 'PREVU', PRESENT: 'PRESENT', PARTI: 'PARTI' };
const visiteursTable = (env, method, chemin, corps) => baserowTable(env, env.VISITEURS_TABLE_ID, method, chemin, corps, 'VISITEURS_TABLE_ID');
const texte = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0009\u000b-\u001f]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, n || 60);
const valeur = (v) => (v && typeof v === 'object' && 'value' in v) ? v.value : v; // champ liste déroulante ou texte
function normaliserVisiteur(r) {
  const n = (v) => v === null || v === undefined || v === '' ? null : Number(v);
  const statut = String(valeur(r.statut) || '').toUpperCase();
  return {
    id: r.id, type: valeur(r.type) === 'Groupe' ? 'Groupe' : 'Individuel',
    nom: r.nom || '', prenom: r.prenom || '', societe: r.societe || '', personne_visitee: r.personne_visitee || '', motif: valeur(r.motif) || '',
    statut: VST[statut] ? statut : VST.PRESENT, date_prevue: r.date_prevue ? String(r.date_prevue).slice(0, 10) : '', heure_prevue: r.heure_prevue || '',
    nb_prevu: n(r.nb_prevu), nb_present: n(r.nb_present), liste_noms: r.liste_noms || '',
    horodatage_arrivee: r.horodatage_arrivee || null, horodatage_sortie: r.horodatage_sortie || null,
    consignes_ok: !!r.consignes_ok, canal: r.canal || '', code_site: r.code_site || ''
  };
}
/* Niveaux d'accès à l'accueil visiteurs :
   'pin'      tour de contrôle (X-Pin) : tout
   'tablette' clé VISITEURS_KEY : noms complets (le visiteur retrouve son nom), sans liste nominative des groupes
   'cle'      clé du QR code chauffeurs, seulement si VISITEURS_KEY n'est pas définie : noms de famille abrégés */
function accesVisiteurs(req, cle, env) {
  if (pinValide(req, env)) return 'pin';
  if (env.VISITEURS_KEY) {
    if (String(cle || '') !== String(env.VISITEURS_KEY)) throw new HttpError(403, "Clé de la tablette visiteurs invalide : ouvrez la page avec son lien complet (paramètre k).");
    return 'tablette';
  }
  verifierCle(cle, env);
  return 'cle';
}
function pourAcces(v, acces) {
  if (acces === 'pin') return v;
  const c = Object.assign({}, v);
  if (acces === 'cle' && c.type === 'Individuel') c.nom = c.nom ? c.nom.charAt(0).toUpperCase() + '.' : '';
  delete c.liste_noms; delete c.code_site;
  return c;
}
let cacheV = { t: 0, lignes: null };
const invaliderV = () => { cacheV = { t: 0, lignes: null }; };
async function lignesVisiteurs(env, forcer) {
  if (!env.VISITEURS_TABLE_ID) throw new HttpError(501, "Accueil visiteurs non configuré : ajoutez VISITEURS_TABLE_ID dans le Worker.");
  if (!forcer && cacheV.lignes && Date.now() - cacheV.t < 2500) return cacheV.lignes;
  const f = { user_field_names: 'true', 'filter__code_site__equal': site(env) };
  // Baserow ne trie pas sur l'identifiant de ligne : les derniers partis sont lus triés par heure de sortie
  const [presents, prevus, recents] = await Promise.all([
    visiteursTable(env, 'GET', '?' + qs(Object.assign({ size: '200', 'filter__statut__equal': VST.PRESENT }, f))),
    visiteursTable(env, 'GET', '?' + qs(Object.assign({ size: '200', 'filter__statut__equal': VST.PREVU }, f))),
    visiteursTable(env, 'GET', '?' + qs(Object.assign({ size: '150', 'filter__statut__equal': VST.PARTI, order_by: '-horodatage_sortie' }, f)))
  ]);
  const m = new Map();
  presents.results.concat(prevus.results, recents.results).forEach(r => m.set(r.id, normaliserVisiteur(r)));
  cacheV = { t: Date.now(), lignes: Array.from(m.values()) };
  return cacheV.lignes;
}
async function visiteurs(req, url, env) {
  const acces = accesVisiteurs(req, url.searchParams.get('k'), env), complet = acces === 'pin';
  const now = new Date().toISOString(), aujourdhui = jourSite(now, env);
  const lignes = (await lignesVisiteurs(env)).filter(v =>
    v.statut === VST.PRESENT ||
    (v.statut === VST.PREVU && (complet || v.date_prevue === aujourdhui)) ||
    (v.statut === VST.PARTI && v.horodatage_sortie && (complet ? Date.now() - Date.parse(v.horodatage_sortie) < 24 * 3600e3 : jourSite(v.horodatage_sortie, env) === aujourdhui)));
  return { now, aujourdhui, visiteurs: lignes.map(v => pourAcces(v, acces)) };
}
async function visiteurArrivee(req, b, env) {
  const acces = accesVisiteurs(req, b.cle, env);
  if (b.website) throw new HttpError(400, 'Refusé');
  const prenom = normaliserNom(b.prenom).slice(0, 40), nom = normaliserNom(b.nom).slice(0, 40);
  const societe = texte(b.societe), personne = normaliserNom(b.personne_visitee), motif = texte(b.motif);
  if (prenom.length < 1 || nom.length < 1) throw new HttpError(400, 'Prénom et nom obligatoires');
  if (societe.length < 2) throw new HttpError(400, 'Société manquante');
  if (personne.length < 2) throw new HttpError(400, 'Personne visitée manquante');
  if (motif.length < 2) throw new HttpError(400, 'Motif manquant');
  if (!b.consignes_ok) throw new HttpError(400, 'Les consignes de sécurité doivent être acceptées');
  const doublon = (await lignesVisiteurs(env, true)).find(v => v.statut === VST.PRESENT && v.type === 'Individuel' &&
    v.prenom.toLowerCase() === prenom.toLowerCase() && v.nom.toLowerCase() === nom.toLowerCase() &&
    v.horodatage_arrivee && Date.now() - Date.parse(v.horodatage_arrivee) < 15 * 60e3);
  if (doublon) return { visiteur: pourAcces(doublon, acces), existant: true };
  const cree = await visiteursTable(env, 'POST', '?user_field_names=true', {
    type: 'Individuel', prenom, nom, societe, personne_visitee: personne, motif, statut: VST.PRESENT, nb_present: 1,
    horodatage_arrivee: new Date().toISOString(), consignes_ok: true, canal: 'tablette', code_site: site(env)
  });
  invaliderV();
  return { visiteur: pourAcces(normaliserVisiteur(cree), acces) };
}
async function visiteurParId(id, env) {
  id = parseInt(id, 10);
  if (!id) throw new HttpError(400, 'Identifiant manquant');
  let r;
  try { r = normaliserVisiteur(await visiteursTable(env, 'GET', id + '/?user_field_names=true')); }
  catch (e) { if (e.status === 404) throw new HttpError(404, 'Visite introuvable'); throw e; }
  if (r.code_site && r.code_site !== site(env)) throw new HttpError(404, 'Visite introuvable');
  return r;
}
async function groupeArrivee(req, b, env) {
  const acces = accesVisiteurs(req, b.cle, env), complet = acces === 'pin';
  const v = await visiteurParId(b.id, env);
  if (v.type !== 'Groupe') throw new HttpError(400, "Ce n'est pas une visite de groupe.");
  if (v.statut === VST.PRESENT) return { visiteur: pourAcces(v, acces), existant: true };
  if (v.statut !== VST.PREVU) throw new HttpError(400, 'Cette visite est déjà terminée.');
  const nb = parseInt(b.nb_present, 10);
  if (!(nb >= 1 && nb <= 500)) throw new HttpError(400, 'Nombre de personnes invalide');
  if (!b.consignes_ok) throw new HttpError(400, 'Les consignes de sécurité doivent être acceptées');
  const maj = normaliserVisiteur(await visiteursTable(env, 'PATCH', v.id + '/?user_field_names=true', { statut: VST.PRESENT, nb_present: nb, horodatage_arrivee: new Date().toISOString(), consignes_ok: true, canal: complet ? 'tour' : 'tablette' }));
  invaliderV();
  return { visiteur: pourAcces(maj, acces) };
}
async function visiteurSortie(req, b, env) {
  const acces = accesVisiteurs(req, b.cle, env);
  const v = await visiteurParId(b.id, env);
  if (v.statut === VST.PARTI) return { visiteur: pourAcces(v, acces), existant: true };
  if (v.statut !== VST.PRESENT) throw new HttpError(400, "Ce visiteur n'est pas encore arrivé.");
  const maj = normaliserVisiteur(await visiteursTable(env, 'PATCH', v.id + '/?user_field_names=true', { statut: VST.PARTI, horodatage_sortie: new Date().toISOString() }));
  invaliderV();
  return { visiteur: pourAcces(maj, acces) };
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/, HEURE_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
async function visitePrevue(b, env) {
  const groupe = texte(b.nom), date = String(b.date_prevue || ''), heure = String(b.heure_prevue || '');
  if (groupe.length < 2) throw new HttpError(400, 'Nom de la visite manquant');
  if (!DATE_RE.test(date) || !Number.isFinite(Date.parse(date))) throw new HttpError(400, 'Date invalide');
  if (heure && !HEURE_RE.test(heure)) throw new HttpError(400, 'Heure invalide (format HH:MM)');
  const nb = parseInt(b.nb_prevu, 10);
  if (!(nb >= 1 && nb <= 500)) throw new HttpError(400, 'Nombre de personnes prévu invalide (1 à 500)');
  const ligne = {
    type: 'Groupe', nom: groupe, societe: texte(b.societe), personne_visitee: normaliserNom(b.personne_visitee), motif: texte(b.motif),
    date_prevue: date, heure_prevue: heure, nb_prevu: nb,
    liste_noms: String(b.liste_noms || '').split(/\r?\n/).map(x => texte(x, 80)).filter(Boolean).slice(0, 300).join('\n')
  };
  let r;
  if (b.id) {
    const v = await visiteurParId(b.id, env);
    if (v.type !== 'Groupe') throw new HttpError(400, "Ce n'est pas une visite de groupe.");
    r = await visiteursTable(env, 'PATCH', v.id + '/?user_field_names=true', ligne);
  } else {
    r = await visiteursTable(env, 'POST', '?user_field_names=true', Object.assign(ligne, { statut: VST.PREVU, canal: 'tour', code_site: site(env) }));
  }
  invaliderV();
  return { visiteur: normaliserVisiteur(r) };
}
async function visiteurCorrection(b, env) {
  const v = await visiteurParId(b.id, env);
  const patch = {};
  if (b.statut === VST.PRESENT && v.statut === VST.PARTI) { patch.statut = VST.PRESENT; patch.horodatage_sortie = null; }
  else if (b.statut === VST.PREVU && v.statut === VST.PRESENT && v.type === 'Groupe') { patch.statut = VST.PREVU; patch.horodatage_arrivee = null; patch.nb_present = null; }
  else throw new HttpError(400, 'Correction impossible');
  const r = await visiteursTable(env, 'PATCH', v.id + '/?user_field_names=true', patch);
  invaliderV();
  return { visiteur: normaliserVisiteur(r) };
}
async function visiteurSupprimer(b, env) {
  const v = await visiteurParId(b.id, env);
  await visiteursTable(env, 'DELETE', v.id + '/');
  invaliderV();
  return { ok: true };
}
