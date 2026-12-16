/* ------------------------------------------------------------------
   Accueil Chauffeurs Numérique — paramètres du site
   C'est le seul fichier à modifier pour adapter l'outil à un site.
   ------------------------------------------------------------------ */
window.APP_CONFIG = {
  // URL du Worker Cloudflare (sans / final).
  // Laisser vide = MODE DÉMO : données fictives stockées dans le navigateur.
  API_URL: 'https://accueil-chauffeurs.ymazouz.workers.dev',

  // Cible du QR code (écran TV et affiche). Par défaut la borne : 'index.html'.
  // Une adresse complète est possible (page de redirection) : elle reçoit ?k=CLE en plus
  // et doit renvoyer vers la borne avec la clé, sinon l'enregistrement échoue.
  PAGE_BORNE: 'https://table-builder-bils-acceuil-chauffeur.pingflow.io/QRcode',

  // Adresses publiques des écrans (pages Pingflow qui affichent l'outil dans un cadre).
  // Quand l'outil est ouvert depuis Pingflow, les boutons qui ouvrent un autre écran dans un
  // nouvel onglet utilisent ces adresses : l'adresse GitHub n'apparaît jamais dans la barre.
  // Laisser '' pour garder le lien direct.
  LIENS: {
    salle_attente: 'https://table-builder-bils-acceuil-chauffeur.pingflow.io/salle_attente',
    borne_chauffeur: 'https://table-builder-bils-acceuil-chauffeur.pingflow.io/borne_chauffeur',
    borne_visiteur: 'https://table-builder-bils-acceuil-chauffeur.pingflow.io/borne_visiteur',
    tour: 'https://table-builder-bils-acceuil-chauffeur.pingflow.io/tour_de_controle',
    kpi: 'https://table-builder-bils-acceuil-chauffeur.pingflow.io/KPI',
    registre: 'https://table-builder-bils-acceuil-chauffeur.pingflow.io/registre',
  },

  // Logos affichés en haut de tous les écrans (dans cet ordre)
  LOGOS_ENTREPRISE: [
    { src: 'assets/marque/bils-deroo.png', alt: 'Groupe Bils-Deroo' },
    { src: 'assets/marque/simastock.png', alt: 'Simastock' }
  ],

  SITE_CODE: 'LAMBRES1',
  SITE_NOM: 'Simastock Lambres 1',
  FUSEAU: 'Europe/Paris',

  // Quais par cellule (affichés dans cet ordre sur le plan de la tour de contrôle)
  CELLULES: [
    { nom: 'Roue', quais: [1, 2, 3, 4, 5, 6] },
    { nom: 'HCB',  quais: [7, 8, 9, 10, 11, 12] }
  ],

  // Alerte d'attente parking (minutes) — sert aussi au taux de fluidité
  SEUIL_ATTENTE_MIN: 30,

  // Au-delà de ce délai à quai, la remorque passe en orange sur le plan de la tour de contrôle
  SEUIL_OCCUPATION_MIN: 60,

  // Quai conseillé : 'moins_utilise' (le quai libre le moins utilisé aujourd'hui) ou 'premier_libre'
  SUGGESTION_QUAI: 'moins_utilise',

  // Motifs proposés quand un quai est mis hors service depuis la tour de contrôle
  MOTIFS_HORS_SERVICE: ['Panne de porte', 'Panne de niveleur', 'Nettoyage', 'Maintenance préventive', 'Quai encombré', 'Autre'],

  // Motifs proposés quand un chauffeur a attendu plus que SEUIL_ATTENTE_MIN avant sa mise à quai
  MOTIFS_ATTENTE: ['Quai occupé', 'Manque de personnel', 'Marchandise pas prête', 'Documents manquants', 'Arrivée hors créneau', 'Autre'],

  // Les lignes « Opération terminée » disparaissent de l'écran d'accueil après ce délai
  MASQUER_TERMINEES_APRES_MIN: 15,

  // Équipes 3x8 (heure de début incluse, heure de fin exclue)
  EQUIPES: [
    { nom: 'Matin',      debut: 5,  fin: 13 },
    { nom: 'Après-midi', debut: 13, fin: 21 },
    { nom: 'Nuit',       debut: 21, fin: 5 }
  ],

  // Typologies de visite. « libelle » est la valeur enregistrée dans Baserow.
  // consignes: true => le visiteur doit valider les consignes de mise à quai.
  TYPOLOGIES: [
    { cle: 'transporteur', libelle: 'Transporteur',            icone: 'truck',    consignes: true  },
    { cle: 'interne',      libelle: 'Collaborateur interne',   icone: 'badge',    consignes: false },
    { cle: 'client',       libelle: 'Client',                  icone: 'brief',    consignes: false },
    { cle: 'maintenance',  libelle: 'Prestataire maintenance', icone: 'wrench',   consignes: false },
    { cle: 'fournisseur',  libelle: 'Autre fournisseur',       icone: 'box',      consignes: true  },
    { cle: 'relations',    libelle: 'Relations publiques',     icone: 'people',   consignes: false }
  ],

  // Typologies proposées sur la borne chauffeurs. Les visiteurs (collaborateurs, clients,
  // prestataires…) s'enregistrent sur l'accueil visiteurs (visiteurs.html).
  TYPOLOGIES_BORNE: ['transporteur', 'fournisseur'],

  // Protocole de sécurité transport : étape affichée après les consignes de mise à quai.
  // actif: false pour masquer l'étape. vitesse_kmh : limite du site affichée dans le résumé (null = « respectez la limitation »).
  // Un PDF par langue ; une langue sans PDF ouvre celui de « pdf_repli ».
  PROTOCOLE: {
    actif: true,
    reference: 'BDH FOR 200317 REV 04',
    vitesse_kmh: 20,
    pdf_repli: 'en',
    pdf: {
      fr: 'assets/protocole/protocole-securite-transport-fr.pdf',
      en: 'assets/protocole/protocole-securite-transport-en.pdf',
      es: 'assets/protocole/protocole-securite-transport-es.pdf',
      it: 'assets/protocole/protocole-securite-transport-it.pdf',
      de: 'assets/protocole/protocole-securite-transport-de.pdf',
      pl: 'assets/protocole/protocole-securite-transport-pl.pdf',
      pt: 'assets/protocole/protocole-securite-transport-pt.pdf',
      lt: 'assets/protocole/protocole-securite-transport-lt.pdf',
      ro: 'assets/protocole/protocole-securite-transport-ro.pdf',
      bg: 'assets/protocole/protocole-securite-transport-bg.pdf',
      ru: 'assets/protocole/protocole-securite-transport-ru.pdf',
      tr: 'assets/protocole/protocole-securite-transport-tr.pdf'
    }
  },

  // Chauffeurs habituels.
  // memoire_telephone : après un premier passage, le téléphone du chauffeur pré-remplit tout.
  // recherche_profils : bouton « Chauffeur habituel » sur la borne (table Baserow « Chauffeurs habituels »).
  CHAUFFEURS_HABITUELS: { memoire_telephone: true, recherche_profils: true },

  // Accueil visiteurs (visiteurs.html, tablette de l'accueil du site)
  VISITEURS: {
    motifs: ['Réunion', 'Renseignement', 'Visite de site', 'Audit', 'Intervention technique', 'Entretien', 'Formation', 'Autre'],
    // Message de sécurité affiché en boucle sur l'écran d'accueil de la tablette (une entrée par langue)
    message_accueil: {
      fr: { titre: 'Équipements de protection obligatoires',
            texte: "Le port des équipements de protection individuelle (EPI) est obligatoire dans l'enceinte du site. En cas de prêt, merci de les restituer avant votre départ. En m'enregistrant, j'atteste avoir pris connaissance du protocole de sécurité." },
      en: { titre: 'Protective equipment required',
            texte: 'Personal protective equipment (PPE) must be worn at all times on site. If equipment is lent to you, please return it before you leave. By signing in, I confirm that I have read the safety protocol.' }
    },
    message_accueil_s: 8,   // durée d'affichage de chaque langue
    // Consignes à valider par chaque visiteur (texte à faire valider par le site)
    consignes: {
      fr: ['Gilet haute visibilité obligatoire en dehors des bureaux.',
           'Restez accompagné de la personne qui vous reçoit.',
           'Circulez uniquement sur les allées piétonnes et ne traversez pas les zones de quais.',
           'Photos et vidéos interdites sur le site.',
           "En cas d'alarme, suivez votre accompagnateur jusqu'au point de rassemblement."],
      en: ['High-visibility vest required outside the offices.',
           'Stay with the person who is hosting you.',
           'Walk only on pedestrian aisles and do not cross the dock areas.',
           'Photos and videos are not allowed on site.',
           'If the alarm sounds, follow your host to the assembly point.']
    },
    retour_accueil_s: 10,   // retour à l'accueil après une confirmation
    inactivite_s: 60,       // retour à l'accueil si personne ne touche la tablette
    rafraichissement_s: 15
  },

  // Transporteurs proposés en tuiles sur la borne (« Autre » est toujours ajouté)
  TRANSPORTEURS: ['AMPERE', 'AMBROISE BOUVIER', 'BILS-DEROO', "LOG'S", 'SACHS TRANS', 'ITY', 'XPO'],

  // Logos affichés sur les tuiles de la borne (fichiers à déposer dans assets/logos/).
  // Si un fichier manque, la tuile affiche simplement le nom.
  LOGOS_TRANSPORTEURS: {
    'AMPERE': 'assets/logos/ampere.png',
    'AMBROISE BOUVIER': 'assets/logos/ambroise-bouvier.png',
    'BILS-DEROO': 'assets/logos/bils-deroo.png',
    "LOG'S": 'assets/logos/logs.png',
    'SACHS TRANS': 'assets/logos/sachs-trans.png',
    'ITY': 'assets/logos/ity.png',
    'XPO': 'assets/logos/xpo.png'
  },

  // Entreprise pré-remplie pour les collaborateurs internes
  ENTREPRISE_INTERNE: 'BILS-DEROO',

  // Langues de la borne, dans l'ordre d'affichage
  LANGUES: ['fr', 'en', 'es', 'it', 'pl', 'de', 'pt', 'ro', 'lt', 'bg', 'tr', 'ru'],

  // Rafraîchissement automatique (secondes)
  RAFRAICHISSEMENT_S: { pilotage: 6, ecran: 10, chauffeur: 10, visiteurs: 15 },

  // Borne en mode kiosque (URL avec ?kiosque=1)
  BORNE_RETOUR_ACCUEIL_S: 12,   // après validation
  BORNE_INACTIVITE_S: 90,       // retour à l'écran des langues si personne ne touche
  BORNE_VEILLE_S: 45,           // écran de veille animé après ce délai sans contact sur l'écran des langues

  // Écran d'accueil : titre et noms de colonnes dans cette langue ; le statut de chaque chauffeur
  // s'affiche dans sa propre langue ; les consignes du bas changent de langue toutes les N secondes
  ECRAN_LANGUE_TITRES: 'en',
  ECRAN_APPEL_PLEIN_ECRAN_S: 10,
  ECRAN_NOM_ABREGE: true,                  // « Piotr K. » sur l'écran public (false pour le nom complet)
  ECRAN_SALLE_VIDE_MIN: 5,                 // écran horloge + QR géant après ce délai sans personne en attente (0 pour désactiver)           // durée de l'appel en plein écran quand un quai est attribué
  ECRAN_NUIT: { debut: 21, fin: 5 },       // l'écran passe en tons sombres sur cette plage (null pour désactiver)
  ECRAN_ROTATION_LANGUE_S: 8,

  // Annonces vocales sur l'écran de la salle d'attente (synthèse vocale du navigateur).
  // Pour couper la voix sur un écran précis : ajouter ?voix=0 à son adresse.
  VOIX: {
    active: true,
    repetitions: 2,        // chaque annonce est dite 2 fois
    pause_s: 2,            // silence de 2 s entre les deux répétitions
    rappel_min: 10,        // nouveau rappel si le chauffeur appelé n'est pas à quai au bout de 10 min…
    rappels_max: 2,        // … au plus 2 fois
    annoncer_fin: true,    // annonce aussi « Opération terminée, récupérez vos clés »
    langue_secours: 'en',  // langue utilisée si l'écran n'a pas de voix dans la langue du chauffeur
    vitesse: 0.92          // débit de parole (1 = normal)
  }
};
