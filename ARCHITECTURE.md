# Sandline: architecture and module contracts

Browser FPS with Counter-Strike-like movement and gunplay. Plain ES modules, no bundler, no TypeScript, no minifying.
three.js r180 is vendored: `import * as THREE from './vendor/three.module.min.js'`.
It must run (1) as static files inside a sandboxed iframe (no external hosts, no WebRTC, no service workers, no
alert/confirm/prompt, no downloads, localStorage may throw) and (2) from `server.js` on Node.

Target: 60-120 fps on a MacBook Pro (integrated GPU, Retina), first playable frame < 2 s, < 150 draw calls,
**zero per-frame allocations** in hot paths (reuse vectors, pools, ring buffers), nothing compiled mid-fight.

Conventions: units are inches (Hammer units), Y up, player origin is at the feet. yaw 0 looks along -Z, positive yaw turns
left (CCW from above, same as three.js rotation.y); pitch positive looks up. Radians in memory. Forward =
(-sin yaw * cos pitch, sin pitch, -cos yaw * cos pitch). Eye 64 standing, 46 crouched. Standing hull 32x32x72, crouched 54.
Colours in shaders are linear until a final shared tonemap + sRGB step. Art direction: sunlit desert town in late
afternoon: warm sandstone and cream plaster, terracotta, teal painted metal, clear teal-blue sky, soft haze. Crisp,
readable silhouettes. Original designs, no real brand logos, no Valve assets or names in the UI.

Existing (read them, do not change without telling the lead): `physics.js` (World.trace / clear / solidAt, step, newBody,
TICK 1/128), `map.js` (the kit all maps are built with: builders, buildGeometry, MAT, MATS, SUN), `maps/` (one module per level, see
"How to add a map"). `maps/<id>.baked.js` has LIGHT: base64 of 3 bytes
per vertex, linear = (b/255)^2*1.6 of ambient irradiance+bounce; LIGHTMAP: brightness of the same light every 5 to 8 inches,
packed, only valid for the chart layout LAYOUT that buildGeometry returns; NAV: [x,y,z,...neighbours]. Any change to a map's brushes,
decoration included, needs `npm run bake <id>` (about 25 s); without it the game still runs with plainer light. test/world.test.mjs pins down
what the rules read from the town: decoration may change freely, solid brushes and NAV only on purpose.
Lead owns: `weapons.js`, `combat.js`, `game.js`, `main.js`.

## Shared ids
Weapon index `W`: 0 AK-47, 1 M4, 2 AWP, 3 MP9, 4 Deagle, 5 USP, 6 Knife, 7 HE grenade, 8 flashbang, 9 smoke, 14 Nova, 15 Scout, 16 Glock, 17 Galil. 10 to 13 are shop items (vest, helmet, kit, health), so tables by weapon have holes: loop over `WEAPON_IDS` / `GUN_IDS` and ask `isPrimary`, `isPistol`, `isGun`, `isNade`, `slotOf` from weapons.js. A new gun needs a row in weapons.js and in every table that names `W.NOVA`.
Teams: 0 none (free for all), 1 blue, 2 orange. Flags bitfield: 1 ground, 2 duck, 4 walk, 8 reloading, 16 alive, 32 scoped, 64 spawn-protected.

