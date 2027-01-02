# Studio Product Shot, January 1, 2027

Studio keeps the lettering from the selected photo. It never asks an image model to redraw a package.
The [earlier comparison](2027-01-01-product-shot.md) documents why a generated label was unsafe.

## How the preview works

The editor requests a WebP preview with `previewStyle: "studio"`. Only that request returns a treatment name.

| Treatment | What appears in the preview |
| --- | --- |
| `studio` | The photographed package, with perspective, light and shadow adjustments. |
| `pouch` | A single photographed sticker fitted to an [unprinted black pouch](../../api/_lib/models/README.md). The editor discloses the replacement body. |
| `cutout` | The original isolated package if the angle is unreliable or a finish is unavailable. |

Gemini 4 Neon High recommended keeping the actual package surface and checking for print outside a sticker.
The pouch path requires a dark heat seal, a tall neutral sticker, consistent edges and a clear foreground.
Separate badges, a second label or a line of small date characters can rule it out.
The server checks the sticker border in 380 places, then samples its print from the source.
It never uses an old generated label, OCR text or the bean name to draw characters.

A second outline can separate a narrow object above a dark lid. The lower masks must overlap by more than 93%.
A top-edge rejection can recover only if the second outline and pouch checks both pass.
An unsuitable photo returns the retake response. An ambiguous photo can still fool the outline or hide fine print.

The projection follows [inverse image mapping](https://docs.opencv.org/4.x/da/d54/group__imgproc__transform.html).
The server uses [Sharp operations](https://sharp.pixelplumbing.com/api-operation/) and a small pixel sampler. There is no OpenCV dependency or remote generation step.
Resampling and lighting can change color, spacing and contrast. Blurred text remains blurred.
Users can inspect the preview, keep the original or cancel. Approval stores the chosen result without rendering it again.

## Checks

The private comparison used the same 30 original package photos as the cutout review.
It included boxes, jars, clips, colored packaging, black pouches, bright backgrounds and uneven lighting.
The counts describe these photos only. They are not a general accuracy estimate.

| Check | Result |
| --- | --- |
| Local comparison | 25 photographed packages, 4 studio pouches and 1 retake. The earlier cutout returned 28 previews. |
| Size and compression | 14 photos were re-encoded at 800, 1600 and 2300 px with JPEG quality 79, 87 and 92 respectively. All 42 treatment choices matched. |
| Full camera front and separate stamp | The front kept the red foil label. The close-up alone prompted a retake. |
| Perspective | Opposite tapers kept both ends in frame. A jar lost the kettle behind its lid. |
| Synthetic print | Three colored sticker marks survived. Extra badges stayed visible on the complete package. A clipped sticker failed the pouch check. |
| Additional dates | 13 positions at each of 3 text sizes prevented pouch substitution. |
| Compatibility | The older WebP path retained its response shape and exact 775,000-pixel camera label test. Legacy JPEG requests still worked. |
| Browser | 38 photo and flow tests passed, including Chromium at 390 px and WebKit at 320 px with the private photos. |
| Firebase | Firestore and Storage emulator checks passed. Approvals preserved the original and preceding photo, usage and unrelated reservations. |
| Packaged function | Node 24 loaded four mapped assets in an isolated directory. Seven WebP files matched the local bytes. Two retake responses and one legacy cutout also matched. |

Browser plugin not available. Playwright exercised the picker, editor and card with mocked identity, scan responses and network writes.
The emulator tests used the actual storage and database emulators with fixture identities.
These checks did not exercise sign-in or the camera on a physical iPhone.

## Repeat or roll back

Run `npm test` from the repository root. The [fixture instructions](2027-01-01-product-shot.md#reproduce) cover both browser widths and the emulators.
The default checks use synthetic and demo images. Private fixtures stay outside the repository.

Deploy the API first. Earlier clients omit the style flag and retain their existing behavior.
Removing the client flag restores the previous cutout. Saved images and original uploads remain available.
Do not regenerate a collection in bulk. This version only processes a new preview request.
