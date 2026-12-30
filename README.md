# Devine Neuf 💣

Le quiz de soirée **pass-and-play** en français : trouve les **9 réponses** en **60 secondes**… mais attention à la **bombe** !

100 % hors-ligne, sans publicité, sans compte, sans dépendance — juste du HTML/CSS/JS.

## Jouer

Le jeu est en ligne ici : **https://rising-forge-vg9c.here.now/**

Cible GitHub Pages (dès que les runners Actions répondent) : https://brieucpopper.github.io/devine-neuf-free/

Il suffit d'ouvrir la page sur un téléphone ou un ordinateur (une fois chargée, elle fonctionne même sans réseau). Tu peux aussi l'ajouter à ton écran d'accueil : elle s'installe comme une petite app.

## Règles

- 2 à 4 équipes jouent à tour de rôle sur le même appareil.
- Chaque tour : une question, 9 réponses à trouver en 60 secondes.
- L'orthographe est souple (accents et petites fautes tolérés), et d'autres bonnes réponses que celles affichées sont acceptées.
- 💣 Certaines questions cachent une réponse-piège : la citer coûte des points.
- 🃏 3 jokers par équipe : 💡 indice, ⏱️ +20 s, ⏭️ passer la question.
- +10 pts par réponse, +20 pts de bonus si tu trouves les 9.

## Développement

```
scripts/build-questions.mjs   # fusionne/valide data/questions/*.json -> js/questions.js
data/questions/               # banque de questions (JSON, un fichier par thème)
node scripts/build-questions.mjs
```

Le jeu n'utilise aucune librairie, aucun CDN et n'effectue aucun appel réseau. Un petit service worker met tout en cache pour jouer hors-ligne.