## render.js + textures.js + effects.js  (agent: render)
```js
const R = createRenderer(canvas, world, onProgress) // async; builds everything, precompiles shaders
R.scene, R.camera           // world scene, PerspectiveCamera
R.viewScene, R.viewCamera   // first-person weapon scene, drawn first in its own slice of the depth range
R.actorMaterial             // one shared ShaderMaterial for players, guns, arms, props. Geometry attributes: position, normal,
                            // color (vec3, linear albedo), gloss (float 0..1). Uniform per-object values via onBeforeRender-safe
                            // mechanism: mesh.userData.light = {sun:0..1, r,g,b} (shared object, ambient), mesh.userData.tint, .fade (0..1)
R.sampleLight(x,y,z,out)    // cheap: nearest baked ambient + sun visibility ray; out = {sun,r,g,b}. Lead calls it a few times/s per actor
R.setFov(deg)  R.setQuality('auto'|'low'|'medium'|'high')  R.resize()
R.render(dt)                // world, then viewScene. Drives dynamic resolution in 'auto'
R.stats                     // {fps, ms, scale, calls, tris}
R.fx.tracer(x0,y0,z0,x1,y1,z1)  R.fx.impact(x,y,z,nx,ny,nz,matIndex)  R.fx.blood(x,y,z,dx,dy,dz)
R.fx.muzzle(x,y,z,dx,dy,dz)  R.fx.explosion(x,y,z)  R.fx.shell(x,y,z,vx,vy,vz)  R.fx.dust(x,y,z)  R.fx.clear()  R.fx.update(dt)
```
## models.js  (agent: models)
```js
gunGeometry(w)   // cached {body, mag|null, bolt|null: BufferGeometry, muzzle:[x,y,z], eject:[x,y,z], gripL:[x,y,z], gripR:[x,y,z]}
                 // origin at the right-hand grip, barrel along -Z, real-world size in inches; attributes as actorMaterial needs
new ViewModel(R.viewScene, R.actorMaterial)
  .light           // object given to all its meshes as userData.light
  .equip(w)  .fire()  .reload(seconds)  .cancelReload()  .inspect()  .melee(heavy)  .throwNade()  .setVisible(b)
  .update(dt, {speed, ground, vy, lookDX, lookDY, duck, reloading, scoped, recoilP, recoilY}) // procedural bob, sway, kick, land dip, draw, reload
  .muzzleWorld(camera, outVec3) // where tracers/muzzle flash should start in world space
new PlayerModel(material) // third person soldier, 72 units tall, feet at origin, readable blue/orange/neutral kit, holds gunGeometry
  .root (Object3D)  .light  .setTeam(t)  .setWeapon(w)
  .update(dt, {x,y,z,yaw,pitch,vx,vz,ground,duckAmt,reloading,alive,protect}) // legs blend by velocity direction, aim follows pitch
  .fire()  .die(dirX,dirZ,headshot)  .reset()  .muzzleWorld(outVec3)  .dispose()
```
Hitboxes (`hitbox.js`): 18 capsules on the bones, sized to the mesh and moved with the pose each frame (`e.hull = model.hull()`), tested where the
body is drawn. Parts: 0 head and neck, 1 chest, arms and hands, 2 stomach, 3 legs. Without a model a standing or crouched rest pose stands in, so a
hit never needs graphics. Change the body or its rest pose and `test/hitbox.test.mjs` says whether the capsules still fit.

## audio.js  (agent: audio). All sound synthesised at load, no files.
```js
const A = createAudio()     // AudioContext made/resumed in A.unlock() from a click; every call is safe before that
A.unlock()  A.setVolume(0..1)  A.listener(x,y,z,yaw,pitch)
A.shot(w, x,y,z, own)  A.step(matIndex, x,y,z, own, loud)  A.land(x,y,z,own,speed)  A.jump(x,y,z,own)
A.play(name, {x,y,z,gain})  // names: draw, dry, magout, magin, bolt, scope, hit, headshot, kill, hurt, knife, knifehit, pin, bounce, explosion, impact, spawn, tick, win, lose, click, hover, chat, respawn
A.ambient(on)               // faint wind bed
```
## net.js + /server.js  (agent: net)
Every client owns its player and broadcasts one absolute JSON object ~30 times a second; the platform/relay shares latest value only.
Transports, same interface: `claude` room capability, WebSocket relay, BroadcastChannel (same-browser tabs), offline.
```js
const net = await connect({ name })   // picks: ?ws / same-origin server if served by server.js, else window.claude room, else BroadcastChannel; never throws
net.kind  // 'room' | 'ws' | 'local' | 'offline'
net.lobby(cb)                         // cb([{code, players}]) list of matches people are in, live
await net.join(code)  net.leave()     // code: ^[a-z0-9]{1,12}$
net.id                                // my id in this session (string <= 24 chars)
net.send(obj)                         // absolute state, <= 4 KiB JSON; coalesced to 30/s, latest wins
net.onState = (id, obj, recvTimeMs) => {}   // also must fire (via timers) when the tab is hidden
net.onLeave = id => {}   net.onStatus = s => {} // 'connected' | 'reconnecting' | 'closed'
net.peers()                           // ids currently present, not including me
```
## bots.js  (agent: bots)
```js
class Nav { constructor(NAV); nearest(x,y,z); path(from,to,outArray); random(rng) }   // A*, no allocations per query beyond out
class BotBrain { constructor(nav, world, difficulty /*0..3*/, seed); reset(); hear(x,y,z, loud); hurt(fromX,fromY,fromZ) }
  .think(me, enemies, dt, now) -> cmd  // called every 1/64 s; me: {body (physics body), yaw, pitch, weapon, ammo, reloading, hp}
  // enemies: array of {id, x,y,z, vx,vz, eye, alive, protect}; returns reused {f,s,yaw,pitch,jump,duck,walk,fire,reload,scope,weapon,max,autoHop}
```
Bots use the very same `step()` and weapon code as players. They must look human: reaction time, turn-rate limits with smoothing,
aim error that converges, burst fire and counter-strafe before shooting, pre-aim corners, never see through walls or shoot instantly.

