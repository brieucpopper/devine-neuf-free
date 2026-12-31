# Devine Neuf 💣

Le quiz de soirée **pass-and-play** en français : une équipe devine à voix haute, l'équipe adverse coche les réponses sur l'écran en **60 secondes**… mais attention à la **bombe** !

100 % hors-ligne, sans publicité, sans compte, sans dépendance — juste du HTML/CSS/JS.

## Jouer

Le jeu est en ligne ici : **https://rising-forge-vg9c.here.now/**

Cible GitHub Pages (dès que les runners Actions répondent) : https://brieucpopper.github.io/devine-neuf-free/

Il suffit d'ouvrir la page sur un téléphone ou un ordinateur (une fois chargée, elle fonctionne même sans réseau). Tu peux aussi l'ajouter à ton écran d'accueil : elle s'installe comme une petite app.

## Règles

- 2 à 4 équipes jouent à tour de rôle sur le même appareil. **L'équipe qui commence chaque manche est tirée au sort**, puis les équipes tournent dans l'ordre (la manche se termine quand on revient à l'équipe de départ).
- À chaque tour, **une équipe devine à voix haute** ; **l'équipe adverse** tient l'appareil, lit la question et **coche les réponses** citées pendant 60 secondes.
- L'écran affiche **9 réponses** (tirées parmi les 12 de la question), en ordre alphabétique, chacune avec sa valeur : **1 pt** (commune), **2 pts** (moyenne) ou **5 pts** (rare).
- 💣 Parfois, une **bombe** s'affiche en bas de la liste : si elle est cochée, elle coûte **-5 pts**.
- Chaque réponse se coche / décoche d'un simple clic (elle change de couleur).
- 🎁 **Bonus** — chaque équipe en a 3, chacun utilisable **une seule fois par partie**, proposés à l'apparition de chaque question :
  - **x2** : toutes les cartes de la question sont doublées (bombe incluse : -5 → -10) ;
  - **+2** : chaque réponse gagne 2 pts (la bombe reste à -5) ;
  - **change** : la question est remplacée par une nouvelle (jamais une déjà posée) et le chrono revient à 60 s.
  On sélectionne un bonus puis on **confirme** : x2, +2 ou aucun bonus lancent le chrono ; avec change, on peut encore choisir x2, +2 ou rien sur la nouvelle question. **Un seul bonus de score (x2 ou +2) par question** : jamais x2 et +2 ensemble.
- Quand le temps est écoulé, on **reste sur l'écran** : on peut encore cocher ou décocher ce qui a été dit, puis valider avec **⏭**. Le bouton ⏭ permet aussi de valider avant la fin du chrono.
- Après chaque manche (toutes les équipes ont joué), **tableau des scores** avec, pour chaque équipe, des **pastilles indiquant les bonus restants** (en couleur = dispo, grisée = utilisée) ; podium à la fin de la partie.
- Aucune question ne se répète au cours d'une même partie.
- 🔇 Un bouton **son** (accueil et écran de jeu) coupe les bips ; les **vibrations** (à 30 s puis 10/9/8 s) restent actives.
- À la fin, un récapitulatif **« Stats de la partie »** (réponses trouvées, tours parfaits, bombes, bonus, meilleur tour) et un bouton **🔁 Revanche** relance immédiatement une partie avec les mêmes équipes.

## Mode solo

Un mode à un seul joueur, sur le même appareil : tu **tape les réponses au clavier** au lieu de les cocher.

- Un **chrono global de 60 s** pour toute la partie ; elle s'arrête quand il tombe à 0 (ou avec le bouton **🏳️ Abandonner**).
- Chaque bonne réponse rapporte sa valeur de rareté (**1, 2 ou 5 pts**) **et ajoute +2 s**.
- Une **barre de progression** suit les points de la question avec un **repère à 60 %** : dès que tu dépasses **60 % des points de la question** (strictement), c'est gagné — **+20 pts et +10 s**, puis passage automatique à la question suivante. Inutile de trouver les 9 réponses.
- **Avance** : chaque point au-dessus de 60 % est divisé par deux et conservé comme points de départ de la question suivante (la barre redémarre avec cette avance).
- Taper la **réponse piège 💣** coûte **-5 pts et -5 s** (une seule fois par question).
- La saisie est **très permissive** : accents, majuscules, petites fautes, et réponses partielles. Pour une réponse en plusieurs mots, un seul mot bien orthographié suffit (ex. « Obama » pour « Barack Obama »), à condition que ce mot pèse au moins 25 % de ce que tu as tapé.
- Le **record est enregistré localement** (score + nombre de questions terminées) et affiché sur l'accueil.

## Mode sport ⚽

Un mode « à plusieurs » restreint au thème **Sport**. On y entre depuis l'accueil avec le bouton **« ⚽ Spécial sport »**, ou depuis l'écran de réglage avec le sélecteur **« Thèmes »** (Tous les thèmes / ⚽ Sport uniquement). Les règles d'équipe sont identiques (bonus x2/+2/change, bombe, 60 secondes) : seules les questions tirées changent — uniquement des questions de sport.

## Développement

```
scripts/build-questions.mjs   # fusionne/valide data/questions/*.json -> js/questions.js
data/questions/               # banque de questions (JSON, 10 thèmes)
node scripts/build-questions.mjs
node scripts/e2e.mjs          # test de bout en bout (Chrome headless, serveur local sur :8650)
```

Chaque réponse de `data/questions/*.json` est pondérée : `{ "texte": "…", "points": 1|2|5 }`.
Le jeu n'utilise aucune librairie, aucun CDN et n'effectue aucun appel réseau une fois chargé ; un service worker met tout en cache pour jouer hors-ligne.
