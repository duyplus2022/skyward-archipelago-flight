# Skyward Archipelago

[![make.fun bounty](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/duyplus2022/skyward-archipelago-flight/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/duyplus2022/skyward-archipelago-flight/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)

A chase-view flight game over a chain of floating sky islands. Thread the
golden rings to build your combo, weave between rock spires and storm cells,
grab repair stars to patch your hull, and ride the day from dawn to night as
the levels — and the wind — pick up.

## How to play

- **Steer:** arrow keys or WASD, or move the mouse / drag on touch — the plane
  follows your pointer.
- **Boost:** hold Shift. **Brake:** hold Space. **Pause:** P. **Mute:** M.
- Fly through a ring's center for 100 points, plus 25 per combo step; six
  rings raise the level (faster flight, denser hazards, new sky phase, wind
  gusts from level 3).
- Rock spires cost 18 hull, storm cells 10 and slow you down, island rock 14.
  A green repair star restores 22 hull. At 0 hull the flight ends — your best
  score is kept between sessions.
- The HUD shows score, rings and combo, a compass tape with heading, level
  and distance, hull integrity, airspeed, altitude and an artificial horizon,
  plus a marker guiding you to the next ring.
- Sound is synthesized live (engine hum, ring chimes, storm rumble); press M
  to mute. Your best score persists in the browser between sessions.

## Run it

The game is static files under `game/` — no build step, no network:

```sh
node serve.ts        # then open http://localhost:8080
```

or serve `game/` with any static HTTP server and open `game/index.html`.
Everything is drawn with Canvas 2D and all sound is synthesized with WebAudio;
there are no image or audio assets.

## Entry program

`main.ts` (Node 22) hands the game in: it copies `game/` and `screenshots/`
to `/output` (`MAKEFUN_OUTPUT_DIR` outside the grader) and writes
`/output/dossier.json` with the vendored make.fun library:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Screenshots in `screenshots/` are real renders of the game's own code, staged
with `?shot=start|play|end&seed=7` (see `shots.json`).

## License

MIT — see `LICENSE`.
