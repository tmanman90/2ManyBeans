# GLITCH and Koffee Mameya on the Kalita Wave

26 December 2026

## Which recipe opens

For a light roast from any roaster, a new hot Kalita starts with the GLITCH adaptation. Wave 155 starts at 15 g and Wave 185 at 20 g. A chosen serving overrides those defaults. GLITCH coffees retain their own shop route at other roast levels.

The bean still influences the starting grind and pouring advice. The [selection rule](../../src/lib/kalitaGeneration.js) keeps explicit methods, including Mameya. Brew can update a previous automatic recipe when it can reproduce every original setting. It leaves unverified or customized cards alone. There is no bulk rewrite.

The [Ruphus workflow](ruphus-barista-workflow-2026-12-26.md) explains what chat reads before it advises or opens a saved card.

## What GLITCH changed at 20 g

GLITCH gave two different recipes for the Origami S. Each uses 16 g of water per gram of coffee. Start the clock with the first water.

| Start | Add for 15 g | Scale reading | Start | Add for 20 g | Scale reading |
| --- | ---: | ---: | --- | ---: | ---: |
| 0:00 | 40 g | 40 g | 0:00 | 50 g | 50 g |
| 0:35 | 100 g | 140 g | 0:30 | 90 g | 140 g |
| 1:20 | 100 g | 240 g | 1:00 | 90 g | 230 g |
| | | | 1:30 | 90 g | 320 g |

**15 g printed guide.** The card names Wave 155 paper, 86–92°C, pour ends at 0:10, 0:50 and 1:35, and a 2:20–2:30 finish. It lists 185–190 g in the server. A single scale under the entire setup cannot display that yield during brewing.

**20 g direct reply, 26 December 2026.** Wet the entire bed first. After the fourth pour, watch underneath. Lift when the stream has broken into drops and the pauses between drops grow. Lift sooner for a lighter cup or wait a little longer for more body. There is no timer target for removal.

The reply supplies no separate paper, temperature, grind, flow rates, later pour paths or yield. The app uses the printed card's temperature range. Its light-roast starting point is 90°C. Low circles and a gentle center finish are home guidance. The [Origami filter guide](https://origami-kai.com/en/blogs/special-feature/howtochoose_filter) demonstrates a gentle center finish in a separate Wave-paper recipe.