## ui.js + index.html + style.css  (agent: ui)
HTML/CSS HUD and menus over the canvas. `const ui = createUI(handlers)`; text from other players is always textContent.
```js
handlers: { onPlay({mode:'quick'|'practice'|'create'|'join', code, name, gameMode:'ffa'|'tdm', bots:0..9, difficulty:0..3}),
  onResume(), onLeave(), onLoadout({primary, secondary}), onSettings(settings), onChat(text) , onHover(), onClick() }
ui.settings // {name, sens, zoomSens, fov, volume, quality, crosshair:{color,size,gap,thick,dot,dynamic}, autoHop, invertY, showFps, minimap}, persisted, safe if storage throws
ui.loading(fraction, label)  ui.show('menu'|'game'|'paused'|'none')  ui.setLobby(list, kind)  ui.setStatus(text)
ui.hud({hp, armor, ammo, reserve, weapon, slots:[ids], nades, time, scoreA, scoreB, teamMode, limit, fps, ping, spread /*px*/, scoped, alive, protect, reloadFrac})
  // called every frame: MUST diff and touch the DOM only on change
ui.hitmarker(head, kill)  ui.damageFrom(angleRad /*0 = front, + = right*/, amount)  ui.kill({killer, victim, weapon, head, mine, teamK, teamV})
ui.scoreboard(visible, rows[{name,kills,deaths,team,me,bot,ping}], info)  ui.death({by, weapon, hpLeft, respawnIn})  ui.banner(title, sub, ms)
ui.chatLine(name, text, team)  ui.openChat()  ui.loadout(open)  ui.isTyping()  ui.crosshairPreview handled internally
ui.radar(canvasDraw)      // ui owns a 2D canvas; ui.drawRadar(px,pz,yaw, dots[{x,z,team,enemy}]) at <=20 Hz over a map image pre-rendered from the map given to ui.setMap(map)
ui.canvas                 // the <canvas id="view"> element
```

# Phase 2: physical realism
User direction: keep the current look (sunlit, clean, not flashy); make physics and lifelikeness as real as possible; make people and guns more lifelike.
Budget unchanged: smooth on a MacBook Pro; the whole secondary simulation <= 1.5 ms a frame; nothing compiled or uploaded mid-fight.
Gameplay stays deterministic and separate: `physics.js` movement and `combat.js` hits never depend on the secondary simulation. Hits do follow the animated pose, flinch included: what you see is what you hit.

