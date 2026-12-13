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
async function baserow(env, method, chemin, corps) {
  if (!env.BASEROW_TOKEN || !env.TABLE_ID) throw new HttpError(500, 'Worker non configuré (BASEROW_TOKEN / TABLE_ID)');
  const base = String(env.BASEROW_URL || 'https://table.pingflow.io').replace(/\/+$/, '');
  const r = await fetch(base + '/api/database/rows/table/' + env.TABLE_ID + '/' + chemin, {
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
  if (doublon) return { id: doublon.id, jeton: doublon.jeton, horodatage_arrivee: doublon.horodatage_arrivee, ticket: doublon.ticket, existant: true };

  const jeton = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  const ligne = {
    chauffeur, entreprise, typologie: b.typologie, statut: STATUT.ATTENTE, langue, canal,
    consignes_ok: !!b.consignes_ok, horodatage_arrivee: arrivee, code_site: site(env), jeton
  };
  if (plaque) ligne.plaque = plaque;
  if (commande) ligne.commande = commande;
  // Ticket du jour : 1 pour la première arrivée après minuit, puis +1 (les quais hors service ne comptent pas)
  const jour = jourSite(arrivee, env);
  const duJour = (await lignesRecentes(env)).filter(r => r.typologie !== TYPO_HS && r.horodatage_arrivee && jourSite(r.horodatage_arrivee, env) === jour);
  ligne.ticket = Math.max(duJour.length, ...duJour.map(r => r.ticket || 0)) + 1;
  let cree;
  try { cree = await baserow(env, 'POST', '?user_field_names=true', ligne); }
  catch (e) {
    // Champ « ticket » pas encore créé dans Baserow : on enregistre quand même, sans numéro
    const { ticket, ...sansTicket } = ligne; ligne.ticket = null;
    cree = await baserow(env, 'POST', '?user_field_names=true', sansTicket);
  }
  invalider();
  return { id: cree.id, jeton, horodatage_arrivee: arrivee, ticket: ligne.ticket };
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
