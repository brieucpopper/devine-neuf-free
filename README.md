# Devine Neuf 💣

Le quiz de soirée **pass-and-play** en français : une équipe devine à voix haute, l'équipe adverse coche les réponses sur l'écran en **60 secondes**… mais attention à la **bombe** !

100 % hors-ligne, sans publicité, sans compte, sans dépendance — juste du HTML/CSS/JS.

## Jouer

Le jeu est en ligne ici : **https://rising-forge-vg9c.here.now/**

Cible GitHub Pages (dès que les runners Actions répondent) : https://brieucpopper.github.io/devine-neuf-free/

Il suffit d'ouvrir la page sur un téléphone ou un ordinateur (une fois chargée, elle fonctionne même sans réseau). Tu peux aussi l'ajouter à ton écran d'accueil : elle s'installe comme une petite app.

## Règles

- 2 à 4 équipes jouent à tour de rôle sur le même appareil.
- À chaque tour, **une équipe devine à voix haute** ; **l'équipe adverse** tient l'appareil, lit la question et **coche les réponses** citées pendant 60 secondes.
- L'écran affiche **9 réponses** (tirées parmi les 12 de la question), en ordre alphabétique, chacune avec sa valeur : **1 pt** (commune), **2 pts** (moyenne) ou **5 pts** (rare).
- 💣 Parfois, une **bombe** s'affiche en bas de la liste : si elle est cochée, elle coûte **-5 pts**.
- Chaque réponse se coche / décoche d'un simple clic (elle change de couleur).
- 🎁 **Bonus** — chaque équipe en a 3, chacun utilisable **une seule fois par partie**, proposés à l'apparition de chaque question :
  - **x2** : toutes les cartes de la question sont doublées (bombe incluse : -5 → -10) ;
  - **+2** : chaque réponse gagne 2 pts (la bombe reste à -5) ;
  - **change** : la question est remplacée par une nouvelle et le chrono revient à 60 s.
  On sélectionne un bonus puis on **confirme** : x2, +2 ou aucun bonus lancent le chrono ; avec change, on peut encore choisir x2, +2 ou rien sur la nouvelle question. Jamais x2 et +2 sur la même question.
- Quand le temps est écoulé, on **reste sur l'écran** : on peut encore cocher ou décocher ce qui a été dit, puis valider avec **⏭**. Le bouton ⏭ permet aussi de valider avant la fin du chrono.
- Après chaque manche (toutes les équipes ont joué), tableau des scores ; podium à la fin de la partie.

## Développement

```
scripts/build-questions.mjs   # fusionne/valide data/questions/*.json -> js/questions.js
data/questions/               # banque de 200 questions (20 par thème, JSON)
node scripts/build-questions.mjs
node scripts/e2e.mjs          # test de bout en bout (Chrome headless, serveur local sur :8642)
```

Chaque réponse de `data/questions/*.json` est pondérée : `{ "texte": "…", "points": 1|2|5 }`.
Le jeu n'utilise aucune librairie, aucun CDN et n'effectue aucun appel réseau une fois chargé ; un service worker met tout en cache pour jouer hors-ligne.