## sim.js (agent: sim). Rapier 3D (wasm, vendored in js/vendor), cosmetic, local to each client
```js
const S = await createSim({ R, brushes, onSound })  // resolves null if wasm is blocked or fails; the game then behaves as in phase 1
S.step(dt)                      // fixed 60 Hz inside, interpolated output; sleeping bodies cost nothing
S.players(list)                 // each frame: entities {rx,ry,rz,duckAmt,alive,vx,vz}; kinematic capsules that nudge props, lamps and corpses
S.ragdoll(model, { vx,vy,vz, dx,dy,dz, part /*0 head,1 chest,2 stomach,3 legs*/, x,y,z /*hit point*/, power, blast })  // takes over model until S.release(model)
S.release(model)
S.bullet(ox,oy,oz, dx,dy,dz, dist, power)  // pushes / breaks props, lamps, corpses along a segment already resolved by combat.js
S.blast(x,y,z, radius, power)
S.dropGun(w, x,y,z, yaw,pitch, vx,vy,vz)  S.dropMag(w, x,y,z, vx,vy,vz)  S.shell(w, x,y,z, vx,vy,vz)   // pooled
S.reset()                       // new match: props back in place
onSound(name, x,y,z, speed)     // shell_stone shell_sand shell_wood shell_metal gundrop magdrop bodyfall prop_wood prop_metal prop_ceramic prop_cardboard glass_break pot_break lamp
```
## models/* v2 (agent: models). Same public API, plus
Soldier mesh: `node tools/soldier/kit.mjs` dresses the baked body in `tools/soldier/base-data.js` and writes `soldier-data.js`; `tools/soldier/view.html` shows it.
One SkinnedMesh per soldier (gun may be a second mesh). `model.bones` = {pelvis, spine, chest, neck, head, upperArmL, foreArmL, handL, upperArmR, foreArmR, handR, thighL, shinL, footL, thighR, shinR, footR} (THREE.Bone).
Every bone's local -Y axis points toward its child joint in bind pose (pelvis/spine/chest/neck/head: +Y toward the child; feet: -Z toward the toes).
`model.ragdollParts` = [{bone, parent /*part bone name|null*/, shape:'capsule'|'box', half:[x,y,z] | radius,halfLen, offset:[x,y,z] /*shape centre in bone space*/, mass, limits:{...}}], 11 to 13 parts; unlisted bones keep their local pose.
`model.setRagdoll(on)`; while on, `update()` leaves bones alone and sim.js writes `model.setBoneWorld(name, px,py,pz, qx,qy,qz,qw)` for each part, then `model.commitBones()`.
`model.hit(part, dx,dz, power)` additive flinch of the struck region, 150-300 ms. `model.groundAt = (x,y,z) => height` optional foot planting callback.
## render.js actor shader: owned by models agent in phase 2. Must support USE_SKINNING and USE_INSTANCING (instanceMatrix, optional instanceColor) in actorMaterial, all precompiled.
## audio.js additions (agent: audio): every onSound name above, plus ricochet, flesh, impact_stone impact_sand impact_wood impact_metal impact_cloth, bullet_crack (near miss), breath of silence rules unchanged.
Mix: `bus` (own sounds, all gunfire, blasts) goes through the limiter. `infoBus` (sounds with `info`, made by somebody else: steps, reloads, landings, voices, the bomb) goes past it, so your own fire never pushes them down; keep new give-away sounds on it. `uiBus` is feedback.
`A.draw(w)` own gun comes up. `A.land(..., occ, mat)` adds the floor. `A.step(..., loud = false)`: a walk, heard faintly by yourself and by nobody else. `reloadCues(w, sec)` and `BOLT_AT` hold the moments of the animations in viewmodel.js: change them together. Every map calls `A.setSpace(0..1)` for its own covered places.
## Lead: combat.js/weapons.js (materials, penetration, ricochet), physics.js (solid players), game.js/main.js integration.

# Phase 3: tactics
Weapon ids: 8 flashbang, 9 smoke grenade (`nade: true` like 7). Slots: [primary, secondary, 6, 7, 8, 9]; keys 4 HE, 5 flash, 6 smoke, G cycles grenades. One of each per life.

