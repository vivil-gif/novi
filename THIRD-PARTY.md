# Third-party software

NOVI is GPL-3.0-or-later because it ships a GPL build of FFmpeg. The license text is in `LICENSE`. NOVI's own source is the
repository each release is built from, at the tag with the same version. Check patent licensing for H.264 and H.265 in your country.

FFmpeg here is version 6.1.2, commit [4571c80b40](https://github.com/FFmpeg/FFmpeg/commit/4571c80b40), unchanged. Its source is there, the
[build scripts](https://github.com/BtbN/FFmpeg-Builds) fetch the source of every library in it, and the programs come from
[ffmpeg-ffprobe-static](https://github.com/descriptinc/ffmpeg-ffprobe-static). `build/parts.mjs` holds their exact fingerprints.

| Component | Used for | License |
|---|---|---|
| Electron (Chromium, Node.js) | Desktop shell | MIT and others |
| FFmpeg 6.1 with x264, x265, SVT-AV1, libvpx, zimg (`ffmpeg-ffprobe-static`) | All video work, HEIC encoding, BMP reading | GPL-3.0 |
| sharp / libvips | Image processing | Apache-2.0 / LGPL-3.0 |
| libheif, libde265 (`libheif-js`) | Reading HEIC | LGPL-3.0 |
| ExifTool with Strawberry Perl (`exiftool-vendored.exe`) | Metadata | Artistic / GPL |
| BiRefNet lite, by Peng Zheng and others (`models/birefnet-lite`) | Removing backgrounds | MIT, license beside the model |
| ONNX Runtime with DirectML (`onnxruntime-node`) | Running that model | MIT; DirectML.dll and dxcompiler.dll under Microsoft's and LLVM's terms |
| pdf-lib | PDF output | MIT |
| electron-updater, with builder-util-runtime, fs-extra, js-yaml, lazy-val, lodash, tiny-typed-emitter, semver, graceful-fs, sax and others | Updates | MIT, ISC, BlueOak-1.0.0 |
| React, Lucide icons, Inter and Baloo Bhaijaan 2 typefaces | Interface | MIT, ISC, OFL-1.1 |
