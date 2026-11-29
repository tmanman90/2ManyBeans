# Leaves Coffee Roasters pour over (2026-11-28)

Sources:

- Tal's two 4K phone videos from the Leaves Coffee Roasters bar in Tokyo, 2026-11-28. Brew A is 96 s and starts mid-bloom. Brew B is 141 s, filmed about 3 minutes later as a wide shot from setup to the pull. None of the media is in this repo.
- **Leaves' own routine.** Acaia's video of Yasuo Ishii's Japan Brewers Cup 2025 routine (2nd place) shows every number on screen ([YouTube](https://www.youtube.com/watch?v=u7h58iudp-0)):
  - 13.0g coffee to 180.0g water (1:13.8). The coffee was Lost Origin Finca Maya, Panama Geisha, natural.
  - First pour: 35g at 95°C.
  - Second pour: starts at 0:25, 65g at 95°C.
  - Third pour: starts at 0:45, 80g at 78°C.
  - When the beverage reaches the target weight, the "LEAVES Drip Lock" on the Acaia Keystone stand stops the flow. The beverage is 125.0g and the total time is 1:30.
- **Other published notes:**
  - Origami's press release says the Pinn dripper was co-developed with Leaves (55°, 6 cm tall, 10 ribs, 28 mm hole, porcelain) and is designed for a 1:30 brew ([PR TIMES](https://prtimes.jp/main/html/rd/p/000000033.000036122.html)).
  - A Rocket Coffee note gives a Leaves Pinn recipe: 12g, 90°C, 1:15, pours of 25-30g at 0:00, to 100g at 0:30 and to 180g at 0:55, done at 1:30 before it drains. For the competition version it lists a 500-800 micron grind and a cooler last pour ([note.com](https://note.com/rocketcoffee1935/n/nd88e98f5a4d4)).

## What the bar videos show

Frames were read at 1 fps for both clips, and at 4 to 30 fps around each pour and each kettle change.

### Two kettles

Two black gooseneck kettles stand side by side next to the brewers. In brew B he takes them in this order:

- the left one at 0:00 for the bloom;
- the right one at 0:12 for the middle pours;
- the left one again at 0:43 for the last pours.

Each time, he sets one kettle down and lifts the other. Between the last two pours he keeps the kettle in his hand. The temperatures cannot be read from the videos.

### Pour path

In brew A the spout tip is visible. We tracked the kettle's left edge against the stand post, frame by frame at 30 fps. While he pours, the kettle swings in a regular cycle about every 0.85 s. Before each pour, while the kettle only hovers, it is steady.

The swing is about 45 to 60 px at 4K. The dripper rim is about 245 px wide, so the circles are about 2 to 3 cm across, near the center. That is about 7 to 8 circles in each of the last two pours. The bloom shows the same cycle.

The spout sits just above the rim, close to the slurry. There is no stir and no swirl.

An earlier version of this note (PR 60) said "center only, no circles." That was wrong: a still-looking spout seen from the front hid the circles until it was measured against a fixed object.

### Timeline

Times are seconds from first water. Brew A's clip starts mid-bloom, so it is lined up on its second pour (+2 s).

| Phase | Brew A | Brew B | Kettle (brew B) |
|---|---|---|---|
| Bloom | ends 0:09 | 0:00 to 0:09 | left |
| Middle pours | three short pours, about 0:19, 0:26, 0:35 | 0:16 to 0:41 | right |
| Last pours | 0:49 to 0:57, then 1:04 to 1:11 | 0:48 to 0:56, then 0:59 to 1:13 | left |
| Pull | 1:34 | about 1:44 | |

He smells the bed after the third pour and twice during drawdown. He lifts the dripper onto a steel cup while it is still dripping.

### How the bar brew compares with Leaves' routine

Two things match the routine:

- Both start the last phase at about 0:45 from a different kettle than the middle pours.
- Both stop the brew early, at about 1:30 to 1:45.

Three things differ:

- The bar splits the middle and last phases into several short pours.
- At the bar the bloom came from the same kettle as the last pours. The routine pours the bloom at 95°C, the same temperature as the second pour.
- The bar dose and temperatures are unknown.

## What the app does (`leaves-two-kettle`)

The app follows Leaves' published routine and takes the pour path from the videos.

- **Dose and water:** 12g to 180g on the V60 02. The app's V60 ratio floor is 1:15, so it uses Leaves' everyday 12g instead of the 13g used on stage. The water and every pour stay the same. Lineage marks `ratio` and `brewer` as changed.
- **Pours:**
  - 0:00, bloom to 35g from the 95°C kettle.
  - 0:25, pour to 100g from the 95°C kettle.
  - 0:45, switch to the 78°C kettle and pour to 180g.
  - Lift the dripper by 1:30 (the pull step is at 1:25).
- **Pour path:** small circles near the center, about 2 to 3 cm across and a little faster than one a second, spout low.
- **Prep:** an extra step says to heat a second kettle to 78°C.
- **Bigger doses:** the same pours scaled by water at about 6 g/s. A pour starts later only when the one before it needs the time (20g: done at 1:40).
- **Grind:** starts at 800 microns, the top of Leaves' 500-800 range, because the V60 drains slower than the Pinn.
- **When it is used:** on request only, through Ruphus. No bean family picks it automatically.

## Not verified

- The temperatures of the two kettles at the bar, and why the bloom there came from the cool-side kettle.
- The bar dose and pour weights. The scale faces the barista.
- How the circle size maps from kettle motion to the spout tip. It is measured from the kettle body against the stand post, so treat 2 to 3 cm as an estimate.
- Brew B's pour path. It is a wide shot, so only brew A was tracked.
- The audio was not transcribed.
