# Package outline

`u2netp.onnx` is an unmodified copy of the small [U²-Net model](https://github.com/xuebinqin/U-2-Net) by Xuebin Qin and colleagues. The [rembg release](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx) distributes the ONNX conversion. See the included [Apache 2.0 license](LICENSE).

SHA-256 `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8`

The server uses the first 320 × 320 saliency map as an outline. The supplied photograph is the only source of lettering. Older clients receive the original package cutout.

Studio previews normally straighten and relight the photographed package. A matching black pouch with a single pale sticker can use a blank studio body. The server projects the photographed sticker onto that body.

[`pouch.webp`](../studio/pouch.webp) was generated once from a text description of an unbranded bag. It contains no label, customer image or customer data. Product Shot makes no image generation requests.

SHA-256 `9de5452fca2e5648a89ce7665a088e0d7346b84d30529bcaa82c19dc3da4785d`

Keep the model, WebAssembly runtime and blank pouch in the Vercel function and out of the web and iOS bundles.
