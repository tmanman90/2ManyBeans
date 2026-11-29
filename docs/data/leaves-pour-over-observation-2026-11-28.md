# Leaves Coffee Roasters pour over observation (2026-11-28)

Sources: two 4K phone videos Tal recorded at the Leaves Coffee Roasters bar in Tokyo on 2026-11-28 (96 s, starting mid-bloom; 141 s, a wider shot of a second brew from setup to the pull, filmed about 3 minutes later). None of the media is in this repo. Frames were read at 1 fps for the whole of both clips and at 2 to 5 fps around each pour.

Published context: Acaia's page on Leaves' Japan Brewers Cup 2025 routine (2nd place) lists 12g coffee, 180g water, 1:30 total, an Origami Pinn ("dart") dripper, an Acaia Keystone stand, scales under the brewer and a "Drip Lock" that stops the drip, and water at "95 °C / 78 °C" ([acaia.co](https://acaia.co/pages/competition-yasuo-ishii)). The bar in the videos uses the same kind of gear: Leaves-branded scale bases, height-adjustable stands, steel cups that catch the pulled dripper. The app takes 12g/180g (1:15) from that page; everything else below is from the videos.

## Setup seen on the bar

- Fluted black cone dripper (Origami-style) with paper, on a height-adjustable stand over a glass server, on a scale.
- Black gooseneck kettle (Stagg-style). Two kettles sit on the bar; he takes one each time and puts it back between pours.
- The scale and kettle displays face the barista, so no grams or temperatures could be read.

## Timeline (seconds from first water)

The second clip shows the first water (clip 0:30). The first clip starts mid-bloom and is lined up on the start of the pulses (+2 s).

| Time | Brew A (first clip) | Brew B (second clip) | Action |
|---|---|---|---|
| 0:00 to 0:09 | ends 0:09 | 0:00 to 0:09 | Bloom pour: one steady pour in the center. |
| 0:09 to 0:16 | rest | rest | Kettle off the brewer. No stir, no swirl, no tap. |
| 0:16 to 0:38 | pulses at about 0:19, 0:26, 0:35 | 0:16 to 0:41 | Kettle parked over the center; he tilts it for 1.5 to 3 s and tips it back, three times. |
| about 0:40 to 0:47 | rest | rest | Kettle off the brewer. |
| 0:47 to 0:57 | 0:49 to 0:57 | 0:48 to 0:56 | Third pour: one steady pour, about 8 s of flow. |
| 0:57 to 1:01 | rest; leans in to smell the bed | smells the bed (0:58) | |
| 1:01 to 1:13 | 1:04 to 1:11 | 0:59 to 1:13 | Last pour: one steady pour, about 7 s of flow. |
| 1:13 to pull | smells the bed twice | smells the bed twice | Drawdown untouched. |
| pull | 1:34 | about 1:44 | Lifts the dripper off the server onto a steel cup. |

Pour path: the spout tip is visible in the first clip (camera just above the rim). It sits over the center at about rim height, close to the slurry, and stays there: no circles in any pour, only a small sway. He tilts the kettle to start the flow and tips it back to stop it.

## Pour sizes (estimated)

The scale display was not visible. Flow time per pour was measured from the tilt (kettle lid visible) frames: bloom about 9 s, the three pulses about 6.5 s in all, the third pour about 8 s, the last about 7 s. At one steady stream that splits 180g as about 53 / 38 / 47 / 41g, which is about 6 g/s. The app rounds this to 50g bloom, pulses to 90g, then 135g and 180g.

## What the app does (`leaves-center-pour`)

- 12g to 180g on the V60 02 (the bar uses a fluted cone; lineage marks `brewer` as changed).
- 0:00 bloom to 50g; 0:15 three short center pulses to 90g, about 2 s each and 6 s apart; 0:45 steady center pour to 135g; 1:00 steady center pour to 180g; lift the dripper by 1:40 (pull step at 1:35).
- Bigger doses keep the same order at the same flow and stretch the clock only as far as the longer pours need (20g: done at 1:50).
- Grind starts at the same 850 microns as the other 1:30 early-pull method (Mameya). The grind was not visible.
- Temperature: not visible. The app uses one kettle at the bean's usual temperature (95C by default) and marks `temperature` as an app value.
- On request only (Ruphus technique options). The automatic selector never picks it: the beans Leaves brewed are unknown, so there is no bean family to match.

## Not verified

- Dose and water for these two brews (the app uses the published 12g/180g), and every pour weight (estimated from flow time).
- Water temperature, and whether he switched between the two kettles. The published "95 °C / 78 °C" suggests a hot and a cool kettle, but the videos do not show which pours used which.
- The dripper model (an Origami Pinn per Acaia's competition page; not readable in the videos), filter paper, and whether the paper was rinsed.
- Grind size and grinder setting.
- Brew B's pours in detail: it is a wide shot, so its pulses and spout position could not be read, only when the kettle was over the brewer.
- The audio was not transcribed.
