import sharp from 'sharp'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

// Cuts takes together in order: applies each frame's camera, crossfades between takes, fades in from and out to black,
// then encodes one 4K60 master
// bun edit.ts <out.mp4> <take-dir>... [--crossfade 30] [--fade-in 24] [--fade-out 96] [--black 30] [--preview from:to]

type Camera = { x: number; y: number; zoom: number }
type Take = { dir: string; start: number; length: number; camera: Camera[]; perCss: number; source: { w: number; h: number } }
type Shot = { take: Take; frame: number }
type Plan = { first: Shot | null; second?: Shot; mix: number; light: number }

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    crossfade: { type: 'string', default: '30' },
    'fade-in': { type: 'string', default: '24' },
    'fade-out': { type: 'string', default: '96' },
    black: { type: 'string', default: '30' },
    preview: { type: 'string' },
  },
})
const [output, ...dirs] = positionals
if (!output || dirs.length === 0) throw new Error('Usage: bun edit.ts <out.mp4> <take-dir>...')

const fps = 60
const out = { w: 3840, h: 2160 }
const crossfade = Number(values.crossfade)
const fadeIn = Number(values['fade-in'])
const fadeOut = Number(values['fade-out'])
const black = Number(values.black)

// Each take starts a crossfade's length before the one before it ends
const takes = dirs.reduce<Take[]>((list, dir) => {
  const meta = JSON.parse(readFileSync(`${dir}/marks.json`, 'utf8'))
  const camera: Camera[] = JSON.parse(readFileSync(`${dir}/camera.json`, 'utf8'))
  const previous = list.at(-1)
  const start = previous ? previous.start + previous.length - crossfade : 0
  const source = { w: meta.width * meta.scale, h: meta.height * meta.scale }
  return [...list, { dir, start, length: camera.length, camera, perCss: meta.scale, source }]
}, [])
const last = takes.at(-1)!
const end = last.start + last.length
const total = end + black
const smooth = (t: number) => t * t * (3 - 2 * t)

const plan = (n: number): Plan => {
  const showing = takes.filter((t) => n >= t.start && n < t.start + t.length)
  const [first, second] = showing.map((take) => ({ take, frame: n - take.start }))
  if (!first) return { first: null, mix: 0, light: 0 }
  const mix = second ? smooth((second.frame + 1) / (crossfade + 1)) : 0
  const light = smooth(Math.min(1, n / fadeIn, (end - n) / fadeOut))
  return { first, second, mix, light }
}

const render = async ({ take, frame }: Shot): Promise<Buffer> => {
  const file = `${take.dir}/${String(frame).padStart(5, '0')}.jpg`
  const { x, y, zoom } = take.camera[frame]!
  if (zoom === 1) return sharp(file).resize(out.w, out.h, { kernel: 'lanczos3' }).raw().toBuffer()
  // Scale the whole capture so the camera's view is output sized, then cut that view out
  const scale = (zoom * out.w) / take.source.w
  const w = Math.round(take.source.w * scale)
  const h = Math.round(take.source.h * scale)
  const left = Math.min(w - out.w, Math.max(0, Math.round((x * take.perCss - take.source.w / zoom / 2) * scale)))
  const top = Math.min(h - out.h, Math.max(0, Math.round((y * take.perCss - take.source.h / zoom / 2) * scale)))
  return sharp(file).resize(w, h, { kernel: 'lanczos3' }).extract({ left, top, width: out.w, height: out.h }).raw().toBuffer()
}

const blank = Buffer.alloc(out.w * out.h * 3)

const compose = async (n: number): Promise<Buffer> => {
  const { first, second, mix, light } = plan(n)
  if (!first || light === 0) return blank
  const base = await render(first)
  const over = second ? await render(second) : null
  if (!over && light === 1) return base
  const result = Buffer.allocUnsafe(base.length)
  for (let i = 0; i < base.length; i++) {
    const value = over ? base[i]! + (over[i]! - base[i]!) * mix : base[i]!
    result[i] = value * light + 0.5
  }
  return result
}

// A preview renders a stretch of output frames at 1080p, quickly
const range = (values.preview ? values.preview.split(':').map(Number) : [0, total]).map((n) => Math.min(total, n))
const encoder = spawn(
  'ffmpeg',
  [
    '-v', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${out.w}x${out.h}`, '-r', String(fps), '-i', '-',
    '-vf', `${values.preview ? 'scale=1920:1080:flags=lanczos,' : ''}scale=out_color_matrix=bt709:out_range=tv,format=yuv420p`,
    '-c:v', 'libx264', '-preset', values.preview ? 'veryfast' : 'slow', '-crf', values.preview ? '20' : '14',
    '-profile:v', 'high', '-tune', 'animation',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-movflags', '+faststart', output,
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] },
)

const ahead = 10
const pending = new Map<number, Promise<Buffer>>()
const started = Date.now()
for (let n = range[0]!; n < range[1]!; n++) {
  for (let k = n; k < Math.min(range[1]!, n + ahead); k++) if (!pending.has(k)) pending.set(k, compose(k))
  const frame = await pending.get(n)!
  pending.delete(n)
  if (!encoder.stdin.write(frame)) await new Promise((resolve) => encoder.stdin.once('drain', resolve))
  if (n % 300 === 0) console.log(`frame ${n} of ${range[1]}, ${((Date.now() - started) / 1000).toFixed(0)}s`)
}
encoder.stdin.end()
await new Promise((resolve) => encoder.on('close', resolve))
console.log(`done: ${total} frames, ${(total / fps).toFixed(2)}s`)