Guns on the floor (`drops.js`): X throws the primary, the dead leave their best gun, walking over one with no primary takes it, E swaps. The owner of a player sends `drop` / `take`, the host keeps the list (state field `d`), checks reach and, in bomb defusal, ownership, and answers `got`. Resting places come from the map alone, never from `sim.js`.
Match mode: 0 free for all, 1 team deathmatch, 2 elimination (teams, one life per round, 100 s rounds, first to 7 rounds, 5 s freeze between rounds, spectate teammates when dead). UI gameMode id: 'elim'.
Match mode 3, bomb defusal (gameMode 'bomb'): `rounds.js` holds the rules alone (sides, money, shop, bomb, round end; no drawing, sound or network), `bomb.js` joins them to Game,
`squad.js` plans for the bots (attackers gather, throw, go in together; defenders share the sites, answer noise and sightings; a person near the bomb or a gun has the first word) and hands each a job: place, view, what to do, what to throw; `teamPlan` in `rounds.js` decides whether a side buys or saves; `bombview.js` and `bombui.js` draw. The host decides everything; clients send a "use" flag and buy requests. State messages carry `k` (bomb) and `q` (purses) so any client can take over as host.
- `world.smokes`: array of {x,y,z,r,density 0..1} maintained by lead. `smokeBlocks(world, ax,ay,az, bx,by,bz)` in combat.js returns true when the segment is hidden.
- effects.js: `R.fx.smoke(id, x,y,z)` starts a cloud radius 145 that blooms in ~1 s, holds until 15 s, clears by 18 s; opaque enough to hide a player at any quality, soft, sunlit on one side, drifting slowly, no hard edges against walls, camera inside = near-uniform grey; `R.fx.smokeClear()`. `R.fx.flash(x,y,z)` tiny bright pop + thin smoke.
- ui.js: `hud.blind` 0..1 (white overlay, opacity only), `hud.names` array of {name,x,y (screen px),hp,visible} reused each frame, max 8, `hud.mode`, `hud.round`, `hud.freeze` seconds, `hud.aliveA/aliveB`, `hud.spectating` name or ''. Slots up to 6 with counts from `hud.counts[weaponId]`.
- bots.js: `me.world.smokes` respected for vision; `me.blind` 0..1 seconds-scaled; brain may output `cmd.weapon` 7/8/9 with `cmd.fire` to throw, `me.nades` = {7:n,8:n,9:n}.
- models: grenades 8 and 9 need gunGeometry variants (body recolour/reshape is fine).
- game.js: `game.eyes` is whoever the picture is drawn from: `me` while alive, otherwise `game.spec`. Looks and sound that belong to the first person (gun, recoil, scope, hit marks, radar, own footsteps) test `e === this.eyes`; rules never do. `start({ watch: true })` makes `me` a bare camera that is not in `game.list`.

# Maps
`loadMap(id)` in `maps/index.js` imports a map's two files the first time somebody plays there and returns `map` = the module's default export plus `id, key, name, line, baked`.
`world.load(map.build(), map)` swaps the level in place and everything else reads `world.map`: spawns, sites, bot plans, indoor zones (reverb), loose things, menu shots. `openMap` in main.js does a whole
switch behind the loading screen: rigid bodies freed, `R.setMap()` frees the old buffers, builds the new ones. Textures and shaders are shared and stay. Geometry count and memory are the same after any number of switches.
One match, one map: the host's state carries `w` (the id; missing means 'town'). A newcomer compares, loads that map and only then spawns; a client that finds its host on another map follows, at most every 10 s.
States from a peer on another map are ignored; an id that is not on the list is never loaded, and a match on one is refused with a message. Public matches: one per map and mode (`publicCode`), so Play finds people who picked the same.

