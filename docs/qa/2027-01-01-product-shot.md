# Product Shot label verification, January 1, 2027

A new Product Shot uses the photographed package. The model identifies the outline.
Sharp copies the package into a square frame and places a soft contact shadow behind it.
The camera angle, reflections and any unreadable print remain as photographed.
The preview lets the owner keep the original or approve the cutout.

## What we compared

| Approach | Observation | Decision |
| --- | --- | --- |
| Previous image generation | The card showed Fillmore on a Fruit Cake box. Another result changed the origin and weight. | Remove the generation request. |
| Generative background edit | Even with instructions to protect the box, one trial changed Sweet Pastry to Sweet Pantry and invented Castillo Pink. | Reject it. |
| BiRefNet Lite | A good outline on the example took 7.1 seconds and about 9.6 GB peak memory locally. | Too much memory for this route. |
| IS-Net, 640 px | Mean mask overlap was 85.2% across 36 staged scenes. | The smaller model scored higher. |
| U²-Net P, 320 px | Mean mask overlap was 88.1% on the same scenes. The model weighs 4.6 MB. | Use its outline with a dark-scene adjustment and edge checks. |

The [image editing guide](https://developers.openai.com/api/docs/guides/image-generation) describes the limits of mask precision and text rendering.
Gemini 4 Neon High recommended keeping the original pixels. It also flagged payload size, packaging, concurrency, stale saves and quota cleanup.
The [model and license](../../api/_lib/models/README.md) ship only with the server function.
The pinned `onnxruntime-web` dependency runs it on one WebAssembly thread without a second external photo service.

The model comparison used native ONNX on a Mac. It measured intersection over union at a 0.5 threshold against known alpha masks.
Four existing demo bags and two synthetic packages each appeared in six scenes with different backgrounds, angles and framing.
These measurements compare the candidate models. They do not estimate success on customer photos.

## What we tested

- The final server code returned 34 cutouts from those 36 scenes. Two clipped bags triggered the retake message.
  All 5,503,680 fully opaque pixels across the 34 cutouts matched the corresponding source pixels.
  Median local time was 1.10 seconds for these small staged inputs.
- The original Fruit Cake JPEG measured 2880 × 3840. Both browser runs sent the correct front with the same decoded RGB pixels.
  Camera metadata was absent. The roast stamp alone failed the outline check.
- The label check locates an anchor in the print, then compares the entire 1550 × 500 panel.
  All 775,000 pixels matched and remained opaque through preview, approval and download from the Storage emulator.
- A noisy 2048 × 2048 input exercised the smaller 1200 px output. Both JSON bodies fit the [Vercel payload limit](https://vercel.com/docs/functions/limitations).
- An isolated copy of the Vercel function with its three mapped files reproduced the local WebP byte for byte.
  The model and runtime are absent from web and iOS client assets.

### Browser checks

The Browser plugin was unavailable. Playwright ran the real picker, editor and detail card at `http://localhost:31451/`.
The harness substituted identity, the scan and listing responses, and network writes.
The optional photo run used the real cutout code and private fixtures outside Git.

| Check | Result |
| --- | --- |
| Chromium, 390 × 844, stamp first | Front selected. Both actions visible after choosing the roast date. Keep Original retained the front. |
| WebKit, 320 × 844, front first | Both actions visible and tappable. Approving showed the WebP and preserved the selected date. |
| Existing bean | Cancel, interrupted upload, failed save, retry and an old-server JPEG did not silently replace the photo. |
| Storage and Firestore emulators | The owner could download both images. A staged replacement left the active URL working. Other reservations and scan usage survived. |
| Two independent browser sessions | A late lookup respected intervening corrections and explicit clears. |

## Reproduce

Run from the repository root with the locked dependencies and Playwright browsers installed.
The normal suite uses synthetic and demo assets.

```sh
npm run test:bean-autofill
npm test
```

For the optional private fixture run, use a directory containing the original `2-Photo-2.jpg` and `3-Photo-3.jpg`.
Set `BEAN_QA_WEBKIT` to the installed Playwright WebKit executable. Without it the second width uses Chromium.

```sh
BEAN_QA_PHOTOS=/private/fixture BEAN_QA_WEBKIT=/path/to/pw_run.sh \
  node --test scripts/bean-autofill-photo.test.mjs scripts/bean-autofill-flow.test.mjs
```

Start dedicated Firestore and Storage emulators for `demo-autofill-qa` with the repository rules.
Substitute the reported loopback ports. The second command also accepts `BEAN_QA_PHOTOS`.

```sh
export FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
export FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199
node --test scripts/bean-autofill.emulator.mjs
BEAN_QA_EMULATOR=1 node --test --test-name-pattern='Firebase emulators' scripts/bean-autofill-photo.test.mjs
```

The storage test uses Admin writes and a simulated owner for URL reads. It does not exercise production sign-in.

## Limits and release order

The high-resolution picker path accepts upright, single-scan JPEGs up to 3 MB and 4096 px per side.
Other inputs use the orientation-corrected scan or camera copy.
Large packages may be proportionally resized to fit the frame and network budget.
Resizing and older JPEG clients can change pixel values. No path draws new package lettering.

This model detects a prominent subject. It cannot guarantee every edge or distinguish every object from a coffee package.
Check the preview for clipped edges and retake with one package and space around it.
Failed isolation releases the reservation. A completed preview uses one free credit even if the owner chooses the original.
A disconnect may arrive after the server completes a preview.

Release the API before the new iOS bundle. Older clients still receive JPEGs.
If a preview must be disabled, keep original uploads available. A client rollback can leave the compatible API in place.
Do not mass-reprocess old generated images. A trustworthy correction requires the source photograph.
