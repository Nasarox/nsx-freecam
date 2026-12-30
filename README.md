# nsx-freecam

*[English version](README.en.md)*

Caméra libre autour du personnage, pour les captures d'écran, pour les serveurs ArcaneMP (Hogwarts Legacy multijoueur).

`/freecam` (ou `/camlibre`, ou **F6**) détache la caméra. Le personnage reste figé à sa place, l'interface disparaît, et la caméra se déplace autour de lui, dans un périmètre limité, sans traverser les murs ni le sol.

## Installation

1. Copiez le dossier `nsx-freecam` dans le dossier `resources/` du serveur.
2. Redémarrez le serveur.
3. En jeu, tapez `/freecam` ou appuyez sur **F6**.

Aucun réglage n'est obligatoire. Les textes affichés en jeu sont en français.

## Dépendances

- ArcaneMP 1.20 avec HMP Foundations 0.18 : `hmp-core` (personnage choisi) et `hmp-ui` (notifications).
- `hmp-activities` (facultatif, fourni avec les Foundations) : refus pendant un duel.

## Touches

| Touche | Action |
|---|---|
| Z Q S D | Se déplacer dans l'axe du regard (W A S D sur un clavier QWERTY) |
| Souris | Regarder |
| Espace / Ctrl | Monter / descendre |
| Maj / Alt | Rapide / lent |
| Molette | Zoom (champ de vision de 20° à 110°) |
| A / E | Incliner l'image (Q / E sur un clavier QWERTY) |
| B | Flou de profondeur : f/1.4, f/2.8, f/5.6, puis sans flou (mise au point sur le personnage) |
| R | Réinitialiser l'objectif (zoom, inclinaison, flou) |
| H | Cacher ou remontrer l'aide (avant de prendre la capture) |
| Échap, F6 ou `/freecam` | Revenir au personnage (retour en douceur) |

Toutes ces touches se changent dans **Options > Contrôles > Caméra libre**, et l'aide affichée suit la disposition du clavier du joueur. L'aide des touches reste en bas de l'écran pendant toute la séance ; **H** la cache le temps de prendre la capture.

## Sécurité

- **Périmètre** : une sphère de 8 m autour du personnage. La caméra ralentit sur le dernier quart avant le bord.
- **Murs** : chaque déplacement est vérifié dans la collision du jeu. La caméra s'arrête à 35 cm d'un mur et glisse le long de lui.
- **Sol** : jamais dessous, toujours au moins 30 cm au-dessus.
- **Ouverture refusée**, avec une notification qui dit pourquoi :
  - sans personnage, à terre, en duel ;
  - blessé depuis moins de 15 s, ou dans les 10 s qui suivent une séance ;
  - en l'air, sur une monture ou un balai, dans l'eau, en mouvement ;
  - avec un menu ouvert.
- **Fermeture automatique** :
  - à la moindre blessure, ou si le personnage est à terre ;
  - si le personnage est déplacé (bousculé, téléporté) ;
  - si un écran du jeu s'ouvre ;
  - après 5 minutes, à la déconnexion et à l'arrêt de la ressource.
- Le personnage n'est **jamais invulnérable** pendant la séance : c'est la fermeture sur blessure qui le protège.
- Le serveur garde sa propre limite de durée, même si le client ne répond plus.

## Interface cachée

nsx-freecam cache lui-même le HUD du jeu et le chat, puis les rend à la sortie. Le menu pause du jeu reste fermé pendant la séance : Échap ne fait que quitter la caméra libre.

Les notifications `hmp-ui` restent visibles pendant la séance. Pour les cacher aussi, une autre ressource du serveur peut fournir l'export client `hideInterface(owner, on)` sous le nom `nsx-pause` : nsx-freecam passe alors par elle.

## Réglages : `data/nsx-freecam.json`

Tout est facultatif. Les valeurs par défaut :

```json
{
  "commands": ["freecam", "camlibre"],
  "key": "f6",
  "radius": 8,
  "maxMinutes": 5,
  "cooldownSeconds": 10,
  "combatSeconds": 15,
  "speed": 2.5,
  "boost": 2.5,
  "slow": 0.3,
  "wallMargin": 0.35,
  "floorClearance": 0.3,
  "fov": { "min": 20, "max": 110, "step": 5 },
  "roll": { "max": 45, "speed": 30 },
  "apertures": [1.4, 2.8, 5.6],
  "helpSeconds": 0,
  "leashMeters": 1.5
}
```

- Distances en mètres, vitesses en mètres par seconde, angles en degrés.
- `apertures: []` retire le flou de profondeur.
- `helpSeconds` : 0 laisse l'aide affichée ; sinon, elle s'efface au bout de ce nombre de secondes.
- `leashMeters` : distance dont le personnage peut bouger (glissade, bousculade) avant la fermeture.

## Exports

Serveur :

```js
const freecam = Imports.get("nsx-freecam");
freecam.isActive(player);        // true pendant une séance
freecam.stop(player, "staff");   // referme la caméra (« Le staff a refermé votre caméra libre. »)
```

Client : `Exports.get("nsx-freecam", "isActive")()`.

## Limites connues

- Le flou de profondeur passe par les réglages post-process d'Unreal (`DepthOfFieldFocalDistance`, `DepthOfFieldFstop`). Si le client les refuse, seule l'ouverture de l'objectif change.
- La détection de la monture et du balai n'est pas garantie. Les contrôles « en l'air » et « pieds au sol » prennent alors le relais.

## Licence

Le code de nsx-freecam est sous licence MIT : voir [LICENSE](LICENSE).

Les fichiers du dossier `dist/arcanum/` gardent leur propre licence :

- `tokens.css` vient des HMP Foundations (MafiaHub) : voir `dist/arcanum/LICENSE-MafiaHub.txt`.
- Les polices Cinzel et Spectral sont sous SIL Open Font License : voir `dist/arcanum/fonts/OFL-Cinzel.txt` et `OFL-Spectral.txt`.

Hogwarts Legacy et ses éléments appartiennent à leurs ayants droit. nsx-freecam est un projet de fan, sans lien avec eux ni avec l'équipe d'ArcaneMP.
