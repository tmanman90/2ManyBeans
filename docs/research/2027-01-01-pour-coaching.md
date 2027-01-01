# Coaching a pour from a saved brew

Research and prototype · 1 January 2027 · 2manybeans

## Recommendation

Start in the saved cup. Show the confirmed lift below the pours, then let the brewer ask Ruphus for one thing to practice.
Use the same measurements in chat and in the journal. Offer a read-only connection separately for questions outside the app.

A good answer tells the brewer what went well, picks one change they can feel at the kettle, and gives a weight they can check.
If the brew tasted great, keeping it is a valid outcome. Closer to the clock does not necessarily mean tastier.

## What other brewers can already do

I reviewed published guides, product descriptions, a Japanese demonstration and brewing research. Product descriptions establish advertised features. I did not bench-test the competing apps.

| Evidence | Design decision |
| --- | --- |
| [Acaia Brewmaster](https://help.acaia.co/hc/en-us/articles/360034325091-Brewmaster-App-Guide) records the brewing process and notes. [Filtru](https://filtru.coffee/) keeps weight and flow graphs for connected brews. | Keep the original graph available under every coaching answer. Give the user an easy way back to the exact brew. |
| [Acaia Pearl S practice](https://help.acaia.co/hc/en-us/articles/360035289851-Guide-to-Pearl-S-Modes) displays flow and stability. [Pearl 2021](https://help.acaia.co/hc/en-us/articles/360059886312-Guide-to-Pearl-2021-Modes) has its own modes. | Never assume a scale supports another model’s training mode. Work with the weight samples already saved by this app. |
| [Hiroia JIMMY](https://www.hiroia.com/pages/jimmy) and the [Japanese product demonstration](https://camp-fire.jp/projects/532560/view) distinguish practicing one speed from changing speeds. | Compare pours with their own aims. A slower opening and faster main pour may both be correct. |
| [Beanconqueror 7.0](https://beanconqueror.com/changelog/v7-0-0/) can ignore handling spikes during brewing. [Acaia's weighing filter](https://help.acaia.co/hc/en-us/articles/360035334071-Weighing-Filter) trades response speed against stability. | Preserve the peak reading. Name a settled estimate separately. Refuse to diagnose a bump, stir or exact kettle stop from a weight trace. |
| [Pouring Coach](https://alvaromagri.com/en/pouring-coach) offers guided flow and pattern practice. [Fujiwara's Japanese study](https://data.jssa.info/paper/2026v18n01/61_8.Fujiwara.pdf) used extra sensors for height and liquid motion. | A scale alone cannot grade circles, pouring height, stream breakup or what the bed looks like. A future practice mode could use water only. |

## Which events mean what

- **Planned** comes from the frozen timer schedule. Match the dose, targets and due times. A wait is never counted as pouring.
- **Reached** is the scale alert. The app accepts a reading up to 2 g short. Alerts and seconds are rounded. The kettle can still be pouring.
- **Settled** estimates when the last rise flattened. It includes scale lag. Do not infer the exact second of kettle stop or start.
- **Lifted** requires the explicit lift action and a user-finished timer. The button records a tap. It cannot independently sense the dripper leaving the server.
- **Finished** alone is a timer event. Preserve it even when the lift time is unknown. A printed guide is never evidence that someone lifted.
- **After target** subtracts the two displayed clock readings. Omit the difference if a timestamp is missing or the scale and timer clocks disagree.

The [Mameya source notes](../data/mameya-v60-observation-2026-11-27.md) distinguish two observed café brews from the shop’s 20 g instructions.

| Source | Final pour end | Lift | Difference |
| --- | --- | --- | --- |
| Counter video A, 12 g | about 1:20 | about 1:28 | about 8 s |
| Counter video B, dose unstated | about 1:22 | about 1:30 | about 8 s |
| App estimate, 15 g | 1:20 planned | 1:34 guide | 14 s planned |
| Shop email, 20 g | about 1:20 | about 1:40 | about 20 s |

The 15 g lift interpolates between 90 seconds at 12 g and 100 seconds at 20 g.
The café videos show water over the grounds. They provide no calibrated depth. The shop called the 20 g time a starting point.
Use taste before adjusting the grind. No recipe timing changes are part of this prototype.

## How the calculation works

1. Read the recorded scale summary and frozen recipe. Keep the original samples and all saved recipe fields intact.
2. The saved curve has one point per second. A three-sample median limits isolated spikes while estimating rises. Keep the original line for inspection.
3. Require orderly, separate rises, matching cumulative targets, matching alerts, enough samples and a stable plateau.
   Tares, interruptions, improbable jumps, missing steps or a clock mismatch can cost a cup its pace estimate.
4. Interpolate when each rise crossed 10% and 90% of the added weight. Divide the middle 80% of added grams by that elapsed time.
   A minimum three-second middle span keeps short rises from dominating. This estimates a middle pace, not the whole-pour duration.
5. Derive each aim from that pour’s added grams and intended pouring seconds. The live meter uses roughly 20% either side of the aim.
   Widen that band by the larger of 0.1 g/s and 3% of the aim for retrospective advice.
6. Choose the largest clear relative miss. Offer a cumulative halfway mark, rounded to a whole gram.
   Use the brew clock only if the rise lines up within a second and the halfway second is integral.
   Otherwise count from the start of the pour. The checkpoint assumes an even pour. It is a drill.
7. Count a recurring issue only with at least three distinct usable sessions, including the current one. Use at most five.
   Match bean, brewer and variant, mode, dose, method name, schedule and finish guide. Older brews with incomplete evidence may drop out.
   This count describes comparable available cups. Even three matching cups cannot establish a permanent habit.

### High readings and missing data

A single late peak can be labeled separately when the trace returns to the same plateau for at least three samples on each side.
If the peak fell between saved samples, use an estimate only after verified rises and six steady final readings.
Do not invent a timestamp for a missing sample. If those readings conflict, withhold the final weight and ratio.
The raw graph can still show a spike even when the flow bars omit it. Some disturbances remain impossible to detect after downsampling.

The timer and scale use different clocks during pauses. Comparing curve length with timer length catches a visible mismatch.
It cannot exclude a subsecond pause, delayed Bluetooth delivery or an unobserved movement within one second.

### Taste and drainage

With the dripper and server together on one scale, water leaving the dripper stays on the scale.
The trace measures net added mass. It cannot measure the remaining pool, beverage yield or flow through the bed.
If yield matters, weigh the empty server separately and subtract that weight from the server with the finished beverage.

The [Penn pour-over experiments](https://penntoday.upenn.edu/news/penn-sas-physics-better-cup-coffee) and [published paper](https://bpb-us-w2.wpmucdn.com/web.sas.upenn.edu/dist/8/725/files/2025/04/30.pdf)
show why the height and behavior of the jet matter as well as flow.
[Barista Hustle](https://www.baristahustle.com/post-yo-yo-pour/) tested changes in kettle height.
[UC Davis researchers](https://coffeecenter.ucdavis.edu/faculty-research/publications) found that some later drip fractions tasted sweeter or more floral.
The [SCA review](https://sca.coffee/sca-news/25/issue-13/towards-a-new-brewing-chart-xpj8t) separates sensory attributes from preferences.

No source establishes that a fast third pour caused a particular flavor here.
Ask whether the coffee stayed sweet as it cooled or felt drying. Keep changes to the recipe separate from technique practice.
A [review of motor learning research](https://pubmed.ncbi.nlm.nih.gov/39480294/) also cautions against claiming a universal benefit from a specific style of cue.

## How to look up a cup

**In the app.** Use the existing signed-in journal. Ask for yesterday’s 15 g V60 in a specific jar or open the brew under Tasting.
Short follow-ups can use the last three user turns. A date correction can repeat the lookup with the previous cup filters.
An intervening topic or a different brewer or dose ends that link.
Two candidates produce selectable cups.
If yesterday has no match, an exact jar, dose and brewer can surface one matching cup labeled today.
The brewer has to select that cup before it supplies any measurements.
A direct date match supplies evidence only. It does not grant authority to change the recipe or log.

**For a separate assistant.** Reuse the same owner-bound inspection function through one tool, `read_brews`.
The test client used the official [MCP SDK](https://modelcontextprotocol.io/docs/sdk).
One test ran in memory. A second started a separate process over [standard input and output](https://modelcontextprotocol.io/specification/latest/basic/transports), the transport used by local desktop clients.
Both tests used synthetic accounts against local Firebase emulators. No server was registered, published or left running.

- Input accepts one ISO day, today or yesterday, a time zone, and optional jar, dose, brewer and temperature mode.
- Use local midnight on each side of a day. The interval can span 23 or 25 hours. A jar means its current coffee.
- Inspect up to 50 timer records, using one additional record to detect truncation. Return at most 10 matches.
  This is a day lookup of saved timer brews. Local-only unsynced cups, deleted beans and older review-only entries are outside it.
- Return compact facts, with planned and measured fields separate. No account selector, database path, recipe text, raw curve, chat or free-form reviews.
  Treat names as untrusted display data. Refuse unknown keys. Disclose truncation.
- For the existing app request, [verify the Firebase token](https://firebase.google.com/docs/auth/admin/verify-id-tokens) and derive the owner from it.
  [Server clients bypass Firestore client rules](https://firebase.google.com/docs/firestore/security/rules-conditions), so owner binding belongs on the server.

**Before enabling external voice access.** [Codex](https://developers.openai.com/codex/mcp/) supports local and remote tools.
[ChatGPT Voice](https://help.openai.com/en/articles/20001274-chatgpt-voice) uses connections available in that chat.
OpenAI lists [connecting a custom MCP server](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) as web-only.
The desktop client, a paired Codex session and ordinary iPhone Voice have different ways to access tools.
Verify availability in the actual voice session before relying on the connection. A successful desktop protocol test cannot guarantee mobile access.

For the phone, start with Ruphus and the existing signed-in brew screen. It can use the same lookup without any external MCP server.
For a paired computer, try a local read-only server first. For independent web access, use an authenticated remote service if the workspace supports it.

Use delegated authorization with a revocable read-only scope. Verify the intended audience and map the authorized subject to one app account.
Never forward arbitrary bearer tokens or give a model the database service account.
Follow [OpenAI app authentication](https://developers.openai.com/plugins/build/auth) and [MCP security guidance](https://modelcontextprotocol.io/specification/latest/basic/security_best_practices).
Test expiry, revoked access, mismatched accounts, ambiguous cups and missing days on the intended voice client before promising access.

## Verification

A deterministic replay uses the app’s real timer targets, saved scale format and analysis functions.
The unit matrix covers 108 synthetic pours. The broader replay uses Mameya V60 at 12, 15 and 20 g and Glitch Wave 155 and 185.
It varies start offsets, flow shape, sampling intervals, noise, dose errors and missing readings.

| Synthetic set | Brews | Usable pace | Outside live band | Correct flags | Wrong flags |
| --- | ---: | ---: | ---: | ---: | ---: |
| Clear changes | 720 | 688 | 480 | 459 | 0 |
| Near the thresholds | 960 | 925 | 508 | 75 | 0 |
| Separate seed and speeds | 2,340 | 2,261 | 1,301 | 1,021 | 0 |

The near-threshold set shows the tradeoff. The wider practice band deliberately leaves many small deviations alone.
None of the 240 on-pace brews in the first set received a speed correction.
These tests check known simulated profiles, not real-world accuracy. The cutoffs are engineering choices.
They have not been calibrated against synchronized physical-scale video.

Live-model tests use artificial cups on local Firebase Auth and Firestore emulators.
They cover a direct chat, a follow-up, an intervening newer brew, a missing day or dose, duplicate candidates, an interrupted signal, an isolated peak and several matching cups.
A separate reader test uses two synthetic owners with identical document IDs.
The browser checks use a simulated scale, Chromium and WebKit. No native update or hosted service is required to reproduce those checks.

## What to validate next

Record synchronized scale output and kettle video for real brews. Include pauses, deliberate short stops, swirls and actual lift taps.
Use the same cup and recipe for paired attempts. Compare the time water stops leaving the kettle, the plateau and the tap separately.
Count missed deviations and misleading advice as well as successful tips. Measure taste and repeatability independently.
Until then, keep coaching optional. Never move a lift cue, change a grind or save a review just because a curve looks different.
