// Fetches the background model and makes sure it and FFmpeg are exactly the files NOVI was tested with. node build/parts.mjs
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, renameSync, rmSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
const parts = [
  { file: 'models/birefnet-lite/model_fp16.onnx', sha: 'd39b897ceb16ae654c1731f3dba0cf9b368d9cae74b5a57459b455cc8bfec402', from: 'https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/de15b22ba131738a16dff04aab8bdf8dc32e3ac1/onnx/model_fp16.onnx' },
  { file: 'node_modules/ffmpeg-ffprobe-static/ffmpeg.exe', sha: '4b3a7a7c41a4064a8738536da6a304371c1fdc567c599ccb768bebd49ccdb9fb' },
  { file: 'node_modules/ffmpeg-ffprobe-static/ffprobe.exe', sha: 'c75d3ea9d6ab334ee2e90f15232af80aeac24d8a3185cd6ba19680acb8f43732' },
]
const sum = async (f) => { const h = createHash('sha256'); await pipeline(createReadStream(f), h); return h.digest('hex') }
for (const { file, sha, from } of parts) {
  if (!existsSync(file)) {
    if (!from) throw new Error(`${file} is missing. Run: npm rebuild ffmpeg-ffprobe-static`)
    const res = await fetch(from), tmp = file + '.part'
    if (!res.ok) throw new Error(`${file}: the download answered ${res.status}`)
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp))
    if ((await sum(tmp)) !== sha) { rmSync(tmp); throw new Error(`${file}: the download is not the expected file`) }
    renameSync(tmp, file)
  } else if ((await sum(file)) !== sha) throw new Error(`${file} is not the expected file`)
  console.log('ok  ' + file)
}
