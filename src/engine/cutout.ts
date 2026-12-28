import { existsSync, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { default as sharp, type Sharp } from 'sharp'
import { UserError } from './util'

/* Background removal, all on this PC. BiRefNet lite does the work, on the graphics card when Windows can use it and on the processor otherwise.
   If it cannot run at all, the person is told why instead of getting a rough result. */

const M = 1024
const MODEL = path.join('models', 'birefnet-lite', 'model_fp16.onnx')
const modelFile = () => [path.join(process.resourcesPath ?? '', MODEL), path.join(__dirname, '..', MODEL)].find((p) => existsSync(p))
let main: Promise<{ ort: any; s: any; on: 'gpu' | 'cpu' }> | null = null
/** Left behind if the graphics driver takes the whole engine down, so that the next try uses the processor. */
const trial = () => path.join(process.env.NOVI_TMP ?? os.tmpdir(), 'gpu-trial')
async function open(on: 'gpu' | 'cpu') {
  const file = modelFile()
  if (!file) throw new UserError('A required component is missing: model_fp16.onnx. Reinstall NOVI.')
  const ort = require('onnxruntime-node')
  const s = await ort.InferenceSession.create(file, on === 'gpu'
    ? { executionProviders: ['dml'], enableMemPattern: false, executionMode: 'sequential', graphOptimizationLevel: 'basic', logSeverityLevel: 3 }
    : { executionProviders: ['cpu'], enableMemPattern: false, enableCpuMemArena: false, intraOpNumThreads: Math.max(1, Math.min(8, os.cpus().length >> 1)), logSeverityLevel: 3 })
  return { ort, s, on }
}
let line: Promise<unknown> = Promise.resolve()
/** One picture at a time: the model needs gigabytes while it works. */
const infer = (input: Float32Array): Promise<Float32Array> => { const r = line.then(() => inferNow(input)); line = r.catch(() => {}); return r }
async function inferNow(input: Float32Array): Promise<Float32Array> {
  const go = async (on: 'gpu' | 'cpu') => {
    if (main && (await main.catch(() => null))?.on !== on) main = null
    main ??= open(on)
    const { ort, s } = await main
    const res = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, M, M]) })
    const out: Float32Array = res[s.outputNames[0]].data
    if (!Number.isFinite(out[0]) || !Number.isFinite(out[out.length >> 1])) throw new Error('unusable result')
    return out
  }
  const gpu = process.env.NOVI_CUTOUT !== 'cpu' && !existsSync(trial())
  if (gpu) {
    try {
      await fs.mkdir(path.dirname(trial()), { recursive: true }); await fs.writeFile(trial(), '')
      const out = await go('gpu')
      await fs.rm(trial(), { force: true })
      return out
    } catch { main = null } // the marker stays: no second try on this graphics card while NOVI runs
  }
  return go('cpu').catch((e) => { main = null; throw e })
}
/** Which model made the last mask; the tests read it. */
export let last = ''
export async function subjectMask(img: Sharp, width: number, height: number): Promise<Buffer> {
  try {
    if (process.env.NOVI_CUTOUT === 'none') throw new Error('asked to fail')
    const px = await img.clone().flatten({ background: '#fff' }).removeAlpha().toColourspace('srgb').resize(M, M, { fit: 'fill', kernel: 'linear' }).raw().toBuffer()
    const input = new Float32Array(3 * M * M), mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225]
    for (let i = 0; i < M * M; i++) for (let c = 0; c < 3; c++) input[c * M * M + i] = (px[i * 3 + c] / 255 - mean[c]) / std[c]
    const out = await infer(input), mask = Buffer.alloc(M * M)
    for (let i = 0; i < mask.length; i++) mask[i] = Math.round(255 / (1 + Math.exp(-out[i])))
    if (process.env.NOVI_HOLES !== 'keep') fillHoles(px, mask, M)
    last = `birefnet ${(await main!).on}`
    return await sharp(mask, { raw: { width: M, height: M, channels: 1 } }).resize(width, height, { fit: 'fill', kernel: 'cubic' }).extractChannel(0).raw().toBuffer()
  } catch (e) {
    if (process.env.NOVI_CUTOUT) console.error('cutout failed:', (e as Error).message)
    if (e instanceof UserError) throw e
    throw new UserError('The background could not be removed. This needs a few gigabytes of free memory, so close some programs and try again.')
  }
}

