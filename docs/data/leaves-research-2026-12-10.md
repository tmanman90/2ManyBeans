# Leaves Coffee Roasters research, 2026-12-10

Research record behind the app's Leaves recipe (sources, quotes, what is verified and what is inferred). Written by a research agent. Paths to video frames refer to the research session's scratch folder and are not in the repo.


Scope: how Leaves Coffee Roasters (Honjo 1-8-8, Sumida, Tokyo; near Kuramae and Ryogoku stations) brews pour-over, so the app can reproduce it at home.
Downloads, frames and transcripts: `/private/tmp/claude-501/-Users-talmeltzer-Documents-VIBE-CODING-Coffee-App-Build/7386f4be-e274-4a85-8b63-81cba1d7237d/scratchpad/research-2/leaves/`.

Labels: **VERIFIED** means read on a primary source (Leaves, Origami, Ishii on camera, an on-screen scale or card) or two independent sources agree. **INFERRED** means my reading or a single third-party source.

## 0. Identity check

- **Owner is Yasuo Ishii (石井康雄), not "Kazuya Shibata".** VERIFIED. He introduces himself on camera ("リーブスコーヒーの石井です", Leaves YouTube 2023-09-09, 0:00). His Instagram bio: "Founder of LEAVES COFFEE ROASTERS / Roaster/Barista" (@yasuoishii). Ex-professional boxer, opened LEAVES COFFEE APARTMENT 2016, the roastery in 2019 (Kurasu journal 2019-06-19; Instagram bio "Tokyo, Japan est. 2019"). No "Shibata" appears in any source checked.
- Staff named on camera: brand manager Miho Hariu (針生), baristas Ishiguro (石黒, head barista, was a JBrC finalist, 6th) and Tokumoto (徳元). COUZOU Part 2 and Part 3 (2026-04-27). Apartment and Okinawa (Nakijin) shops are closed; the roastery is the only shop now (Ishii, COUZOU Part 3, 14:52: "今1店舗だけの方が売上がいいんです").
- **JBrC 2025: 2nd overall, 1st in the Open Service.** VERIFIED. SCAJ video title "《2位》… 石井 康雄" (TF-hG7yYkPo); syumi-goya results list "２位：石井 康雄"; Acaia page "Japan Brewers Cup 2025 (2nd place)"; Rocket Coffee note: Open Service 354 points, 1st, 10 points clear.

## What contradicts our doc and the app (`leaves-v60-card`)

1. **The JBrC 2025 dose was 12g, not 13.0g.** Ishii on stage: "コーヒー12g 180gを注ぐ1対15". The Acaia page says "Dose: 12 g". The scale in Acaia's own video reads 12.00. Only Acaia's caption says 13.0g. So the "1:13.8" in our doc is wrong; the stage ratio is 1:15, cut at 125g, finishing about 1:10 (Acaia: 1:30).
2. **Leaves' home card is not "pull by 2:00".** Card F says "around 1:30". Only Origami's video says "落ちきりでも … 2分以内" (if you let it drain fully). The app's 2:00 limit fits the V60 card D's "1:30-2:00" window, not the Pinn card.
3. **The 800 µm start is not Leaves' number for home.** 500-800 µm is the competition recipe on the Origami box card. The basic recipe says "medium" (JP) or "Medium Coarse" (EN). Ishii's advice for light roasts is "grind finer". At JBrC he used only particles under 500 µm.
4. **In the shop the brew is two temperatures.** Ishii: "通常お店でもそうなんですけど ケトルを2台使います", hot for about 60%, then 65-70°C. Our doc's "one kettle at 92°C" is right for the V60 card, but it is not how the bar brews.
5. **The shop pulls by smell, at about 1:10-1:22, then adds 3-4 ml of hot water.** Not by a clock, and not at 1:34-1:44 as the bar videos suggested (those may include his normal 1:30 pace; unresolved).
6. **The second pour starts at 0:18, not 0:30, in both of Ishii's 2026 demos.** The cards say 0:30.

## 1. Every customer recipe found, by date