The [GLITCH web guide](https://shop.glitchcoffee.com/en/pages/brew-guide) also has a 14.5 g Origami recipe with 260 g of water. Its four targets are 30, 60, 160 and 260 g. The Hario V60 has its own recipe. Neither replaces the direct reply.

## How well the transfer holds up

[暮らしと珈琲 brewed 20 g side by side](https://www.youtube.com/watch?v=SoqkhJC2k_k&t=486s) using an Origami with Wave paper, a glass Kalita Wave, and an Origami with cone paper. [Watch the finishes from 9:30](https://www.youtube.com/watch?v=SoqkhJC2k_k&t=570s). The Japanese captions at 9:40 and 9:53 report a roughly 20-second lead for the cone and a near tie between the two Waves.

That comparison used another coffee and recipe. Exact Wave paper sizes are unconfirmed. The [tasters](https://www.youtube.com/watch?v=SoqkhJC2k_k&t=673s) still described differences in the cup. Use the same starting schedule and check flow on the actual brewer.

* [Origami](https://origami-kai.com/en/blogs/special-feature/origami-dripper-origamidoritsupanosubete) describes how the paper sits against 20 ribs. [Kalita](https://www.kalita.co.jp/products/waveseries) uses a flat base and three outlets. Matching paper helps reproduce the bed shape. The support and outlets still differ.
* [Kurasu](https://kurasu.kyoto/blogs/kurasu-journal/origami-v60-vs-wave) averaged ten trials per paper in one Origami S. Wave 155 paper took nine seconds longer than V60 01 paper. That comparison changed the paper in one brewer. It cannot set a time offset between drippers.
* A [Japanese flat-bottom comparison](https://whereisazure.net/2025/09/02/research-flatbottom-dripper/) used 15 g, 240 g and four equal pours. A Tsubame 155 averaged 145 seconds and a Wave 185 averaged 167.5 seconds. Both the model and size changed. There were two trials per brewer.
* [Coffee Chronicler's Wave comparison](https://coffeechronicler.com/kalita-wave-dripper-experiment-review/) documents how the paper can partially block the outlets on a steel Wave. Check seating and drainage before altering grind. [Owner reports](https://www.reddit.com/r/pourover/comments/1h2pa6l/) offer similar anecdotes.

**Practical check.** Use the paper sized for the brewer. Keep coffee, grind and water fixed for the first comparison. Note when the fourth pour ends, when drops spread out, and whether the cooled cup is balanced. Change one variable on the next brew. The app requires no beverage-only scale or fixed water depth.

## What the app estimates

The [Wave schedule](../../src/data/waveSchedules.js) uses the closer of the 15 g and 20 g references. At the midpoint of 17.5 g, the four-pour method starts. This threshold is an app choice. Both methods work on Wave 155 and 185 within [their dose limits](../../src/data/kalitaConfiguration.js).

* Below 17.5 g, the app retains three pours. At 10–12 g it uses the thin layer above the grounds as the lift cue. A fast bed can reach it before the suggested time.
* From 17.5 g, scale the cumulative 50, 140, 230 and 320 g targets with total water. The first pour aims for about 4 g/s and the rest about 6 g/s. At 20 g this allows about 13, 15, 15 and 15 seconds. The original 30-second spacing grows only when necessary to keep 15 seconds clear between pours.
* At 23.3 g on a Wave 185, the scale targets are 58, 163, 268 and 373 g at 0:00, 0:33, 1:06 and 1:39. The recipe stores 372.8 g. Rounding applies to the scale display.
* Older saved revisions keep their original schedule until the user selects the updated recipe. The app reads the chosen serving dose separately from the saved revision. A historical brew keeps its own settings.

## Mameya Wave lesson

[The Japanese Wave 155 film](https://www.youtube.com/watch?v=u5h4KQaQCEE&t=53s) features Rani under the supervision of Takamasa Miki of Koffee Mameya Kakeru. It demonstrates dark roast, a medium-fine grind, 12.5 g coffee, 200 g water at 90°C, and about 3 g/s.

| Start | Filmed Wave 155, 12.5 g | Home adaptation, 20 g |
| --- | ---: | ---: |
| 0:00 | 33 g | 53 g |
| 0:30 | 66 g | 107 g |
| 1:00 | 99 g | 160 g |
| 1:30 | 132 g | 213 g |
| 2:00 | 165 g | 267 g |
| 2:30 | about 200 g | 320 g |

Wet the bed evenly. Give each pour about 11–12 seconds at 12.5 g or 18 seconds at 20 g. [Drain completely](https://www.youtube.com/watch?v=u5h4KQaQCEE&t=129s). There is no fixed lift time. The larger recipe keeps about 3 g/s and allows at least 12 seconds between pours. Grinder dial settings are app estimates.

The [2024 Barista Hustle Japan comparison](https://note.com/bhjapan/n/n86969d29f31b) reports a separate dark Kenyan coffee on a Wave at 12 g, 192 g, 90°C and six pours. That source does not specify a Wave size. The Japanese film is the better source for pace.

## Keep historical cards distinct

| Evidence | What it establishes | What remains an estimate |
| --- | --- | --- |
| [2022 Finca El Tambo](https://note.com/manamimushi/n/n5dd347bfb4fa) | The card names Hario. Its owner describes a V60 and five equal pours. | The app chooses size 02, 25-second spacing after bloom, kettle path and early lift. |
| [2021 Haile Selassie](https://indoor-jinji.com/koffee-mameya/) | Six equal pours. The buyer said they liked bitterness. The card says drip. | The brewer, app spacing and early lift are assumptions. |
| [January 2021 Bontain](https://www.youtube.com/watch?v=7SFDFifQR6I&t=1217s) | 14 g, 210 ml, 90°C. Add 35 ml three times and 52.5 ml twice, every 30 seconds. Finish at 2:30. | No dripper or early lift specified. |
| [October 2020 Daterra](https://www.youtube.com/watch?v=iWJJwsRPNtE&t=158s) | 14 g, 210 ml, 90°C. Six 35 ml pours every 30 seconds. Finish at 2:50. | No dripper or early lift specified. |

The latter two cards show why counting pours alone cannot identify the brewer or schedule. [A 2019 visitor](https://kazuhicoffeelab.com/coffee-tour/326/) describes both Wave and V60 service. A photo of the bar cannot establish the recipe for a different bag.

The Shumava card stays reference-only. Its 14 g, 210 ml, 90°C and 170 seconds do not establish pours or brewer. Keep the existing V60 reconstructions available by request. The light-roast Classic V60 default, explicit overrides, SD1 preference and Switch schedules are unchanged.
