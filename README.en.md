# nsx-freecam

*[Version française](README.md)*

A free camera around your character, for screenshots, for ArcaneMP servers (Hogwarts Legacy multiplayer).

`/freecam` (or `/camlibre`, or **F6**) detaches the camera. The character stays frozen in place, the interface disappears, and the camera moves around them within a limited area, without going through walls or the ground.

## Installation

1. Copy the `nsx-freecam` folder into the server's `resources/` folder.
2. Restart the server.
3. In game, type `/freecam` or press **F6**.

No setup is required. In-game text is in French.

## Requirements

- ArcaneMP 1.20 with HMP Foundations 0.18: `hmp-core` (selected character) and `hmp-ui` (notifications).
- `hmp-activities` (optional, ships with the Foundations): refuses the camera during a duel.

## Keys

| Key | Action |
|---|---|
| W A S D | Move where you look (Z Q S D on an AZERTY keyboard) |
| Mouse | Look around |
| Space / Ctrl | Up / down |
| Shift / Alt | Fast / slow |
| Mouse wheel | Zoom (field of view from 20° to 110°) |
| Q / E | Tilt the picture (A / E on an AZERTY keyboard) |
| B | Depth of field: f/1.4, f/2.8, f/5.6, then none (focus on the character) |
| R | Reset the lens (zoom, tilt, depth of field) |
| H | Hide or show the key help (before taking the screenshot) |
| Escape, F6 or `/freecam` | Back to the character (smooth return) |

All keys can be changed in **Options > Controls > Caméra libre**, and the on-screen help follows the player's keyboard layout. The key help stays at the bottom of the screen for the whole session; **H** hides it while you take the screenshot.

## Safety

- **Area**: an 8 m sphere around the character. The camera slows down over the last quarter before the edge.
- **Walls**: every move is checked against the game's collision. The camera stops 35 cm from a wall and slides along it.
- **Ground**: never below it, always at least 30 cm above.
- **Opening is refused**, with a notification that says why:
  - without a character, while downed, during a duel;
  - when hurt in the last 15 s, or within 10 s of the previous session;
  - in the air, on a mount or a broom, in water, while moving;
  - with a menu open.
- **Automatic close**:
  - on any damage, or if the character is downed;
  - if the character is moved (pushed, teleported);
  - if a game screen opens;
  - after 5 minutes, on disconnect and when the resource stops.
- The character is **never invulnerable** during a session: closing on damage is what protects them.
- The server keeps its own time limit, even if the client stops responding.

## Hidden interface

nsx-freecam hides the game HUD and the chat itself, and brings them back on exit. The game's pause menu stays closed during the session: Escape only leaves the free camera.

`hmp-ui` notifications stay visible during the session. To hide them too, another resource on the server can provide the client export `hideInterface(owner, on)` under the name `nsx-pause`; nsx-freecam then goes through it.

## Settings: `data/nsx-freecam.json`

Everything is optional. The defaults:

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

- Distances in metres, speeds in metres per second, angles in degrees.
- `apertures: []` removes depth of field.
- `helpSeconds`: 0 keeps the help on screen; otherwise it fades out after that many seconds.
- `leashMeters`: how far the character may move (sliding, being pushed) before the camera closes.

## Exports

Server:

```js
const freecam = Imports.get("nsx-freecam");
freecam.isActive(player);        // true during a session
freecam.stop(player, "staff");   // closes the camera ("Le staff a refermé votre caméra libre.")
```

Client: `Exports.get("nsx-freecam", "isActive")()`.

## Known limits

- Depth of field uses Unreal's post-process settings (`DepthOfFieldFocalDistance`, `DepthOfFieldFstop`). If the client refuses them, only the lens aperture changes.
- Mount and broom detection is not guaranteed. The "in the air" and "feet on the ground" checks then take over.

## License

The nsx-freecam code is under the MIT license: see [LICENSE](LICENSE).

Files in the `dist/arcanum/` folder keep their own license:

- `tokens.css` comes from the HMP Foundations (MafiaHub): see `dist/arcanum/LICENSE-MafiaHub.txt`.
- The Cinzel and Spectral fonts are under the SIL Open Font License: see `dist/arcanum/fonts/OFL-Cinzel.txt` and `OFL-Spectral.txt`.

Hogwarts Legacy and its content belong to their respective owners. nsx-freecam is a fan project, not affiliated with them or with the ArcaneMP team.