| # | Date | Where | Brewer | Recipe | Status |
|---|---|---|---|---|---|
| A | 2020-08-17 (also an Instagram video cited 2020-05-11) | Leaves YouTube "Leaves Coffee Roasters Hand Drip" (q8BA-TPjKRg), description + on-screen captions | Hario V60 01 (caption "HAND DRIP COFFEE with HARIO V60 01") | 12g, 192g, 90°C (Japanese description says 91°). 30g bloom to 0:40; 115g total by 1:05; resume 1:15, 192g by 1:30; "The ideal brew is to let all the water in the brewer drop in the server by 2:30." Captions: "115gまでお湯を優しく2周ほど回し入れます", "ドリッパーの中のコーヒーが半分ほど落ちたら 最後の一投を192gまで注ぎます", "コーヒーを落とし切ったら完成", "2:00〜2:30ほどで落ちきれば成功です" | VERIFIED |
| B | 2023-09-09 | Leaves YouTube "Colombia La Palma El Tucan Heroes Series, Brew Guide" (NC2jIPaoYKk), Ishii speaking | CT62 ceramic (62°), "今まではV60を使っていたんですが" | 40g of 90°C water, 5 pours, every 30 s (200g). Pours 1-2 strong agitation from the stream; pour 3 at 1:00 gentle, whole bed, about 8-10 g/s; pours 4-5 "concentration adjustment", low impact; pour 5 centre pour. Finish 2:30-2:45 | VERIFIED (dose not stated in this video) |
| C | 2024-08-14 | Stronghold "Brewing Journey" (0VTTDUwX7YE), Ishii | CT62 "made in Taiwan", "2-degree wider angle than our favorite Hario V60" | 13g; ratio 1:15 to 1:16; 90°C; 40g every 30 s in 5 pours; total time 2:45 | VERIFIED |
| D | card collected by 2026-06-25 | emgoto.com/leaves-coffee (photo of the card, "All beans come with the same card") | Hario V60 01 plastic | 13g, 200g, 92°C, 1:30-2:00. 0:00 30g at 7.5 g/s spiral; 0:30 +100g at 15 g/s (130g); 0:45 +70g at 10 g/s centre (200g) | VERIFIED (single source, but a photo of the card) |
| E | 2026-04-10 launch | Origami Pinn box card "ORIGAMI Pinn Dripper, Pinn Dripper Brewing Guide" (read on screen, Coffee 365 unboxing F-BqEVQQWtE at 1:12; same text in Rocket Coffee note and roomie) | Origami Pinn | Basic: 12g, 90°C, 1:15, grind "Medium Coarse" (Japanese side: 中挽き), ORIGAMI Paper Filter [2CUPS]; 0:00-0:05 pour 25-30g; 0:30-0:40 pour 70g (total 100g); 0:55-1:00 pour 80g (total 180g); 1:30 stop. Competition: 13g, ① 90-92°C ② 65-70°C, 1:15, 500-800 µm, CAFEC Abaca 1 cup; 0:00-0:05 26g (90-92°C); 0:20-0:30 74-84g (total 100-110g); 0:35-0:45 85-90g at 65-70°C (total 185-200g); 1:20 stop. Both: "For both recipes, remove the dripper before the brew fully drains. This helps maintain clarity and balance." | VERIFIED |
| F | bag roasted 2026-11-19, photographed 2026-12-09 | Tal's bag card (Mexico La Joya) | Origami Pinn | 13g, 200g, 90°C, 1:30. 0:00 30g at 5 g/s spiral; 0:30 +100g at 10 g/s (130g); 0:45 +70g at 7 g/s centre (200g); remove the dripper around 1:30 before it fully drains | VERIFIED (Tal's photo, already in our doc) |

Not found anywhere: a dated Leaves web brew guide. leavescoffee.jp/stories/brew-guide is empty today (Shopify blog "brew-guide" has zero articles; Wayback 2022-2026 shows it only ever held a 2024 seminar post and a Don Jaime post, neither a recipe). The subscription page says recipes ship on a card: "豆の量は、お届け時に同封しているオリジナルレシピで、1日1杯ずつ30日間楽しめる様に 200g × 2種類で計400g" (400g / 30 cups = 13.3g per cup, consistent with a 13g card). VERIFIED.

**Changes over time (VERIFIED from the table):** 12g/192g on V60 with full drain (2020) → 13g on CT62, 5×40g, 2:45 full drain (2023-24) → 13g/200g V60 card, three timed pours, 1:30-2:00 (by mid 2026) → Pinn cards with the same three pours, slower flow, 90°C, pull at about 1:30 before draining (from 2026-04, on bags by 2026-11). The early pull is new with the Pinn. In 2020 the instruction was the opposite: "コーヒーを落とし切ったら完成".

