# Logos des transporteurs (borne)

Déposez ici les logos affichés sur les tuiles « Votre entreprise » de la borne, avec exactement ces noms :

| Transporteur | Fichier |
|---|---|
| AMPERE | `ampere.png` |
| AMBROISE BOUVIER | `ambroise-bouvier.png` |
| BILS-DEROO | `bils-deroo.png` |
| LOG'S | `logs.png` |
| SACHS TRANS | `sachs-trans.png` |
| ITY | `ity.png` |
| XPO | `xpo.png` |

- Format PNG (fond transparent de préférence) ou SVG. Pour un SVG, changez l'extension dans `LOGOS_TRANSPORTEURS` de `config.js`.
- Taille conseillée : environ 400 × 140 pixels. Le logo est réduit pour tenir dans la tuile, sans être déformé.
- Le nom du transporteur reste écrit en petit sous le logo.
- Tant qu'un fichier manque, la tuile affiche simplement le nom en grand : rien ne casse.
- Nouveau transporteur : ajoutez-le dans `TRANSPORTEURS` et dans `LOGOS_TRANSPORTEURS` de `config.js`.
