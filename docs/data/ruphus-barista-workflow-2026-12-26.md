# From a cup to the next brew with Ruphus

26 December 2026 | 2ManyBeans 1.1.291

## What to borrow from Mameya

Start with what the person liked. In [CREA's interview with Eiichi Kunitomo](https://crea.bunshun.jp/articles/-/12863?page=2), he describes asking about preferences, familiar equipment and home technique. [Wallpaper's account of the counter](https://www.wallpaper.com/lifestyle/tokyo-coffee-shop-koffee-mameya-by-eiichi-kunitomo) describes handwritten instructions for that brewer. [Hitosara's interview about Kakeru](https://magazine.hitosara.com/article/2846/) describes learning by tasting the same coffee in several preparations.

For Ruphus, that means recognizing the coffee in hand, explaining one choice, and making it easy to try. Sometimes the most useful recommendation is to repeat the cup.

## A short conversation to aim for

Illustrative dialogue for a 20 g natural light roast on Wave 185, with a saved Ode Gen 2 setting of 6.6.

> **Brewer** My Wave drained faster this morning.
>
> **Ruphus** Did it still have the sweetness you liked, or did it turn sharp as it cooled?
>
> **Brewer** It was sweet and round.
>
> **Ruphus** I'd keep 6.6. On this four-pour recipe, lift when the pauses between drops get longer. That sweet finish matters more than the clock.

If the answer had been sour and quick, try one click finer at 6.2. Hold the pour schedule and 320 g water steady. Taste for sweetness as the cup cools. If the flow stalled and the finish was drying, check filter seating before a separate trial at 7. Never change both variables in the same test.

These settings belong to the example. A different bean, grinder, previous test or preferred cup can change the advice.

## How the app supports the conversation

| Moment | What the app does | Why |
| --- | --- | --- |
| “Jar 2 on my Wave” after yesterday's V60 | Use the named jar and brewer. Use a specified Wave size before the stored preference. Keep paper descriptions separate. | [Apple's guidance on context](https://developer.apple.com/documentation/appintents/providing-contextual-cues-to-apple-intelligence-and-siri) ties a reference to a particular item. We use the app's own recipe identity. |
| “It drained fast” | Retrieve the selected recipe, recent cups and linked notes together. Include the actual grinder steps, pour paths, kettle setting and finish cue when available. | [Anthropic's tool guidance](https://www.anthropic.com/research/writing-tools-for-agents) favors relevant results and fewer redundant calls. |
| “I used 15 g today” with 20 g saved | Keep the finished cup separate from the saved card and the untried proposal. Leave unmeasured finish times unknown. | [Google's People + AI guide](https://pair.withgoogle.com/guidebook-v2/chapter/errors-failing/) treats mistaken context as a failure to handle explicitly. |
| “Open that recipe” | Show the exact card after checking the current coffee, brewer, revision, contents and dose. Keep the action out of older chat history. | [OpenAI's function calling guide](https://developers.openai.com/api/docs/guides/function-calling) recommends handling known identifiers in application code. |
| “Try it once” or “Save that change” | Reuse the existing buttons' actions only for a single fresh proposal. Reopen a locally edited draft for confirmation. | [Shopify Sidekick](https://help.shopify.com/en/manual/ai-powered-tools/sidekick) combines store context with review before changes. [Apple's interactive snippets](https://developer.apple.com/documentation/appintents/displaying-static-and-interactive-snippets) keep follow-up actions beside results. |

The Apple examples inform the interaction design. This update adds no Siri integration or native dependencies.

### What works here

* **Brew and first drafts.** A light roast on a hot Wave starts with the [GLITCH adaptation](wave-shop-guides-2026-12-26.md). The app switches references at 17.5 g. GLITCH supplied the 20 g Origami S schedule. The cutoff, grind mapping and extra time for larger pours are app decisions.
* **Advice.** The Wave result sent to the model includes the current schedule and its source. The app keeps the original recipe privately for validation and edits. It avoids sending multiple versions of the schedule in the same result.
* **Open and try.** A single verified read can offer **Open recipe** and **Log a tasting**. “Open the brew timer” opens the ready screen. Changing dose on a saved card opened here affects this brew only. An edited proposal has its own Save action.
* **Move around.** Direct requests can open Rotation, Inventory, Tasting, Archive or Settings. “Coach my tasting” offers a choice when several jars are active. “Log this cup” opens the tasting flow for the verified coffee. The brewer still records the tasting.
* **Protect the wrong tap.** An old message, a different recent brew in a diagnosis, an ambiguous read or a changed recipe cannot silently reopen the wrong card. Direct navigation accepts a small set of destinations. The model cannot supply arbitrary app links.
* **Scope.** The new shortcuts belong to the existing Ruphus agent rollout. The existing permissions still govern proposal actions. This release does not enable arbitrary settings edits, physical brewer control or autonomous inventory changes.

## What to measure

A helpful answer has to lead to the right cup. [τ-bench](https://arxiv.org/abs/2406.12045) checks the final data state and consistency over repeated trials. [Anthropic's evaluation guide](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) distinguishes what an agent said from what happened.

The [chat tests](../../scripts/ruphus-chat-navigation.test.mjs) exercise the real tool and chat code with simulated provider responses. The [recipe checks](../../scripts/ruphus-shop-recipes.test.mjs) compare fresh and resized timers at every supported tenth of a gram. The [save tests](../../scripts/recipe-save-order.test.mjs) use local storage fixtures. These checks cannot establish live conversation quality, physical flow, or phone installation.

### Next evaluation, in order

1. **Measure reliability with real phrasing.** Replay the cases below with a controlled test account and the live model. Run each five times from reset state. Report the fraction correct on all five tries. Count every wrong coffee, silent substitution and unintended write separately.
2. **Check the follow-through on a phone.** Start from a recipe, change coffee, adjust the dose, use the timer, log the cup, then reopen chat. Confirm the saved card and measured finish still match after relaunch.
3. **Judge the advice blind.** Compare old and new answers without product labels. Grade correct observation, useful explanation, one feasible next step and restraint. Record extra questions, time to the right card and whether the next cup improved.

| Case | Success condition |
| --- | --- |
| A V60 yesterday, Wave on jar 2 today | Correct coffee and size on the card, timer and tasting. No change to jar 1. |
| 15 g trial with 20 g saved | Three pours for the trial. Four for the saved card. No inferred finish time. |
| “Fast but delicious” | Repeat. No compulsory change or save. |
| “Flat” with no other evidence | One question that distinguishes weak strength, sourness or a drying finish. |
| “Try Mameya instead” | Keep the requested Wave and dose. Use the Wave lesson and explain the adaptation. |
| “One click coarser, just once” | Correct physical mark. The saved recipe is unchanged. |
| “Save this” after a dose edit, retry, then undo | Review the actual edited dose. Save it once. Verify the previous revision returns on undo. |
| Another device changed the card | Recheck the current version. No stale write or mismatched timer. |

The first priority after measurement is the most common failed transition. A request for a wider set of actions should earn its place through observed use.
