# Accueil Chauffeurs Numérique — Simastock Lambres 1

Remplace le prototype Google Forms + Sheets par un module branché sur Baserow (table.pingflow.io),
conforme au cahier des charges « Module Accueil Chauffeurs Numérique » (v1.0, février 2026).

| Page | Pour qui | Rôle |
|---|---|---|
| `index.html` | Chauffeurs (QR code ou tablette) | Enregistrement en 12 langues (immatriculation et n° de commande facultatifs), validation des consignes de mise à quai et du protocole de sécurité transport, chauffeurs habituels, position dans la file et attente estimée, suivi du quai en direct sur le téléphone |
| `visiteurs.html` | Visiteurs (tablette de l'accueil du site) | Enregistrement des visiteurs, liste des présents avec heures d'entrée et de sortie, bouton « Sortie », arrivée des visites de groupe prévues |
| `ecran.html` | Salle d'attente (TV) | Titre et colonnes en anglais ; pour chaque chauffeur, drapeau et statut dans sa langue ; N° de quai ; consignes qui tournent dans les 12 langues ; annonces vocales dans la langue du chauffeur ; QR code d'enregistrement |
| `pilotage.html` | Caristes, chefs d'équipe | File d'attente avec chronos et alerte à 30 min, plan des 12 quais (Roue 1–6, HCB 7–12), quai conseillé, rappel vocal, alerte au-delà d'1 h à quai, motif d'attente, « clés reçues », fin d'opération, annulation |
| `kpi.html` | Responsables | Taux de fluidité, attente parking, occupation quai, flux par jour, par heure et par équipe 3x8, quais les plus utilisés, causes des attentes (Pareto), performance par transporteur, export Excel / CSV |
| `affiche.html` | Impression | Affiche A4 avec le nouveau QR code et les consignes |
| `presentation.html` | Démonstration | Page d'accueil qui présente le circuit et ouvre chaque écran |
| `worker/worker.js` | Cloudflare | Proxy sécurisé vers Baserow (même principe que `checklist-engins-proxy`) |

Tous les réglages du site (quais, seuil d'attente, équipes, transporteurs, langues, fréquences de rafraîchissement) sont dans **`config.js`**.

---

## Le circuit d'une visite

| Étape | Qui | Statut | Horodatage posé par le Worker |
|---|---|---|---|
| Le chauffeur valide le formulaire | Chauffeur | `EN ATTENTE` | `horodatage_arrivee` |
| Un quai est attribué (le numéro s'affiche sur la TV et le téléphone) | Exploitation | `EN ATTENTE` + quai | `horodatage_affectation` |
| Le chauffeur dépose ses clés | Exploitation | `A QUAI` | `horodatage_mise_a_quai` (figé au premier passage) |
| Chargement / déchargement terminé, clés rendues | Exploitation | `OPERATION TERMINEE` | `horodatage_sortie` (figé), quai libéré |

Les horodatages sont posés **par le serveur**, jamais par le navigateur : ils ne peuvent pas être modifiés depuis un poste.
Une correction (« Remettre en attente », « Rouvrir ») efface les horodatages des étapes suivantes pour garder des KPI justes.

KPI (cahier des charges §5) : attente parking = mise à quai − arrivée ; occupation quai = sortie − mise à quai ;
taux de fluidité = part des mises à quai en moins de 30 min ; équipes Matin 5 h–13 h, Après-midi 13 h–21 h, Nuit 21 h–5 h.

---

## Mise en route

### 1. Table Baserow

Dans la base Pingflow, créez une table **Accueil chauffeurs** avec exactement ces noms de champs
(le Worker les utilise tels quels) :

| Champ | Type Baserow |
|---|---|
| `chauffeur` | Texte sur une ligne — renommer le champ principal |
| `entreprise` | Texte sur une ligne |
| `typologie` | Texte sur une ligne |
| `statut` | Texte sur une ligne |
| `quai` | Nombre, 0 décimale |
| `langue` | Texte sur une ligne |
| `canal` | Texte sur une ligne (`qr` ou `borne`) |
| `consignes_ok` | Booléen |
| `horodatage_arrivee` | Date, **avec l'heure** (format 24 h), fuseau Europe/Paris |
| `horodatage_affectation` | Date avec l'heure |
| `horodatage_mise_a_quai` | Date avec l'heure |
| `horodatage_sortie` | Date avec l'heure |
| `code_site` | Texte sur une ligne (`LAMBRES1`) |
| `jeton` | Texte sur une ligne (sert au suivi sur le téléphone du chauffeur, à masquer dans les vues partagées) |
| `plaque` | Texte sur une ligne (immatriculation, facultative) |
| `commande` | Texte sur une ligne (n° de commande ou de rendez-vous, facultatif) |
| `motif_attente` | Texte sur une ligne (cause d'une attente de plus de 30 min) |
| `dernier_appel` | Date avec l'heure (dernier « Rappeler » de la tour de contrôle) |
| `avis` | Nombre, 0 décimale (avis du chauffeur : 3 = bien, 2 = moyen, 1 = pas bien) |
| `ticket` | Nombre, 0 décimale (ticket du jour, attribué à l'enregistrement : 1, 2, 3… remis à 1 à minuit) |
| `protocole_ok` | Booléen (le chauffeur s'est engagé à respecter le protocole de sécurité transport — v2.6) |

Les statuts et typologies sont en texte simple (pas en « sélection unique ») pour que l'API puisse écrire
les valeurs directement. Notez l'**ID de la table** (visible dans l'URL Baserow ou dans la doc API de la base).

### 2. Worker Cloudflare

1. Cloudflare → Workers & Pages → Créer → Worker, nom : `accueil-chauffeurs` → Déployer.
2. Modifier le code → coller tout `worker/worker.js` → Déployer.
3. Paramètres → Variables et secrets :

| Nom | Type | Valeur |
|---|---|---|
| `BASEROW_URL` | Texte | `https://table.pingflow.io` |
| `TABLE_ID` | Texte | ID de la table créée à l'étape 1 |
| `SITE_CODE` | Texte | `LAMBRES1` |
| `ALLOWED_ORIGINS` | Texte | `https://younesmazz.github.io` |
| `QUAIS` | Texte | `1-12` |
| `BASEROW_TOKEN` | **Secret** | le même token Baserow que pour les check-lists engins |
| `PIN` | **Secret** | code de la tour de contrôle et des indicateurs |
| `CHECKIN_KEY` | **Secret** | une clé au choix, lettres et chiffres uniquement (voir plus bas) |
| `VISITEURS_TABLE_ID` | Texte | ID de la table **Visiteurs** (v2.6, voir plus bas) |
| `VISITEURS_KEY` | **Secret** | clé de la tablette visiteurs, différente de `CHECKIN_KEY` (v2.6) |
| `PROFILS_TABLE_ID` | Texte | ID de la table **Chauffeurs habituels** (v2.6, facultatif) |

4. Test : `https://accueil-chauffeurs.<votre-compte>.workers.dev/board` doit répondre `{"now":"…","rows":[]}`.

En ligne de commande, `worker/wrangler.toml` permet aussi `npx wrangler deploy`.

### 3. GitHub Pages

1. Créez le dépôt `accueil-chauffeurs` sur le compte YounesMazz et déposez-y tous les fichiers (en gardant les dossiers `assets/` et `worker/`).
2. Dans `config.js`, renseignez `API_URL` avec l'adresse du Worker (sans `/` final).
3. Settings → Pages → Deploy from a branch → `main` / `(root)`.

Tant que `API_URL` est vide, l'outil tourne en **mode démo** : données fictives stockées dans le navigateur,
avec les boutons « Simuler une arrivée » et « Réinitialiser ». Pratique pour présenter l'outil avant le branchement.

### 4. Les adresses à installer

Avec `CLE` = la valeur de `CHECKIN_KEY` :

| Support | Adresse |
|---|---|
| Affiche à imprimer | `https://younesmazz.github.io/accueil-chauffeurs/affiche.html?k=CLE` |
| QR code (smartphone) | `https://younesmazz.github.io/accueil-chauffeurs/index.html?k=CLE` (généré par l'affiche et par la TV) |
| Tablettes kiosque | `https://younesmazz.github.io/accueil-chauffeurs/index.html?kiosque=1&k=CLE` |
| Écrans salle d'attente | `https://younesmazz.github.io/accueil-chauffeurs/ecran.html?k=CLE` |
| Tour de contrôle | `https://younesmazz.github.io/accueil-chauffeurs/pilotage.html` |
| Indicateurs | `https://younesmazz.github.io/accueil-chauffeurs/kpi.html` |
| Registre des présents | `https://younesmazz.github.io/accueil-chauffeurs/presents.html` (à mettre en favori sur le téléphone du chef d'équipe et du SST ; les visiteurs s'y affichent sur un poste où le code de la tour a été saisi) |
| Tablette accueil visiteurs | `https://younesmazz.github.io/accueil-chauffeurs/visiteurs.html?k=CLE_VISITEURS` (avec `CLE_VISITEURS` = la valeur de `VISITEURS_KEY`) |

#### Adresses publiques sur Pingflow (version 2.6.2)

Pour ne pas afficher l'adresse GitHub, chaque écran a une page Pingflow qui l'affiche dans un cadre :

| Écran | Page Pingflow | Adresse affichée dans le cadre |
|---|---|---|
| QR code (téléphones) | `…pingflow.io/QRcode` | `index.html?k=CLE` |
| Borne chauffeurs (tablette) | `…pingflow.io/borne_chauffeur` | `index.html?kiosque=1&k=CLE` |
| Salle d'attente | `…pingflow.io/salle_attente` | `ecran.html?k=CLE` |
| Borne visiteurs | `…pingflow.io/borne_visiteur` | `visiteurs.html` |
| Tour de contrôle | `…pingflow.io/tour_de_controle` | `pilotage.html` |
| Indicateurs | `…pingflow.io/KPI` | `kpi.html` |
| Registre des présents | `…pingflow.io/registre` | `presents.html` |

(`…` = `https://table-builder-bils-acceuil-chauffeur`.) Dans `config.js`, `PAGE_BORNE` est la cible du QR code
et `LIENS` donne les pages Pingflow. Quand l'outil est ouvert depuis Pingflow, les boutons qui ouvrent un autre écran
dans un nouvel onglet (Écran accueil, Borne, Présents, Visiteurs) ouvrent la page Pingflow ; les liens qui restent dans
le même onglet (Indicateurs, Tour de contrôle) chargent la page dans le cadre. Ouvert en direct ou en démo, rien ne change.

**Réglage retenu : mode « Embarquer »** (validé le 16/12/2026). En mode « URL », le cadre Pingflow est isolé
(`allow-scripts allow-forms allow-popups allow-same-origin`) : impression, téléchargements et boîtes de confirmation
bloqués, hauteur fixe. En mode « Embarquer », le contenu publié n'est pas isolé : on y met le code ci-dessous, avec
l'adresse de la page à la place de `ADRESSE`. Le cadre prend toute la hauteur de la fenêtre (TV, PC, téléphone),
l'impression du registre et les exports des indicateurs fonctionnent, et la TV a le droit de jouer du son.
Hauteur (px) : 900, le script la recalcule. Dans l'éditeur le cadre reste vide : vérifier avec Aperçu.

```html
<style>html,body{margin:0;height:100%;overflow:hidden}</style>
<iframe src="ADRESSE" style="display:block;width:100%;height:100%;border:0"
  allow="autoplay; fullscreen; screen-wake-lock"></iframe>
<script>
(function () {
  try {
    var cadre = window.frameElement, page = window.parent;
    if (!cadre || page === window) return;
    function ajuster() {
      var haut = cadre.getBoundingClientRect().top + page.scrollY;
      cadre.style.height = Math.max(300, page.innerHeight - haut) + 'px';
      page.document.documentElement.style.overflow = 'hidden';
    }
    ajuster(); page.addEventListener('resize', ajuster);
    setTimeout(ajuster, 500); setTimeout(ajuster, 2000);
  } catch (e) {}
})();
</script>
```

- **Borne visiteurs** : la clé visiteurs est dans l'adresse de la page Pingflow : ne pas diffuser ce lien.
  Correctif 2.6.3 : la tablette visiteurs range sa clé à part (`acn_kv`). Avant, sans `?k=`, elle reprenait la clé du QR code
  chauffeurs restée dans le navigateur, et le Worker répondait « Clé de la tablette visiteurs invalide » (code 403).
  Sans clé ni code de la tour, la liste affiche un message clair pour le personnel.

- **Tablettes** : mode kiosque via le MDM (ou épinglage d'écran Android / Accès guidé iPad). En mode `kiosque=1`,
  la borne revient seule aux drapeaux 12 s après chaque enregistrement et après 90 s sans contact.
- **TV** : navigateur en plein écran (`chrome --kiosk <adresse>`) ou clé HDMI. L'écran se met à jour toutes les 10 s.
- **Écran Pingflow** : la tour de contrôle peut être intégrée dans Baserow App Builder avec un élément iframe,
  comme le suivi des check-lists engins.

---

## Fonctions de la version 2

- **Position dans la file et attente estimée.** Sur la TV et sur le téléphone : « Position 3 dans la file, attente estimée : environ 25 min ».
  Seuls les camions (transporteurs et autres fournisseurs) comptent. L'estimation multiplie la position par l'écart moyen entre
  les attributions de quai des 3 dernières heures ; elle n'apparaît qu'à partir de 3 attributions.
- **Immatriculation et n° de commande.** Deux champs facultatifs sur la borne pour les camions. L'immatriculation s'affiche
  en mini-plaque dans la tour de contrôle et sur le plan des quais.
- **Rappeler.** Bouton haut-parleur sur un chauffeur appelé : la TV refait l'annonce vocale et son téléphone vibre à nouveau.
- **Quai conseillé.** Un clic attribue le quai libre le moins utilisé de la journée (`SUGGESTION_QUAI` dans `config.js`,
  ou `premier_libre`). « Autre quai » ouvre le choix manuel.
- **Alerte d'occupation longue.** Au-delà de `SEUIL_OCCUPATION_MIN` (60 min), la remorque passe en orange sur le plan,
  et l'en-tête indique « dont N > 1 h ».
- **Motif d'attente.** Si un chauffeur a attendu plus de 30 min, « Clés reçues » demande la cause (liste `MOTIFS_ATTENTE`
  dans `config.js`). Le motif peut être corrigé depuis « Terminés aujourd'hui ». La page Indicateurs en tire le Pareto des causes.
- **Performance par transporteur.** Passages, attente et occupation moyennes, fluidité et nombre d'attentes longues.
- **Mise à jour sans accroc.** Les pages chargent leurs fichiers avec un numéro de version (`?v=…`), et un écran qui détecte
  un mélange d'anciens et de nouveaux fichiers se recharge tout seul.

### Passer de la version 1 à la version 2

1. **Baserow** : ajoutez les 4 champs `plaque`, `commande`, `motif_attente` (texte sur une ligne) et `dernier_appel` (date avec l'heure).
2. **Cloudflare** : remplacez le code du Worker par le nouveau `worker/worker.js`, puis Déployer. Les variables ne changent pas.
3. **GitHub** : redéposez tous les fichiers du dossier (ils remplacent les anciens), en gardant `config.js` qui contient déjà l'adresse du Worker.
4. Rechargez les écrans, tablettes et postes avec Ctrl+F5.

---

## Nouveautés visuelles de la version 2.2

**Écran de la salle d'attente**
- **Appel en plein écran.** Quand un quai est attribué (ou rappelé), la TV passe 10 s en plein écran : drapeau, nom du chauffeur,
  consigne dans sa langue, numéro de quai géant et plan du site avec le trajet depuis la salle d'attente. Plusieurs appels
  rapprochés passent l'un après l'autre. Réglage : `ECRAN_APPEL_PLEIN_ECRAN_S` (0 pour désactiver).
- **Effet panneau des départs.** Les chiffres du quai défilent puis se figent, sur l'appel plein écran puis sur la ligne du chauffeur.
- **Lignes qui s'adaptent.** Avec peu de chauffeurs, les lignes grandissent (jusqu'à 1,5 fois) pour être lisibles de loin.
- **Mode nuit.** De 21 h à 5 h, l'écran passe en tons sombres (`ECRAN_NUIT`, ou `null` pour désactiver). Le QR code reste blanc.
  Pour tester : `ecran.html?nuit=1`.

**Borne**
- **Écran de veille.** En mode tablette, après 45 s sans contact sur l'écran des drapeaux, un écran animé affiche
  « Touchez l'écran pour vous enregistrer » dans les 12 langues (`BORNE_VEILLE_S`). Pour tester : `index.html?kiosque=1&veille=1`.
- **Logos des transporteurs.** Déposez les fichiers dans `assets/logos/` (voir le `LISEZMOI.md` du dossier) :
  le logo s'affiche avec le nom en petit dessous. Sans fichier, la tuile garde le nom en grand.
- **Confirmation animée** : la coche verte se trace à l'enregistrement.
- **Plan sur le téléphone** : quand le quai est attribué, le chauffeur voit le plan du site avec son quai en jaune.

**Tour de contrôle**
- **Jauge de temps à quai** sous chaque remorque : elle se remplit jusqu'à 1 h, passe en jaune à 45 min puis en hachuré au-delà.
- **Mode sombre** : bouton lune / soleil dans l'en-tête, mémorisé sur le poste.

**Indicateurs**
- **Planning des quais** : pour un jour choisi (de 5 h à 5 h), les 12 quais en lignes avec chaque visite en bloc
  (bleu clair = quai attribué, bleu = à quai, orange = plus d'1 h), les équipes en fond et le taux d'occupation de chaque quai.
  Survol d'un bloc : chauffeur, heures et durée.

### Passer de la version 2.1 à la version 2.2

Seul GitHub change : **ni Baserow, ni le Worker.**
1. Redéposez tous les fichiers du dossier, `config.js` compris (il contient déjà l'adresse du Worker et les nouveaux réglages),
   ainsi que le nouveau dossier `assets/logos/`.
2. Rechargez les écrans, tablettes et postes avec Ctrl+F5.

---

## Nouveautés de la version 2.3

- **Quai hors service.** Dans la tour de contrôle, la petite clé à molette d'un quai libre ouvre la liste des raisons
  (`MOTIFS_HORS_SERVICE` dans `config.js`). Le quai apparaît barré en rouge, n'est plus conseillé ni attribuable,
  et « Remettre en service » le libère. Dans Baserow, chaque blocage est une ligne de la même table avec la typologie
  `Quai hors service`, la raison dans `motif_attente` et le début / la fin dans `horodatage_mise_a_quai` / `horodatage_sortie`.
  Les indicateurs ne la comptent pas comme une visite ; le planning des quais l'affiche en hachuré et retire ce temps
  du taux d'occupation. **Si un tableau PingView lit cette table, filtrez `typologie ≠ Quai hors service`.**
- **Glisser-déposer.** On attrape la carte d'un chauffeur dans la file (ou sa poignée ⋮⋮ sur tablette) et on la pose sur
  un quai libre du plan. Les quais libres s'éclairent en vert ; un dépôt sur un quai occupé ou hors service est refusé.
  Fonctionne aussi pour changer le quai d'un chauffeur déjà appelé.
- **Avis du chauffeur.** Sur le téléphone, une fois l'opération terminée : « Comment s'est passé votre passage ? » avec trois
  visages, dans la langue du chauffeur. L'avis est enregistré dans le champ `avis`. Les indicateurs montrent la part de
  chauffeurs satisfaits par équipe, une colonne « Satisfaits » par transporteur, et l'avis dans l'export.
  Les chauffeurs passés par la tablette ne donnent pas d'avis (ils ne gardent pas l'écran).
- **Registre des présents** (`presents.html`, bouton « Présents » de la tour de contrôle) : toutes les personnes enregistrées
  et pas encore sorties, réparties entre salle d'attente, quais et visiteurs, avec leur langue. On touche une ligne pour la
  pointer au point de rassemblement ; le bouton Imprimer donne une feuille A4 avec des cases à cocher.
  Une personne arrivée depuis plus de 12 h est signalée « peut-être repartie » (visite jamais clôturée).

### Passer de la version 2.2 à la version 2.3

1. **Baserow** : ajoutez le champ `avis` de type Nombre (0 décimale).
2. **Cloudflare** : remplacez le code du Worker par le nouveau `worker/worker.js`, puis Déployer. Les variables ne changent pas.
3. **GitHub** : redéposez tous les fichiers, `config.js` compris (il contient déjà l'adresse du Worker), et le nouveau `presents.html`.
4. Rechargez les écrans, tablettes et postes avec Ctrl+F5.

---

## Nouveautés de la version 2.6

### Accueil visiteurs, séparé de l'accueil chauffeurs

- **`visiteurs.html`**, pour la tablette de l'accueil du site. Le visiteur touche « Je m'enregistre », saisit prénom, nom,
  société, personne qui le reçoit et motif, puis valide les consignes de sécurité visiteurs. Il apparaît aussitôt dans la
  liste « Sur le site », avec son heure d'entrée.
- **Sortie** : le visiteur retrouve son nom dans la liste (champ « Retrouvez votre nom ») et touche « Sortie ». L'heure de
  sortie s'affiche dans « Partis aujourd'hui ».
- **Visites de groupe** (KTN, clients…) : préparées à l'avance dans la tour de contrôle, bouton **« Prévoir une visite »** :
  nom, société, personne qui reçoit, date, heure, nombre de personnes prévu et, si on l'a, la liste des noms. Le jour J, la
  visite apparaît sur la tablette ; le responsable touche « Confirmer l'arrivée du groupe », ajuste le nombre de présents
  avec + et −, valide les consignes pour le groupe. Pas d'enregistrement individuel. La sortie se fait en une fois.
- **Tour de contrôle** : section « Visiteurs sur le site » (sortie, correction, suppression) et « Visites de groupe prévues »
  (arrivée, modification, suppression ; une visite d'un jour passé jamais arrivée est marquée « Non venue »).
- **Registre des présents** : les visiteurs et les groupes (avec leur nombre et la liste des noms) y figurent pour l'appel
  en cas d'évacuation.
- **Borne chauffeurs** : elle ne propose plus que Transporteur et Autre fournisseur (`TYPOLOGIES_BORNE` dans `config.js`).
- La tablette est en français, avec un bouton English. Retour à l'accueil après 60 s sans contact.
- Les **consignes visiteurs** et les motifs se règlent dans `config.js` (`VISITEURS`). Le texte livré est une proposition à faire valider par le site.
- Sécurité : la liste des visiteurs n'est lisible qu'avec la clé `VISITEURS_KEY` (adresse de la tablette) ou le code de la tour.
  La liste nominative des groupes n'est visible que dans la tour et le registre.

### Protocole de sécurité transport

- Nouvelle étape juste après les consignes de mise à quai, pour les transporteurs et autres fournisseurs : résumé en 5 points
  (EPI, circulation, stationnement et quai, interdits, alarme incendie) dans la langue du chauffeur, bouton
  « Lire le protocole complet (PDF) », et case « J'ai compris et je m'engage à respecter le protocole de sécurité transport ».
  L'engagement est enregistré dans le champ `protocole_ok`, avec l'heure d'arrivée.
- PDF dans `assets/protocole/` (réf. BDH FOR 200317 REV 04, version complétée : vitesse 20 km/h, contact en cas d'accident,
  annexes), un pour chacune des 12 langues (`protocole-securite-transport-fr.pdf`, `-en`, `-ro`…). Une langue sans PDF ouvrirait
  la version anglaise (`pdf_repli`). Sur la tablette, le PDF s'ouvre dans la page avec un bouton Fermer.
- Réglages dans `config.js`, bloc `PROTOCOLE` : `actif: false` masque l'étape ; `vitesse_kmh` affiche la limite du site dans le résumé.
- La limite de vitesse du site (20 km/h) s'affiche dans le résumé (`vitesse_kmh`).

### Logos

Groupe Bils-Deroo et Simastock en haut de tous les écrans (bandeau clair), sur la TV, l'appel en plein écran, l'écran
« salle vide », l'écran de veille de la borne, l'affiche et le registre imprimé. Fichiers dans `assets/marque/`, liste dans `LOGOS_ENTREPRISE`.

### Chauffeurs habituels

- **Mémoire du téléphone** : après un premier passage, le téléphone du chauffeur se souvient de lui. Au scan suivant :
  « Bonjour Piotr ! », nom, transporteur et plaque déjà remplis ; il touche « C'est moi, continuer » puis valide les consignes
  et le protocole. Liens « Modifier mes informations » et « Ce n'est pas moi ». Rien à gérer.
- **Profils enregistrés** (chauffeurs des camions synchrones, tablette, changement de téléphone) : table Baserow
  **Chauffeurs habituels**. Sur la borne, la tuile « Chauffeur habituel » ouvre une recherche (3 lettres minimum). Les
  résultats montrent seulement « Piotr K. » et le transporteur ; le Worker complète lui-même le nom complet et la plaque.
  La tuile n'apparaît que si `PROFILS_TABLE_ID` est renseigné dans le Worker.
- Les consignes et le protocole restent à valider à chaque passage : le protocole s'applique « à chaque visite » et
  l'engagement enregistré remplace la signature du registre.

### Passer de la version 2.5 à la version 2.6

1. **Baserow, table Accueil chauffeurs** : ajoutez le champ `protocole_ok` (Booléen).
2. **Baserow, nouvelle table Visiteurs** (même base), champs exactement nommés ainsi :

| Champ | Type Baserow |
|---|---|
| `nom` | Texte sur une ligne — renommer le champ principal (nom de famille, ou nom de la visite de groupe) |
| `prenom` | Texte sur une ligne |
| `type` | Texte sur une ligne (`Individuel` ou `Groupe`) |
| `societe` | Texte sur une ligne |
| `personne_visitee` | Texte sur une ligne |
| `motif` | Texte sur une ligne |
| `statut` | Texte sur une ligne (`PREVU`, `PRESENT` ou `PARTI`) |
| `date_prevue` | Date, **sans** l'heure |
| `heure_prevue` | Texte sur une ligne (`14:00`) |
| `nb_prevu` | Nombre, 0 décimale |
| `nb_present` | Nombre, 0 décimale |
| `liste_noms` | Texte long |
| `horodatage_arrivee` | Date avec l'heure |
| `horodatage_sortie` | Date avec l'heure |
| `consignes_ok` | Booléen |
| `canal` | Texte sur une ligne (`tablette` ou `tour`) |
| `code_site` | Texte sur une ligne (`LAMBRES1`) |

   Plus rapide : importez `baserow/visiteurs-modele.csv` (Créer une table → Importer), convertissez les types de la
   liste ci-dessus, puis supprimez la ligne d'exemple.
3. **Baserow, nouvelle table Chauffeurs habituels** (facultatif) : `nom` (champ principal, prénom et nom), `entreprise`,
   `plaque`, `langue` (`fr`, `pl`, `ro`…), `typologie` (facultatif, `Transporteur` par défaut), `actif` (Booléen de préférence,
   ou texte `oui` / `non` ; facultatif : décoché ou `non` = profil masqué), `code_site` (facultatif). Modèle : `baserow/chauffeurs-habituels-modele.csv`.
4. **Cloudflare** : remplacez le code du Worker par le nouveau `worker/worker.js`, ajoutez les variables `VISITEURS_TABLE_ID`
   (texte), `VISITEURS_KEY` (secret, une nouvelle clé en lettres et chiffres) et, si vous avez créé la table des profils,
   `PROFILS_TABLE_ID` (texte). Déployer.
5. **GitHub** : redéposez tous les fichiers, avec les nouveaux dossiers `assets/marque/`, `assets/protocole/`, `baserow/`
   et la page `visiteurs.html`.
6. **Tablette visiteurs** : `visiteurs.html?k=CLE_VISITEURS` en mode kiosque (même procédure que la borne chauffeurs).
7. Rechargez les écrans, tablettes et postes avec Ctrl+F5.

### Version 2.6.4 (tablette visiteurs)

- **Personne qui reçoit facultative** : beaucoup de visiteurs viennent sans rendez-vous, pour un renseignement.
  Nouveau motif « Renseignement » (`VISITEURS.motifs`).
- **Message de sécurité en boucle** sur l'écran d'accueil de la tablette : EPI obligatoires, restitution du matériel prêté,
  attestation de lecture du protocole. Français puis anglais toutes les 8 s, avec un pictogramme d'obligation (gilet).
  Texte et durée dans `config.js` : `VISITEURS.message_accueil` (une entrée par langue) et `message_accueil_s`.
- Nouveau pictogramme de gilet haute visibilité (aussi sur l'étape EPI du protocole de la borne chauffeurs).
- **Mise à jour** : redéposer tous les fichiers sur GitHub **et** remplacer le code du Worker par le nouveau
  `worker/worker.js` (il n'exige plus la personne visitée), puis Déployer. Recharger la tablette avec Ctrl+F5.

---

## Nouveautés de la version 2.5

- **Ticket du jour.** Chaque arrivée reçoit un numéro (1 pour la première après minuit, puis 2, 3…), enregistré dans le champ
  `ticket`. Il s'affiche en grand sur la confirmation du téléphone (en forme de billet), sur la TV devant le nom, dans
  l'appel en plein écran, sur les cartes de la tour de contrôle et dans le registre des présents. Le Worker continue
  d'enregistrer les chauffeurs si le champ `ticket` n'existe pas encore (sans numéro).
- **Nom abrégé sur la TV** : « Piotr K. » au lieu du nom complet (`ECRAN_NOM_ABREGE: false` pour revenir au nom complet).
  L'annonce vocale garde le nom complet.
- **Lignes qui glissent** sur la TV quand un chauffeur change de place, et nouvelles arrivées qui entrent par le côté.
- **Salle vide** : au bout de 5 min sans personne en attente ni appelé (`ECRAN_SALLE_VIDE_MIN`), la TV affiche une grande
  horloge et un QR code géant avec « Scannez pour vous enregistrer » dans les 12 langues. Pour le voir tout de suite : `ecran.html?vide=1`.
- **Consignes animées** sur la borne : la cale glisse sous la roue, la clé passe de main en main, l'interdiction se trace.
- **Mode sombre automatique** sur le téléphone du chauffeur quand son téléphone est réglé en sombre (pas sur la tablette de l'accueil).
- **Anneau d'attente** sur les cartes de la tour de contrôle : il se remplit jusqu'à 30 min, vert puis orange (20 min) puis rouge.

### Passer de la version 2.4 à la version 2.5

1. **Baserow** : ajoutez le champ `ticket` de type Nombre (0 décimale).
2. **Cloudflare** : remplacez le code du Worker par le nouveau `worker/worker.js`, puis Déployer.
3. **GitHub** : redéposez tous les fichiers, `config.js` compris.
4. Rechargez les écrans, tablettes et postes avec Ctrl+F5.

---

## Nouveautés de la version 2.4

- **Visiteurs : accueillis puis partis.** Collaborateurs internes, clients, prestataires et relations publiques ne passent pas
  par un quai. Dans la tour de contrôle, « Accueilli » les sort de la file d'attente et les range dans « Visiteurs sur le site »
  (heure d'accueil, durée) ; « Parti » enregistre leur sortie. Tant qu'ils ne sont pas partis, ils restent dans le registre
  des présents. Ceux qui se sont enregistrés par QR code ont sur leur téléphone un bouton « Je quitte le site ».
  Dans Baserow : statut `A QUAI` sans quai = accueilli, l'heure d'accueil est dans `horodatage_mise_a_quai`.
  Les indicateurs de quai (attente, occupation, fluidité, transporteurs, causes) ne comptent que les camions.
- **Écran TV :** nouvelle colonne **Type** (pictogramme + type de visite dans la langue de la personne). Les visiteurs n'y
  apparaissent que tant qu'ils attendent à l'accueil. **Les annonces vocales ne concernent que les camions**
  (transporteurs et autres fournisseurs).

### Passer de la version 2.3 à la version 2.4

1. **Cloudflare** : remplacez le code du Worker par le nouveau `worker/worker.js`, puis Déployer (nouvelle route `/leave`). Baserow ne change pas.
2. **GitHub** : redéposez les pages et les fichiers `assets/` (ou tout le dossier).
3. Rechargez les écrans, tablettes et postes avec Ctrl+F5.

---

## Annonces vocales (écran de la salle d'attente)

Quand un quai est attribué, l'écran joue un carillon puis annonce, **dans la langue choisie par le chauffeur sur la borne** :
« Piotr Kowalski. Proszę podjechać do rampy 4. Po podstawieniu pod rampę proszę oddać klucze w biurze recepcji. »
La ligne du chauffeur s'entoure de jaune pendant l'annonce.

- Chaque annonce est dite 2 fois, avec 2 s de silence entre les deux (`pause_s`). Si le chauffeur n'est toujours pas à quai au bout de 10 min, elle est répétée (2 rappels au plus).
- La même annonce (même chauffeur, même quai) n'est jamais refaite dans les 90 s, sauf avec le bouton « Rappeler » de la tour de contrôle.
- En fin d'opération : « Opération terminée. Récupérez vos clés au bureau d'accueil. »
- Réglages dans `config.js`, bloc `VOIX` (répétitions, rappels, annonce de fin, langue de secours, débit).
- Deux écrans dans la même salle : ajoutez `?voix=0` à l'adresse de l'un des deux pour ne pas entendre l'annonce en double.

**Les voix.** La voix est produite par le navigateur de l'écran (gratuit, sans serveur). Les langues disponibles dépendent du navigateur :
**Microsoft Edge sur Windows est recommandé**, ses voix « Online (Natural) » (connexion internet nécessaire) sont les plus naturelles et couvrent le plus de langues.
Chrome sur ordinateur propose moins de langues. Si aucune voix n'existe pour la langue du chauffeur, l'annonce est faite en anglais avec son nom.
Pour vérifier sur l'écran installé : ouvrez `ecran.html?voix=test`, la page liste la voix retenue pour chacune des 12 langues avec un bouton Écouter.

**Activation du son.** Les navigateurs bloquent le son tant que personne n'a cliqué sur la page. À l'allumage, l'écran affiche
« Activer les annonces vocales » : un clic suffit pour la journée. Pour s'en passer, lancez le navigateur en kiosque avec l'option d'autoplay,
par exemple `msedge --kiosk "https://younesmazz.github.io/accueil-chauffeurs/ecran.html?k=CLE" --edge-kiosk-type=fullscreen --autoplay-policy=no-user-gesture-required`.
Si le bouton n'apparaît plus au démarrage, le son est autorisé.
Attention : si Edge tourne déjà en arrière-plan au démarrage du PC, il ignore ces options. Sur le PC de la TV, ouvrez
`edge://settings/system` et désactivez **Accélération du démarrage** et **Continuer à exécuter les extensions et applications en
arrière-plan**. Sinon, le son est de nouveau bloqué après chaque rechargement automatique de l'écran (mise à jour sur GitHub).

**Voix de secours et pastille d'état (v2.6).** Si la voix en ligne n'a pas pu parler du tout (le navigateur signale une erreur
réseau avant le début de la phrase), cette répétition est dite avec une voix installée sur le PC, dans la langue du chauffeur si
Windows l'a, sinon en anglais. La voix de secours **remplace** la voix en ligne, elle ne s'ajoute jamais : une phrase déjà prononcée
n'est jamais redite. Une pastille à gauche de l'horloge indique l'état du son :
- haut-parleur vert : annonces vocales actives (survol : heure de la dernière annonce réussie) ;
- orange « Voix de secours à 14:32 » : la voix en ligne n'a pas répondu, la voix du PC a pris le relais : vérifier internet ;
- rouge « Annonce ratée à 14:32 » : aucune voix n'a pu parler : vérifier internet, le volume et la sortie son de Windows (HDMI) ;
- rouge « Son bloqué » : le navigateur attend un clic, touchez la pastille ou l'écran.

La pastille repasse au vert dès l'annonce réussie suivante.

**Correctif 2.6.1.** De temps en temps, l'annonce était entendue 4 fois : 2 fois avec la voix normale, puis 2 fois avec la voix du PC,
avec des silences trop courts. La v2.6 considérait à tort la voix en ligne comme en panne quand Edge signalait le début de la phrase
en retard (plus de 6 s) ou une erreur après l'avoir prononcée, et relançait alors l'annonce avec la voix du PC. Désormais la voix
n'est jamais coupée pendant qu'elle parle, la voix de secours ne sert que si la voix en ligne n'a rien dit, et une réponse réseau en
retard ne peut plus relancer une annonce déjà faite.

---

## Sécurité et données personnelles

- Le token Baserow reste dans le Worker ; il n'apparaît jamais dans les pages ni dans le dépôt GitHub.
- Toutes les actions d'exploitation et l'historique exigent le code PIN (saisi une fois par poste).
- L'enregistrement chauffeur exige la clé `CHECKIN_KEY` contenue dans le QR code : un robot qui trouve
  l'adresse GitHub ne peut pas remplir la table. Un champ piège anti-robot et un contrôle des valeurs complètent le dispositif.
- Un chauffeur qui valide deux fois dans les 15 min ne crée pas de doublon.
- Données collectées : nom, entreprise, type de visite, langue, horaires, et si le chauffeur les donne, immatriculation et n° de commande. Aucun numéro de téléphone.
- Visiteurs : prénom, nom, société, personne visitée, motif, heures d'entrée et de sortie. Profils de chauffeurs habituels : nom,
  transporteur, plaque, langue. La recherche de profil ne renvoie que le nom abrégé ; la mémoire du téléphone reste sur le téléphone du chauffeur.
  À prévoir avec le référent RGPD : une mention d'information à l'accueil et une durée de conservation
  (par exemple, suppression des lignes de plus de 12 mois dans Baserow).

## Volume de requêtes

L'offre gratuite Cloudflare autorise 100 000 requêtes par jour. Ordre de grandeur pour Lambres 1 :
2 écrans × 8 640 + 2 postes de pilotage (rafraîchis seulement quand l'onglet est visible) × 14 400
+ les téléphones des chauffeurs en attente ≈ 50 000 par jour. La tablette visiteurs ajoute environ 5 800 requêtes par jour (toutes les 15 s),
et chaque poste de pilotage autant pour la liste des visiteurs. Le Worker garde les données 2,5 s en cache
pour limiter les appels à Baserow. Les fréquences se règlent dans `config.js` (`RAFRAICHISSEMENT_S`).

## Généralisation à d'autres entrepôts

Chaque ligne porte un `code_site`. Pour un autre site : un second Worker (ou la même table avec un autre
`SITE_CODE`) et une copie de `config.js` avec ses quais, ses cellules et ses transporteurs.