/** The model sometimes takes dark or odd-colored parts inside the subject, such as eyes, for openings. An opening shows the background,
    so a small enclosed one whose colors do not appear in the background around the subject is part of the subject and gets filled.
    When the colors are only similar (dark eyes in a dark room), the model's own doubt decides: inside a real opening it is certain somewhere. */
export function fillHoles(px: Uint8Array, mask: Uint8Array, n: number) {
  const SOLID = 230, area = n * n, seen = new Uint8Array(area), queue = new Int32Array(area)
  const flood = (from: number) => { // one connected patch that is not solid; its pixels are left in queue
    let head = 0, tail = 0, edge = false
    queue[tail++] = from; seen[from] = 1
    while (head < tail) {
      const i = queue[head++], x = i % n, y = (i / n) | 0
      if (!x || !y || x === n - 1 || y === n - 1) edge = true
      for (const j of [x ? i - 1 : -1, x < n - 1 ? i + 1 : -1, y ? i - n : -1, y < n - 1 ? i + n : -1]) if (j >= 0 && !seen[j] && mask[j] < SOLID) { seen[j] = 1; queue[tail++] = j }
    }
    return { size: tail, edge }
  }
  const bin = (i: number) => ((px[i * 3] >> 4) << 8) | ((px[i * 3 + 1] >> 4) << 4) | (px[i * 3 + 2] >> 4)
  const fine = (i: number) => ((px[i * 3] >> 3) << 10) | ((px[i * 3 + 1] >> 3) << 5) | (px[i * 3 + 2] >> 3)
  const count = new Uint32Array(4096), exact = new Uint32Array(32768), holes: Int32Array[] = []
  let outside = 0, subject = 0
  for (let i = 0; i < area; i++) {
    if (mask[i] >= SOLID) { subject++; continue }
    if (seen[i]) continue
    const { size, edge } = flood(i)
    if (!edge) holes.push(queue.slice(0, size))
    else for (let k = 0; k < size; k++) if (mask[queue[k]] < 26) { count[bin(queue[k])]++; exact[fine(queue[k])]++; outside++ }
  }
  if (!outside) return
  const known = new Uint8Array(4096), enough = Math.max(6, outside * 0.0002) // background colors, each with its neighbors
  for (let c = 0; c < 4096; c++) if (count[c] >= enough) for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let d = -1; d < 2; d++) {
    const R = (c >> 8) + a, G = ((c >> 4) & 15) + b, B = (c & 15) + d
    if (R >= 0 && G >= 0 && B >= 0 && R < 16 && G < 16 && B < 16) known[(R << 8) | (G << 4) | B] = 1
  }
  for (const h of holes) {
    if (h.length > subject * 0.08) continue
    let same = 0, equal = 0, sum = 0, least = 255
    for (const i of h) { same += known[bin(i)]; if (exact[fine(i)] >= enough) equal++; sum += mask[i]; least = Math.min(least, mask[i]) }
    const doubtful = h.length > subject * 0.002 && least > 3 && sum > h.length * 60 && equal < h.length * 0.4
    if (same > h.length * 0.5 && !doubtful) continue
    // Fill it, and the soft rim that climbs back up to solid.
    let rim = [...h]
    for (let step = 0; step < 8 && rim.length; step++) {
      const next: number[] = []
      for (const i of rim) { const x = i % n; for (const j of [x ? i - 1 : -1, x < n - 1 ? i + 1 : -1, i - n, i + n]) if (j >= 0 && j < area && mask[j] >= SOLID && mask[j] < 255) { mask[j] = 255; next.push(j) } }
      rim = next
    }
    for (const i of h) mask[i] = 255
  }
}
