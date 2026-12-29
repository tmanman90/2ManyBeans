# Compare cups with Ruphus

## Start in Chat

Tap **Coach my tasting** in a new chat or **Taste** in an existing conversation. You can also start in your own words. Use one to six cups. A cup can be a home brew without a timer or a coffee you have never added to inventory.

| Try this | Check |
| --- | --- |
| “Let’s taste my V60, Switch and Kalita brews of jar 2 together.” | The three brews use one coffee. Confirm their times and order. Opening B later must show the exact Switch session. |
| “I’m at Glitch doing a cupping of three coffees.” | Start with no inventory. Name the cups now or later. No bag or timer event gets created. |
| “A smells like jasmine, B is lemony and C reminds me of chocolate. Is B too acidic?” | Ruphus asks about a juicy finish versus an unpleasant sharpness. The question does not become a tasting note. |
| “B is actually really juicy now. C is heavier and the chocolate sticks around.” | Compare the quieter cup against C. Retain the first and second observations for their own cups. |
| “The V60 gets a 4, the Switch gets four and a half, and the Kalita is a three.” | Check all three scores in cup order. There should still be zero reviews. |
| “Save 3 reviews” | Reopen all three in Tasting → Reviews. Resubmitting the save must leave exactly three records. |
| “Actually, make cup C a 4” | Change C only. Undo restores C, including its notes. An ambiguous edit must leave all scores unchanged. |

## Other checks

- Try a single café coffee, a blind round, a planned home comparison, a brew linked to a recipe trial and a paused tasting. A draft can resume in its original chat for 24 hours.
- Change or review a matched brew elsewhere before saving. The remaining cups must stay unsaved. Try simultaneous saves and a replay after an interrupted response.
- Leave one cup unrated. A skipped cup needs a note. In a later chat, ask which cup you preferred. Refresh ratings from Reviews and avoid ranking a partially deleted set.
- In guided tasting, complete Balance. Check that **Rate your cup** opens its own question. Select 4, add half, verify 4.5, return to edit and save. Repeat with **Skip rating**. In a full chat review, verify the rating prompt and the saved value.
- Smell a brewed pour-over as served. At a hosted cupping the host controls the bowls and timing.

## Evidence and limits

The mobile checks used a disposable iPhone 17 Pro simulator on iOS 26.4, WebKit and Chromium. The simulator exercised the five tabs, a three-brew comparison, a café cupping, a score correction, Undo and the guided half-bean screen. The QA build used a temporary RevenueCat initializer fix in disposable simulator build products. The release contains web and server changes only.

The live suite used GPT-6 Luna through the app handlers with synthetic signed-in accounts and Firebase Auth and Firestore emulators. The coach receives curated material and cup observations. It has no tools to write a score. The application checks the requested ratings and saves all cups together after confirmation. These checks do not establish physical-device behavior or production account writes.

## Repeat

Run `npm test` for regression coverage. Use `node --test scripts/ruphus-flight.test.mjs` for the focused tests. With the isolated live harness configured, run `scripts/ruphus-barista-live.mjs` with the desired cases. The harness requires its test project and a metered model budget.

- Live conversation cases include `flightcontrast`, `flightnatural`, `flightcafe`, `flightsingle`, `flightmenu` and `flightblind`.
- Save and recovery cases include `flightretry`, `flightstale`, `flightfix`, `flighttrial`, `flightdeleted`, `flightpause` and `flightrecall`.
- Browser cases are `uiflighthome`, `uiflightcafe`, `uiflightsmall`, `uifullreview`, `uiwizardrating` and `uiwizardskip`.
