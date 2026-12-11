# Accueil Chauffeurs Numérique — Simastock Lambres 1

Remplace le prototype Google Forms + Sheets par un module branché sur Baserow (table.pingflow.io),
conforme au cahier des charges « Module Accueil Chauffeurs Numérique » (v1.0, février 2026).

| Page | Pour qui | Rôle |
|---|---|---|
| `index.html` | Chauffeurs (QR code ou tablette) | Enregistrement en 12 langues (immatriculation et n° de commande facultatifs), validation des consignes de mise à quai, position dans la file et attente estimée, suivi du quai en direct sur le téléphone, fonctionnement sans réseau |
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
- **Borne sans réseau.** Si le Wi-Fi tombe, l'enregistrement est gardé sur la tablette ou le téléphone (pastille orange
  avec un nuage barré) puis envoyé dès le retour du réseau, avec l'heure réelle d'arrivée (jusqu'à 2 h de retard).
  La page doit déjà être ouverte : c'est le cas d'une tablette en kiosque.

### Passer de la version 1 à la version 2

1. **Baserow** : ajoutez les 4 champs `plaque`, `commande`, `motif_attente` (texte sur une ligne) et `dernier_appel` (date avec l'heure).
2. **Cloudflare** : remplacez le code du Worker par le nouveau `worker/worker.js`, puis Déployer. Les variables ne changent pas.
3. **GitHub** : redéposez tous les fichiers du dossier (ils remplacent les anciens), en gardant `config.js` qui contient déjà l'adresse du Worker.
4. Rechargez les écrans, tablettes et postes avec Ctrl+F5.

---

## Annonces vocales (écran de la salle d'attente)

Quand un quai est attribué, l'écran joue un carillon puis annonce, **dans la langue choisie par le chauffeur sur la borne** :
« Piotr Kowalski. Proszę podjechać do rampy 4. Po podstawieniu pod rampę proszę oddać klucze w biurze recepcji. »
La ligne du chauffeur s'entoure de jaune pendant l'annonce.

- Chaque annonce est dite 2 fois. Si le chauffeur n'est toujours pas à quai au bout de 10 min, elle est répétée (2 rappels au plus).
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

---

## Sécurité et données personnelles

- Le token Baserow reste dans le Worker ; il n'apparaît jamais dans les pages ni dans le dépôt GitHub.
- Toutes les actions d'exploitation et l'historique exigent le code PIN (saisi une fois par poste).
- L'enregistrement chauffeur exige la clé `CHECKIN_KEY` contenue dans le QR code : un robot qui trouve
  l'adresse GitHub ne peut pas remplir la table. Un champ piège anti-robot et un contrôle des valeurs complètent le dispositif.
- Un chauffeur qui valide deux fois dans les 15 min ne crée pas de doublon.
- Données collectées : nom, entreprise, type de visite, langue, horaires, et si le chauffeur les donne, immatriculation et n° de commande. Aucun numéro de téléphone.
  À prévoir avec le référent RGPD : une mention d'information à l'accueil et une durée de conservation
  (par exemple, suppression des lignes de plus de 12 mois dans Baserow).

## Volume de requêtes

L'offre gratuite Cloudflare autorise 100 000 requêtes par jour. Ordre de grandeur pour Lambres 1 :
2 écrans × 8 640 + 2 postes de pilotage (rafraîchis seulement quand l'onglet est visible) × 14 400
+ les téléphones des chauffeurs en attente ≈ 50 000 par jour. Le Worker garde les données 2,5 s en cache
pour limiter les appels à Baserow. Les fréquences se règlent dans `config.js` (`RAFRAICHISSEMENT_S`).

## Généralisation à d'autres entrepôts

Chaque ligne porte un `code_site`. Pour un autre site : un second Worker (ou la même table avec un autre
`SITE_CODE`) et une copie de `config.js` avec ses quais, ses cellules et ses transporteurs.