**What Ishii actually brews on the Pinn (not on a card) (VERIFIED, two demos):**

- COUZOU Part 4 (e_5LbEFWkaI, 2026-05-11). Description: "粉量：13g / 湯温：1投目/2投目→92度 3投目→68度 / CAFEC Abaca（Jigを使用しカット）/ 1投目 1:2~1:3 / 2投目 1:8~1:10 / 3投目 1:15~1:16（最終湯量195g）". On camera (8:58): "今日は通常お店でもそうなんですけど ケトルを2台使います". Temps (9:43): "環境にもよるんですけど今のこの時期だと今日は92度と68度". Timing (15:48): "1投目今18秒ですね 注ぎ始めて18秒経ったらもう2投目注いでます 3投目は45ぐらいで注いでます … 1分以内の出来事です". Total (15:28): "今1分22ですね". Scale readings I read off the frames (input Pearl / output Lunar): 28.4g by 0:06; second pour passes 43.4, 58.1, 81.1, ends about 106g; kettle display "68.0 HOLD" for pour 3; 195.5g in by 1:00; beverage 97.90g at 1:00, 114.42g at 1:12, 118.88g at 1:15.
- Drip of Hope (b0Bn2m-_Cc8, 2026-10-14). 13g, Abaca. 17:51-19:15: pour 1 "ゆっくりかける 細くかける"; "だいたい2倍ぐらいの近辺 … マックスでも26gぐらい … 今日23gぐらい"; "最初は90度"; "蒸らしは18秒"; pour 2 "1対9から1対10 … 今日は1対9にしていると117"; "45秒でなったら、最後70度に移しまして、1対15まで … 195まで"; "僕の場合は使用するDOSEの1対10までのアウトしか使わないんですけど、ここは時間で切っちゃって大丈夫です"; "1分12秒".

## 2. The early pull

