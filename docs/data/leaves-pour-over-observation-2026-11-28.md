# Leaves Coffee Roasters pour over (2026-11-28)

Sources (a full re-check on 2026-12-10, with every Leaves recipe since 2020, is in `docs/data/leaves-research-2026-12-10.md`):

- Tal's two 4K phone videos from the Leaves Coffee Roasters bar in Tokyo, 2026-11-28. Brew A is 96 s and starts mid-bloom. Brew B is 141 s, filmed about 3 minutes later as a wide shot from setup to the pull. None of the media is in this repo.
- **Leaves' own routine.** Acaia's video of Yasuo Ishii's Japan Brewers Cup 2025 routine (2nd place) shows every number on screen ([YouTube](https://www.youtube.com/watch?v=u7h58iudp-0)):
  - 12g coffee to 180g water (1:15). Corrected 2026-12-10: Ishii says "コーヒー12g 180gを注ぐ" on stage, Acaia's own page says 12g and the scale in its video reads 12.00; only one Acaia caption says 13.0g. The coffee was Lost Origin Finca Maya, Panama Geisha, natural.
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

## Leaves' home recipe cards (added 2026-12-09)

The routine above is a competition routine. Leaves gives customers a different recipe, printed on a card in every bag.

**The V60 card** (Leaves' card until mid 2026, reprinted by [emgoto](https://www.emgoto.com/leaves-coffee/), "All beans come with the same card"):

- Hario V60 01, 13g coffee, 200g water (1:15.4), 92°C, total time 1:30-2:00.
- 0:00: pour 30g at 7.5 g/s, evenly drawing a spiral.
- 0:30: add 100g at 15 g/s (130g total).
- 0:45: add 70g at 10 g/s in a centralised position (200g total).

**The Origami Pinn card** (on Tal's bag of Mexico La Joya, roasted 11/19, photographed 2026-12-09), verbatim:

> "DRIPPER ORIGAMI PINN. DOSE 13G. WATER 200G. TEMP 90°C. TIME 1:30. [0:00] POUR 30G OF WATER WITH 5G/SEC SPEED, EVENLY DRAW A SPIRAL PATTERN. [0:30] ADD 100G WITH 10G/SEC SPEED (IN TOTAL 130G). [0:45] ADD 70G WITH 7G/SEC SPEED IN A CENTRALISED POSITION (IN TOTAL 200G). TO FINISH YOUR BREW BY REMOVING THE DRIPPER AROUND 1:30 BEFORE THE BREW FULLY DRAINS. THIS HELPS MAINTAIN CLARITY AND BALANCE."

The basic recipe printed with the Pinn (Rocket Coffee, [note.com](https://note.com/rocketcoffee1935/n/nd88e98f5a4d4)) is the same shape at 12g/180g, 90°C, and says both of Leaves' Pinn recipes remove the dripper "落ち切る前に", before it finishes draining, even with water still in it.

The Pinn has a 28 mm hole, 55° walls and 10 short ribs (Origami). It drains much faster than a V60, whose hole is about 19 mm.

## What the app does (`leaves-v60-card`, since 2026-12-09)

The app runs Leaves' V60 card, because Tal brews on a V60, and takes the early pull from the Pinn card.

- **Dose and water:** 13g to 200g (1:15.4), one kettle at 92°C. Written for the V60 01; the app runs it on the V60 02 (lineage marks `brewer` as changed).
- **Pours:** 30g at 0:00 in an even spiral (about 7.5 g/s), to 130g at 0:30 in the same spiral (about 15 g/s), to 200g at 0:45 in the center (about 10 g/s). No stir, no swirl.
- **Pull:** lift the dripper by 2:00, the card's time limit, even if coffee is still on the bed. Drained well before 1:30 means grind finer next time; lots of water left at 2:00 means grind coarser.
- **Bigger doses:** grams scale with the water at the card's flow rates; a pour starts later only when the one before it needs the time. The deeper bed gets 2 seconds per gram above 13g before the pull (15g: 2:05, 20g: 2:15).
- **Grind:** starts at 800 microns, the top of Leaves' 500-800 Pinn range, because the V60 drains slower than the Pinn.
- **When it is used:** automatically for coffees roasted by Leaves (they pack this card with every bag), and on request through Ruphus for any other coffee. No bean family picks it.

The two-kettle competition routine (`leaves-two-kettle`, 95°C then 78°C, 12g/180g, pull at 1:30) was the app's Leaves recipe from 2026-11-29 to 2026-12-09. It was replaced because it is not what Leaves gives customers and needs two kettles.

## Not verified

- The temperatures of the two kettles at the bar, and why the bloom there came from the cool-side kettle.
- The bar dose and pour weights. The scale faces the barista.
- How the circle size maps from kettle motion to the spout tip. It is measured from the kettle body against the stand post, so treat 2 to 3 cm as an estimate.
- Brew B's pour path. It is a wide shot, so only brew A was tracked.
- The audio was not transcribed.
