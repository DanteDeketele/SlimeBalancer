# SlimeBalancer web game

A browser port of the Unity SlimeBalancer project, so it runs without Unity and can
be played from the SlimeBalancer Duo site (Games tab). The four Unity games with the same
rules and the original art and audio, plus three web-only games (Slime Spread, Goo Marble Run, Slime Surf):

| Game | How to play (same as Unity) |
| --- | --- |
| **Slime Ski** | Steer left and right through the flag gates (+10). Every 50 points it gets faster. Hit a tree or snowman and it's over. Start speed 3 / 5 / 7 by difficulty. |
| **Tilt It** | Coloured slimes drop on a 6x6 board. Tilt it (up to 27°) so each slime rolls into the pipe of its colour (+10). Wrong pipe ends the game. A new slime every 7 / 5 / 3 s. |
| **Snake** | Move cell by cell on a 22x12 field, only sideways turns. Touch slimes to add them to your tail (+10, a bit faster). Wall or own tail ends it. 3 / 2 / 1 slimes on the field. |
| **Balancequest** | Keep the slime on the 10x10 board (tilts up to 18°). +10 every 5 s. Small / medium / big slime by difficulty. |
| **Slime Spread** (new) | Territory game. Your slime glides towards where you tilt. Leave your puddle and you drag a goo trail; get back home and the trail plus everything it closes in becomes yours. Touch another slime's trail and it bursts; touch your own and you burst. The edge is safe, you slide along it. 2-minute round, score = % of the field you own. Against 1 / 2 / 3 rival slimes by difficulty. |
| **Goo Marble Run** (new) | Tilt the maze (up to 11°) so the slime blob rolls to the green drain before the timer runs out. Each level is a bigger maze (generated from the level number, so it's the same every time). From level 3, goo pits sit beside the path: fall in and you go back one cell and lose 3 s. Golden drops in dead ends are +10. Clearing a level gives 50 + 2 per second left. Time per level: 3.2 / 2.5 / 1.9 s per path cell + 8 s by difficulty. |
| **Slime Surf** (new) | Ride an endless goo sea. Tilt left/right to steer between rocks, buoys and jellies, tilt forward to pump (faster), back to brake. 3 hearts; a hit costs one and slows you down. 1 point per 5 m, golden drops +10. Starts at 10 / 12 / 14 m/s by difficulty and keeps speeding up. |

Menus follow the Unity scenes: game carousel with high scores, info screen with the
tutorial video, a loading poster and 3-2-1-GO countdown, game over with *Opnieuw spelen*
and *Terug naar menu*, and settings (difficulty, volume 0-5, music on/off, clear high
scores, plus a new *Kantelrichting* switch to flip forward/back tilt).

## Controls

- **Dock / pucks:** the dock is one HID gamepad and each puck's tilt is a stick
  (full deflection at 15°). The game reads every stick, D-pad and face button of every
  connected gamepad and uses whichever is pushed furthest, so any paired puck can play.
  Tilt left/right to move through menus, tilt towards you to confirm, away from you to go back.
- **Keyboard:** arrow keys or WASD. Enter or Space confirms, Escape goes back.
- **Mouse:** click cards and buttons in the menus.

The board LED strip feedback from the Unity build is shown as a coloured glow around the screen.

## Kiosk mode

The SlimeBalancer Duo site has a kiosk page (`/kiosk/`) for open days. It loads the game as
`index.html?game=<id>&players=1|2&difficulty=easy|medium|hard&kiosk=<token>`. With `kiosk`
the game starts straight away, shows no buttons on the Game Over screen and reports to the
kiosk page with `postMessage` (`{ source: "slimebalancer-game", kiosk: <token>, type }`):

| type | When |
| --- | --- |
| `ready` | The page has loaded. |
| `started` | The countdown is over and the round runs. |
| `activity` | A player's tilt changed in the last quarter second (sent at most 4 times a second). |
| `gameOver` | The round ended: `game`, `players`, `mode`, `score`, `scores`, `winner`. |

The kiosk page decides what comes next (result screen, back to its attract loop).

## 2 players (local only)

Tilt up on the main menu (or press Escape / click *Spelers*) to switch between 1 and 2
players. Both players sit at the same screen; nothing goes over the network.

- **Player 1:** first puck (dock left stick), D-pad, WASD.
- **Player 2:** second puck (dock right stick), face buttons, a second gamepad, arrow keys.

| Game | 2-player mode |
| --- | --- |
| Skie | Race, split screen. The last skier standing wins. |
| Tilt It | Together on one board: player 1 tilts left/right, player 2 forward/back. |
| Snake | Duel, slither.io style: the snakes glide freely and turn towards the tilt. Eat drops to grow; hit the wall or the other snake and the other player wins. |
| Balancequest | Together on one board, like Tilt It. |
| Slime Spread | Duel on one field, no rivals. Burst the other slime by touching its trail, or own the most of the field after 2 minutes. If both heads bump, whoever is out on a trail bursts. |
| Goo Marble Run | Together on one maze, like Tilt It: player 1 tilts left/right, player 2 forward/back. |
| Slime Surf | Split-screen race on the same sea. A hit is a wipe-out that slows you down, a golden drop is a short boost. First over the finish (600 / 800 / 1000 m) wins. |

The site can pass the puck colours with `?colors=e53935,2a9df4`; otherwise player 1 is
teal and player 2 orange.

## Run locally

It is plain static files (ES modules, no build step). Serve the folder and open it:

```
cd WebGame
python3 -m http.server 8080
# http://localhost:8080
```

Handy URL options: `?game=skie|Tilt_It|Snake|BalanceQuest|Spread|Marble|Surf` jumps straight into a game,
`&players=2` starts it in 2-player mode,
`&fast` skips the loading poster (used for automated checks), for Slime Spread, Goo Marble Run and Slime Surf
`&demo` lets the players play themselves (used to record the info videos), and for Goo Marble Run
`&level=N` starts at level N.

## Publish on the SlimeBalancer Duo site

```
./build-zip.sh 1.1.0      # writes dist/slimebalancer-web-1.1.0.zip
```

Then on the site: **Admin → Firmware updates → Publish a new release**, Type *Web game ZIP*,
version `1.1.0`, pick the ZIP. It shows up under **Games** and runs in the full-screen
player. Hosting stays on the free Static Web App and the existing storage account; the
ZIP is about 11 MB.

## Code map

- `js/main.js` — screens and flow (Unity GameManager, MainMenuUI, InfoUI, CountdownUI, EndSceneUI, SettingsUI)
- `js/input.js` — gamepad + keyboard (Unity InputManager: 0.85 press / 0.5 release thresholds)
- `js/duo.js` — 2-player helpers (coloured board edges for co-op)
- `js/games/snakeio.js` — the 2-player Snake duel (free steering)
- `js/games/spread.js` — Slime Spread (grid territory, flood-fill capture, rival slime AI)
- `js/games/marble.js` — Goo Marble Run (seeded maze generator, 2D rolling-ball physics on the tilted board)
- `js/games/surf.js` — Slime Surf (wave mesh in world space, obstacle rows, split-screen race)
- `js/audio.js` — music and effects (Unity SoundManager)
- `js/physics.js` — spheres rolling on a tilting board (stands in for Unity's rigidbodies)
- `js/slime.js` — slime material (after SlimeShader: fresnel side colour + wobble)
- `js/games/*.js` — one file per game
- `js/vendor/` — three.js 0.170.0 (MIT) with FBXLoader, to load the Unity tree and carrot models

Assets in `assets/` are copied from `SlimeBalancer/Assets`, resized or re-encoded to keep the download small.