## How to add a map
1. Copy `maps/harbour.js` to `maps/<id>.js`, add a line to MAPS in `maps/index.js` (id: lower case letters; key: a letter nobody else has; line: under 60 characters, one line in the menu) and lay it out.
2. `npm run bake <id>`. It prints the walkable grid: `#` wall, `.` ground, `+` higher ground, `?` ground that is cut off from the rest: roofs and crates, or a mistake. Again after every change, decoration too. `npm run bake <id|all> nav` renews only the bots' graph and leaves the light data as it is, byte for byte.
3. `node --test test/maps.test.mjs`. It takes every map on the list: fresh bake, connected graph, plan places on the ground, spawns, blind runners, bot matches, budget. Its messages name the spot.
4. Look at it: `?debug` in the address gives `__sandline`; in the menu, `__sandline.game.world.map.shots = [[x, y, z, x, y, z, lookX, lookY, lookZ]]` holds the camera anywhere. Then watch the bots play it.

What the module exports, units are inches, +x east, +z south, y up, floor at 0:
- `bounds {x, z}`: half sizes, multiples of 64, at most 1920 (positions in messages end at 2000). Nobody can leave: close every edge with houses, or with `fence()` where the view stays open: it stops people, not bullets, grenades or eyes.
- `build()` returns the brushes, made with `builders()`: `box house crate barrel round ramp stairs awning gate floor block`, `deco` (drawn, not solid), `unseen` (solid, not drawn). The order of the calls decides the bake, so no Math.random.
- `spawns [west, east]`: rectangles for the attackers and the defenders, `y` if raised. At least 16 free grid places each, no line of sight between them.
- `sites [A, B]`: `{name, x0, z0, x1, z1, y}`, on the defenders' half: they should have about half the attackers' way (town: 1100 against 2700).
- `poi [x, y, z, weight, 1 = long view]`: where bots like to be in the modes without a bomb. `plan`: their places in bomb defusal, described at the top of `squad.js`. Coordinates near a grid point; [x, z, look x, look z, y].
- `lamps`, `palms`, `bunting`, `places` (loose things, kinds as in `sim.js`, `from`: height to drop from), `indoor` rectangles, `shots` for the menu, `open`: a clear spot 600 wide where shaders are warmed up.
- `skyline(kit)`: what stands beyond the walls. `ring({free})` fills the horizon with houses except where free(x, z) says so. `water {y, x0, z0, x1, z1}`: open sea from z0 southwards, or leave it out.
- `tiers [0, 72, 144]`: only for a map on several levels, their heights, lowest first. The bake then looks for ground on each of them and the radar shades them; `y` in spawns, sites, poi and plan is such a height.
- `shafts [corner, edge, other edge, y of the floor]` (x, y, z each): an opening the sun falls in by; draws dust in the light and a glow on the floor. `ways [x0, z0, x1, z1, 'path' | 'ruts', y]`: worn tracks. Both optional and for show only.
- `decor.js` dresses the walls when a map is loaded, from `B.walls` (what `house()` notes down: side, plane, extent, windows): downpipes, shut doors, balconies, washing, cables, posters, signs, stains, weeds, stones, leaves. Never in the rules or the bake. What is fixed goes into the wall chunks (`chunked()`, culled with them), what hangs or grows into the leaf mesh; marks are one more mesh (multiplied, grey = neutral), shafts another. The leaf mesh is lit per corner and drawn in two parts, whole and cut out, each only from the first strip in view to the last (`inView`).
- Wood with a tint of 1.4, 1.6 or 1.8 is painted (PAINT in `render.js`). Layer 17 is `bark`. `normal.w` in the leaf mesh says how a triangle is cut (CUT in `trees.js`).
- `trees ['olive' | 'cypress', x, y, z, size]`: crown and bark, see `trees.js`; put a `round()` trunk of radius 8 under an olive, 12 inside a cypress. `gable()` in `builders()` is a tiled roof, for show.
Limits of the grid the bots walk on (64 units): several floors may lie over each other (a bridge) when the upper one can be walked onto and off again; floors up to 100 high, or up to the last tier; doors and gaps at least 96 wide; steps 16 high. Leave no pit deeper than a jump (about 56, crouched 64) without a way out.
What makes it fair: three lanes and a connector between each pair, sightlines broken before 2500, cover at every plant place, two ways into a site. The bots' result in the test is a rough guide, 40 to 60 % for the attackers is good.
