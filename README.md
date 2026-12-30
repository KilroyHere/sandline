# Sandline

A first-person shooter that runs in the browser: Source-style movement, spray patterns, fourteen weapons, rigid-body physics, bots and online multiplayer. Modes: free for all, team deathmatch, round-based elimination and bomb defusal with money and a buy menu (blue defends, orange attacks, everybody changes sides after round six; B to buy, R there buys what fits your money, hold E to plant or defuse). Maps: a desert town, a harbour, a railway depot and a hillside village.

![Watching a bot win a fight in team deathmatch](docs/fight.jpg)

| | |
|---|---|
| ![Through the sniper scope](docs/scope.jpg) | ![Planting the bomb](docs/bomb.jpg) |

![The main menu](docs/menu.jpg)

## Watch the bots

Press **Watch bots play** in the menu to see a match through the bots' eyes, with their gun, recoil, scope, health, money and radar. Click for the next bot, right click for the previous one. The bar at the bottom says what the bot is doing: on the move, holding an angle, hunting, fighting. Mode, number of bots and difficulty come from the menu, and one more bot takes your place. These matches run on your computer only.

In round modes, dying shows the same view through a living teammate's eyes.

## Console

Press the backtick key (left of 1) to open it, in the menu or in a match. `help` lists everything, Tab completes. Settings such as `sensitivity 1.5` or `cl_crosshairsize 4`, `say` and `status` work anywhere. `noclip`, `god`, `give awp`, `bot_add`, `bot_stop`, `sv_gravity`, `host_timescale` and the other cheats work only in **Practice vs bots**, never in a match with other people.

## Play with friends

```bash
npm install
```
```bash
npm start
```

Open the address it prints. Anyone on the same network can open the second address. Press **Play** to share the public match, or **Private match** for a code.
For play over the internet, run `server.js` on any Node host that supports WebSockets (set `PORT` if needed), served over https.

To let a friend in from this computer for an evening, install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) and run this next to `npm start`. It prints a public https address that works until you stop it.

```bash
cloudflared tunnel --url http://localhost:3000
```

The same `public/` folder also runs as a Claude artifact, where multiplayer uses the page's live room and needs no server.

## How it is put together

See `ARCHITECTURE.md` for module contracts. In short:

- `physics.js` runs movement at 128 ticks a second; drawing interpolates between ticks.
- Each player's browser owns its own player. The oldest player in the match also runs the bots and clock; if they leave or stall, the next one takes over.
- Shooters decide what they hit, victims apply the damage. This feels instant but trusts clients, so it suits playing with friends, not ranked play against cheaters.
- The static level is a single draw call with light baked by `npm run bake`. Run `npm run bake <id>` after changing `maps/<id>.js`, or without an id after changing `map.js`. How to add a map is described in `ARCHITECTURE.md`.
- `sim.js` adds ragdolls, props, dropped guns and shells with Rapier (WebAssembly). It is cosmetic and local to each player; if WebAssembly is blocked the game plays without it.
- `combat.js` handles penetration by material and thickness, and ricochets. The values are in `map.js`.
- Outside assets are listed in `CREDITS.md` and `public/snd/CREDITS.txt`; the rest is generated in code.

## Checks

```bash
npm test
```

## Working on it locally

Needs Node 20 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000 (or the address `npm start` prints). There is no build step: edit a file in `public/`, reload the page.
Add `?debug` to the address to get `window.__sandline` in the console. `ARCHITECTURE.md` describes the modules and the rules between them.

### Open questions

- Solved: on 120 Hz displays bullets could stop doing damage. A new bot could be drawn before its first tick, at a position
  that was not a number; its first spent cartridge then stopped the rigid-body engine (Rapier) for good. New bots now have a
  valid position from the first frame, and `sim.js` refuses such numbers. `test/refresh.test.mjs` plays at 60 to 240 Hz.
  If chat ever says "Body physics switched off", its text and the browser console show the new cause.
- Not yet checked by people: a match between two real players, sound by ear, Safari.