- **Card (home):** remove the dripper around 1:30, before it fully drains (bag card F; box card E "remove the dripper before the brew fully drains"). VERIFIED. Clock-based.
- **Ishii himself:** by aroma, not numbers. COUZOU Part 4, 13:15-13:55: "今のは香りで基本抽出を止める時間を決めてます … フルーティーが終わって ちょっとデガラシみたいなヘイライクな感じの香りが上がってくる瞬間 … その来る手前で弾いてあげる … 数字で見てないです基本は". He pulled at 1:22. VERIFIED.
- **By yield:** Drip of Hope 19:15: he stops at an output of 1:10 of the dose (130g for 13g); for home use "時間で切っちゃって大丈夫". JBrC 2025 final: "抽出液量は125gでカットします" and "1分10秒前後で抽出が完了". VERIFIED.
- **If you let it drain:** Origami's official Pinn video, Ishii voice-over (WzQs0GvFPWY, 2026-02-25, 3:26): "抽出時間が1分半を超えるとネガティブな要素が増えてしまうため 落ちきりでも抽出終了時間の推奨は2分以内となります". VERIFIED. This is the closest Leaves comes to a 2:00 rule.
- **Why:** fines. JBrC final: "アイルランドリムリック大学の研究では 1分半で微粉からの成分抽出が終わることを知りました". Kurasu/Origami event report (2026-08-22): "微粉由来の不快な味わいは抽出から90秒以降に顕著になる". Drip of Hope: "微粉からの成分抽出が大体80秒から90秒で終わります". VERIFIED.
- **How:** he lifts the dripper off the server onto a steel cup (COUZOU Part 4 frames at about 13:24; Stronghold 2024 at about 4:30; Tal's bar video). A search snippet quoted "落ち切りを待たずドリッパーを別のカップ等へ移し、抽出をカットすることを推奨しております", but I could not find the page it came from. INFERRED wording, VERIFIED action.
- **Bypass after the pull (shop only):** COUZOU Part 4, 14:17: "お店のコーヒーだとここから3ミリ4ミリ添加しますお水を"; 14:38: "全てのコーヒーは基本ちょっとアンダーエキストラクション寄りに出しておいて 最後点滴で"; "今だいたい3.5ミリ入れています"; from the hot kettle ("高温の方を使ってます"). VERIFIED. Not on any customer card.
- **Scale setup:** two stacked Acaia scales. COUZOU Part 4, 5:09-5:49: "下には通常のパール … その上にルナーを乗っけていて ダブルスケール … 下の測りは入れたお湯の総量を測っていて 上の測りは出てきたコーヒーの量". The rig was custom made, used daily in the shop, not sold ("通常お店ではこれを使ってます", "売ってないんですよ"). Competition: Acaia Keystone stand with "LEAVES Drip Lock", Pearl S for water, Lunar for beverage, Pyxis for dose (Acaia competition page). VERIFIED. The cards assume one scale and a clock.

## 3. Agitation and pour path

- **No stir, no swirl, no tap** in any Leaves card, video or demo. VERIFIED by absence across 9 videos and 4 cards. (The JBrC judges swirl the server 10 times to smell it; that is serving, not brewing.)
- **Bloom:** none in the usual sense. COUZOU Part 4, 12:05: "ムラシという感覚は実はなくてですね もう2頭目すぐ注ぎます". Second pour at 0:18 (both 2026 demos). Cards keep 0:30. VERIFIED.
- **Pour 1:** card "evenly draw a spiral". Ishii on the Pinn: "ゆっくりかける 細くかける" because water runs straight through otherwise (Drip of Hope 17:51). VERIFIED.
- **Pour 2:** high flow is fine ("これ結構流量が多いよ気がする / いいんです", Drip of Hope 18:54). 2023-24 CT62: pours 1-2 "ウォーターストレスをしっかりかけていく" (Stronghold 1:56). VERIFIED.
- **Last pour:** centre, low impact. Card "in a centralised position". Stronghold: "ほぼセンター … ストレスをかけずに内圧だけを広げて … 最後センターフォアで大丈夫です … 風船を膨らまして縮めるような". 2023 video: "衝撃は与えずに センタープアーで最後の40を". VERIFIED.
- **Spout height:** the Pinn is 6 cm tall so the spout can sit just above the bed ("ケトルの注ぎ口をコーヒーベッドに限界まで近づけ、お湯の落下の勢い（攪拌）を正確にコントロールする", Origami event report). VERIFIED. Matches the observation doc.
- **Set-up details that change extraction:** level the dripper with a spirit level every time (COUZOU Part 4 10:47; Stronghold 1:16; emgoto). Put the filter seam on a flat rib face, not in a groove, or fines collect there (Drip of Hope 16:50). Abaca paper: no rinse; other papers: rinse (Drip of Hope 14:03). VERIFIED.
- **Bar video pattern (left kettle, right kettle, left kettle):** does not match "hot, hot, low" unless the bloom came from the low kettle. In COUZOU Part 4 (25:00) someone says the JBrC final was "低温でスタートして間高温" (low, high, low), but Ishii's own stage words were 95, 95, 78. Unresolved. INFERRED.

## 4. Dose changes and iced

- **Dose:** 13g is the Pinn's sweet spot. Drip of Hope 16:06: "このドリッパーがですね 大体13gぐらいがちょうど良くて … 15gとか使っちゃう … アンイーブンに"; a coarser grind makes more possible. VERIFIED.
- **Two cups:** "実際はシングルドースのドリッパー"; to make more, cut at 1:7-1:8 output to keep the time short, then dilute (Drip of Hope 22:33-22:54). VERIFIED. No published large-dose recipe.
- **Iced:** Ishii, Q&A at the Kurasu/Origami event (Origami report, 2026-08-22): "基本はホットと同じレシピで淹れて、出来上がった液体をそのまま急冷する … 抽出後にサーバーごと氷水につけて一気に冷やす". He warns that brewing strong over ice "酸味やフレーバーのバランスが崩れてしまう". VERIFIED. emgoto also saw staff chill a pour-over in an ice bath. Head barista (COUZOU Part 3, 9:50): 2-3 summers ago they put ice in the server ("チーリング"), not any more. The 2020 kimukumi iced recipe (15g, 120g, 100g ice) is the blogger's own, not Leaves'.
- Cold brew, milk brew and lattes are takeaway menu items (Instagram 2026-10-14). No home recipe published.

## 5. Grind

- **Cards:** box card basic "Grind Size Medium Coarse" (EN) / "中挽き" (JP); competition "500-800 µm". V60 card and bag card: no grind given. VERIFIED.
- **JBrC 2025:** "ラゴム カーサを使用し 500マイクロンサイズ以下のみを使用" (stage, 1:06). VERIFIED.
- **Philosophy:** "僕たちはタイムでなるべく進めるようにグラインドサイズも決めています" (Stronghold 3:21; subtitle "so that I can extract in the least amount of time possible"). Baristas move grind and temperature daily (COUZOU Part 3, 8:47). VERIFIED.
- **Ground samples:** 2020 video shows a palm sample of the 12g "中挽き" grind (0:07-0:10). Only a picture. VERIFIED.
- **Third party only:** Rocket Coffee estimates Comandante 25-35 clicks for the Pinn; roomie: grind so all water is in within 1 minute; Gota: one notch coarser than your V60. INFERRED.
- **Shop grinder:** not confirmed. Two single-dose grinders with tall hoppers are behind the bar (COUZOU Part 4); 2023 blog: a Comandante C60 used for one weekly coffee. INFERRED.

## 6. Temperature per bean and roast

- One base recipe for every coffee, tuned daily. Head barista (COUZOU Part 3, 8:47): "基本は基本一緒なんですよ でも抽出の微細なコントロール温度変えたりとか グラインドサイズ変えたりとか"; "1週間単位で変わりますね". All coffees share one roast level ("焙煎レベルっていうのが大体決まってる"), roasted "omni" for filter and espresso. VERIFIED.
- Ishii sets the temperatures by season: "環境にもよるんですけど今のこの時期だと今日は92度と68度" (May); 90/70 in October. VERIFIED.
- How to pick the low temperature: "そのコーヒーに甘さがちゃんと乗っていれば大丈夫 … フレーバーとアシリティだけがボンと出て … スイートネスがくっついてないと 温度が足りてない". Hot water for about 60% of the total: "200お湯注ぐんであれば110くらいまで熱いお湯 … 残りの90は低いお湯". Drip of Hope 26:08. VERIFIED.
- Naturals are brewed faster than washed (Drip of Hope 14:43). The white Pinn suits naturals and funky processes; the matte black Pinn has slightly more friction and suits washed (Origami event report). VERIFIED.
- Water: custom brewing water from Aqua Code deep-sea concentrate for all filter coffee and cupping (product page). VERIFIED.
- Rest: the card's back says to wait at least 20 days after roast (emgoto). VERIFIED.

## 7. Ishii and the baristas on recipe philosophy

- Target cup: "飲んですぐにアシディティやフレーバーをすぐに近くできて、それが長く続いていきながらも徐々に弱くなっていく" (Drip of Hope 1:01). "甘くて フルーティーで なおかつクリーンに終わっていく" (2023 video 8:08).
- Taste first, tools after: he decided the cup, then built the dripper (Drip of Hope 0:41-2:02).
- Short brews avoid the fines' bitter, astringent and heavy late compounds (all 2026 sources).
- Slightly under-extract, then correct with a few drops (COUZOU Part 4 14:38).
- TDS about 1.30-1.35 at 1:15 even though it tastes lighter (COUZOU Part 4 19:34).
- Recipes are judged on the Brewers Cup score sheet and change weekly (head barista, COUZOU Part 3 10:33).
- Pinn launch motto "もっと自由に、もっとおいしく。" (Origami).
All VERIFIED (quoted above).

**Podcast, in English (It's Just Coffee, G7kmoiK1leY, 2026-11-17; Whisper transcript, so the wording is approximate):**
- Light roast: "Grind finer." Input ratio "Usually 1 to 15 to 1 to 16"; darker roasts 1:11-1:12 (36:33-37:15).
- Output: "my recommend is 1 to 8. 1 to 7 to 1 to 8 … Sometimes a little bit bypass" (37:35). For 13g that is 91-104g of beverage. That is less than his 2026 demos (about 119-130g).
- Water: "Softer water … 50 to 70 ppm" (39:26). On the road they use a Zero Water jug and add Aqua Code back "up to 50 ppm" (40:52).
- Time: "My recommend brewing time is 1 minute 15 to 1 minute 30" with 13g (41:36). Miho Hariu: "we always aim to finish at least within two minutes. Depending on the coffee" (42:39).
- At home: "They're too stressed out to copy what barista does … Just enjoy" (35:51).
Ratios and times VERIFIED as spoken. The exact words are INFERRED (machine transcript).

## 8. Origami Pinn geometry, and the V60 version

| | Origami Pinn | Hario V60 01 | Hario V60 02 |
|---|---|---|---|
| Cone angle | 55° | 60° | 60° |
| Height | 60 mm | 82 mm | 102 mm |
| Outer size | D100 mm (Leaves listing) | W115×D100, Φ95 mm | W137×D116, Φ116 mm |
| Outlet | 28 mm inner, about 5 mm wider than the Origami dripper | one large hole; Hario publishes no diameter | same |
| Ribs | 10 fan-shaped, 20 paper touch points | spiral ribs | spiral ribs |
| Body | thick porcelain | plastic (card), ceramic in shop videos | |
| Filter | ORIGAMI cone 2-cup or CAFEC Abaca 1-cup, cut to 55° with the jig | V60 01 | V60 02 |

Sources: Origami product page and press release (2026-02-26), Leaves product listing ("D100×H60×底穴Φ3mm", the "3mm" is a typo for 28 mm, given Origami's figure), Hario global site. VERIFIED.

What the geometry does, in Ishii's words: steeper angle and small bed mean the water reaches the whole bed fast (less "uneven"); many ribs speed flow; it starts fast and clogs late, "詰まりやすいドリッパー … 微粉がすぐ先端に詰まりやすい … それを起こさない手前で抽出をやめる" (COUZOU Part 4 9:00-9:21). It allows some bypass on purpose ("ノーバイパスドリッパーじゃない"). VERIFIED.

**Does Leaves publish a V60 version of the Pinn card?** No separate one. But card D (V60, 92°C) is the same three-pour plan as card F (Pinn, 90°C): same grams, same start times. Only the flow rates (7.5/15/10 vs 5/10/7 g/s), the temperature (+2°C) and the finish (1:30-2:00 window vs pull at about 1:30) differ. So card D is, in effect, Leaves' V60 version. VERIFIED (cards); "in effect" is INFERRED.

For the app (INFERRED): on a V60 the 13g bed sits deeper, and the V60 has no clog-prone tip, so the V60 card's 1:30-2:00 window plus Origami's "within 2:00 even if you let it drain" is the right limit.

## Sources checked

### Primary
- leavescoffee.jp home, /stories/brew-guide (empty), sitemaps (broken: ja/en sitemap XMLs return an error), /products/subscription (JA and EN), /en/products/origami-pinn.
- shop.leavescoffee.jp products.json (all 17 products), blogs/brew-guide.atom (empty), sitemaps.
- Wayback: CDX for leavescoffee.jp (605 URLs); brew-guide snapshots 2022-12, 2024-05, 2025-11, 2026-09; /stories/brew-guide/2024年10月開催のセミナー (seminar, not recipe); /stories/brew-guide/el-salvador-don-jaime (blog roll, no recipe).
- YouTube, Leaves channel: q8BA-TPjKRg Hand Drip (2020-08-17); nQYejsH3Ouo French Press (24g, 380g, 95°C, 4:00, plunger only to surface); NC2jIPaoYKk Colombia brew guide (2023-09-09); channel RSS for dates.
- YouTube, others with Ishii: u7h58iudp-0 Acaia JBrC routine; TF-hG7yYkPo SCAJ JBrC 2025 final (2026-01-10); WzQs0GvFPWY Origami Pinn explainer (2026-02-25); e_5LbEFWkaI COUZOU Part 4 (2026-05-11); iWNfuwvECeI COUZOU Part 3 (2026-04-27); NR2MwN8ltjY COUZOU Part 6 (nothing on recipes); 0VTTDUwX7YE Stronghold Brewing Journey (2024-08-14); b0Bn2m-_Cc8 Drip of Hope Pinn deep dive (2026-10-14); 6qXqbaua1ao Tetsu Kasuya's commentary on the JBrC final (2026-02-19); G7kmoiK1leY It's Just Coffee podcast (2026-11-17), see section 7.
- F-BqEVQQWtE Coffee 365 unboxing (2026-08-06): the Pinn box card read on screen.
- Instagram (public preview text): @leaves_coffee_roasters posts 2026-10-10 to 2026-12-10 (events, menus, closures; no recipe posts). Highlight "Pinn" exists but needs a login. @yasuoishii grid; Origami reels DS81JmdE3kc (2025-12-31) and DVM_lE-kyJa (2026-02-25 launch post); Standart Japan, Comandante, Stronghold and It's Just Coffee posts (no recipes).
- origami-kai.com: Pinn product page (JA and EN JSON), special feature "ORIGAMI × LEAVES", event report "LEAVES COFFEE ROASTERS × Kurasu Kyoto × ORIGAMI" (2026-08-22).
- PR TIMES 000000033.000036122 (2026-02-26).
- Acaia: /pages/competition-yasuo-ishii (12g, 180g, 95/78°C, 1:30, Keystone + Drip Lock), /pages/dial-in-leaves (Pyxis scale only).
- Hario global V60 dripper page (dimensions).

### Secondary
- emgoto.com/leaves-coffee (2026-06-25) and /pour-over-recipes.
- note.com/rocketcoffee1935 Pinn recipes (2026-07-14).
- roomie.jp 2026/05/1779518 and ure.pia (2026-05-20).
- note.com/mokusuru Pinn (2026-04-11), which names both recipes and gives no numbers.
- note.com/kimukumitokyo, two posts (2020-05-11, 2020-05-15).
- syumi-goya.com JBrC 2025, pages 1-2.
- cafe-story.fun Pinn (2026-08-25), no recipe.
- Threads @________sd.44 (2026-04-17), which repeats the basic recipe with 1:00 for pour 3.
- gota.cafe Origami Pinn pages (Origami "official" 15g/225g; not Leaves).
- postcoffee.co interview (2021-06-09); kurasu.kyoto journal (2019-06-19); sprudge (snippet only).
- GitHub hzroomcafe PR #2: an AI-generated "Leaves dual-temp" recipe with no source. Low value.

### Dead ends
- ubu-cafe.com/leaves-coffee: 403. Its search snippet repeats the 2020 recipe.
- Tabelog review pages: 403.
- beanbook.app "Yasuo Ishii's CT62 Recipe": 403, and too little text via curl.
- xbloom.jp/blogs/news/leaves-coffee: 404. Wayback timed out.
- hario-europe pages: 429.
- Instagram captions beyond the latest 12 posts, the "Pinn" highlight and reels: login wall. imginn: Cloudflare. picuki: redirect.
- No TikTok, X, Reddit or Tabelog item with a Leaves recipe turned up in searches.
- The exact source of "落ち切りを待たずドリッパーを別のカップ等へ移し" was not found.

### Queries run
JA: リーブスコーヒー レシピ 抽出; リーブスコーヒー オーナー 石井 柴田; LEAVES COFFEE ROASTERS 淹れ方 ハンドドリップ レシピ 13g 200g; Origami Pinn リーブス レシピ; 石井康雄 ブリューワーズカップ 2025 レシピ 2ケトル 温度; ジャパンブリューワーズカップ 2025 結果 石井康雄; リーブスコーヒー アイスコーヒー レシピ 急冷; instagram leaves_coffee_roasters 抽出 レシピ 注湯; site:instagram.com leaves_coffee_roasters レシピ ドリップ; リーブスコーヒー 蔵前 ハンドドリップ 抽出 ドリッパー グラインダー 2ケトル; "LEAVES COFFEE" ピン 店舗 抽出 落ち切る前; "落ち切りを待たずドリッパーを別のカップ"; リーブスコーヒー 石井康雄 インタビュー 抽出 1分30秒 微粉 論文; リーブスコーヒー レシピカード 豆 同封 13g 200g 92℃; HARIO V60 01 サイズ; origami-kai Pinn 仕様.
EN: LEAVES COFFEE ROASTERS owner founder; leaves coffee roasters brew guide recipe card V60 13g 200g; leaves coffee roasters official site brewing recipe; "leaves_coffee_roasters" instagram recipe Pinn; "7.5g/sec" Leaves spiral; Ishii interview brewing philosophy; Stronghold interview Ishii; reddit "Leaves Coffee" recipe card; "Leaves Coffee" "13g" "200g" "1:30" Pinn; Hario V60 hole diameter.
YouTube searches: "YASUO ISHII LEAVES COFFEE ROASTERS"; "リーブスコーヒー 石井"; "Pinn Dripper Leaves"; "COUZOU COFFEE 石井康雄".
