import { chromium, type CDPSession, type Locator, type Page } from 'playwright'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'

// Deterministic capture: the page runs on a fake clock that only moves one frame at a time,
// so every animation, the cursor and the camera land on exact 60 fps instants whatever capture costs

export const fps = 60
const frameMs = 1000 / fps
// The page is laid out at 1920 by 1080 CSS pixels and captured at three device pixels to each
export const width = 1920
export const height = 1080
const scale = 3

export type Vec = { x: number; y: number }
type Camera = { x: number; y: number; zoom: number }

export const ease = {
  inOut: (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  sine: (t: number) => -(Math.cos(Math.PI * t) - 1) / 2,
  out: (t: number) => 1 - (1 - t) ** 3,
  quint: (t: number) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2),
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

// Keeps the camera's view inside the page
export const clampCamera = ({ x, y, zoom }: Camera): Camera => {
  const z = Math.max(1, zoom)
  const w = width / z / 2
  const h = height / z / 2
  return { x: clamp(x, w, width - w), y: clamp(y, h, height - h), zoom: z }
}

// A soft arrow cursor drawn into the page so screenshots include it
const cursorScript = () => {
  const install = () => {
    if (document.getElementById('__cursor')) return
    const el = document.createElement('div')
    el.id = '__cursor'
    el.innerHTML = `<svg width="26" height="26" viewBox="0 0 26 26"><path d="M5 2.5 L5 21 L9.6 16.8 L12.7 23.6 L15.6 22.3 L12.6 15.6 L18.9 15.6 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`
    Object.assign(el.style, {
      position: 'fixed', left: '0', top: '0', zIndex: '2147483647', pointerEvents: 'none',
      transformOrigin: '5px 3px', filter: 'drop-shadow(0 1px 1.5px rgba(0,0,0,.25))', willChange: 'transform',
    })
    document.documentElement.appendChild(el)
  }
  ;(window as any).__cursorSet = (x: number, y: number, scale: number, opacity: number) => {
    install()
    const el = document.getElementById('__cursor')!
    el.style.transform = `translate(${x - 5}px, ${y - 3}px) scale(${scale})`
    el.style.opacity = String(opacity)
  }
}

// CSS animations run on the compositor's real clock, so each frame they are paused and set to the fake one
const syncAnimations = () => {
  const w = window as any
  const now = performance.now()
  const born: WeakMap<Animation, { at: number; from: number }> = (w.__born ??= new WeakMap())
  for (const a of document.getAnimations()) {
    if (a.id === '__keep') continue
    if (!born.has(a)) {
      born.set(a, { at: now, from: Number(a.currentTime ?? 0) })
      a.pause()
    }
    const { at, from } = born.get(a)!
    const t = from + (now - at)
    const end = a.effect?.getComputedTiming().endTime
    if (typeof end === 'number' && Number.isFinite(end) && t >= end) a.finish()
    else a.currentTime = t
  }
}

export class Director {
  frame = 0
  camera: Camera = { x: width / 2, y: height / 2, zoom: 1 }
  cursor: Vec = { x: width / 2, y: height / 2 }
  cursorScale = 1
  cursorOpacity = 0
  // Work to do on each frame before it is captured, such as moving a graph camera
  everyFrame: Array<() => Promise<void>> = []
  marks: Record<string, number> = {}
  cameraTrack: Camera[] = []
  restless = false

  constructor(
    readonly page: Page,
    readonly cdp: CDPSession,
    readonly out: string,
  ) {}

  // Starts a clean take in `out`, with cookies such as a light theme set on `origin` before the first load
  static async open(
    out: string,
    { origin = 'http://localhost:3000', cookies = {} }: { origin?: string; cookies?: Record<string, string> } = {},
  ) {
    rmSync(out, { recursive: true, force: true })
    mkdirSync(out, { recursive: true })
    const browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--font-render-hinting=none'],
    })
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale })
    await context.addCookies(
      Object.entries(cookies).map(([name, value]) => ({ name, value, url: origin })),
    )
    const page = await context.newPage()
    await page.clock.install({ time: new Date('2026-12-14T10:00:00Z') })
    await page.addInitScript(cursorScript)
    const cdp = await context.newCDPSession(page)
    return { browser, director: new Director(page, cdp, out) }
  }

  // Lets real work, such as layout workers and network replies, happen while the fake clock creeps on
  async settle(ms: number, until?: () => Promise<boolean>) {
    const started = Date.now()
    while (Date.now() - started < ms * 20) {
      await this.page.clock.runFor(frameMs)
      await this.page.waitForTimeout(15)
      if (until && (await until())) return
      if (!until && Date.now() - started > ms) return
    }
  }

  mark(name: string) {
    this.marks[name] = this.frame
  }

  async tick() {
    for (const work of this.everyFrame) await work()
    // A resting hand still moves a little, which keeps idle behaviour such as the globe turning at bay
    if (this.restless)
      await this.page.mouse.move(this.cursor.x + 0.15 * Math.sin(this.frame * 0.7), this.cursor.y + 0.15 * Math.cos(this.frame * 0.5))
    await this.page.clock.runFor(frameMs)
    await this.page.evaluate(syncAnimations)
    await this.page.evaluate(
      ([x, y, s, o]) => (window as any).__cursorSet(x, y, s, o),
      [this.cursor.x, this.cursor.y, this.cursorScale, this.cursorOpacity] as const,
    )
    // The camera is applied in post, since a scaled capture briefly changes the page's pixel ratio
    this.cameraTrack.push(clampCamera(this.camera))
    const shot = await this.page.screenshot({ type: 'jpeg', quality: 100, scale: 'device', caret: 'initial', animations: 'allow' })
    writeFileSync(`${this.out}/${String(this.frame).padStart(5, '0')}.jpg`, shot)
    this.frame++
  }

  async hold(seconds: number) {
    for (let i = 0; i < Math.round(seconds * fps); i++) await this.tick()
  }

  // Runs a frame by frame animation over the given time, with t from 0 to 1
  async tween(seconds: number, step: (t: number) => void | Promise<void>) {
    const frames = Math.max(1, Math.round(seconds * fps))
    for (let i = 1; i <= frames; i++) {
      await step(i / frames)
      await this.tick()
    }
  }

  async moveCamera(to: Partial<Camera>, seconds: number, curve = ease.inOut) {
    const from = { ...this.camera }
    const target = clampCamera({ ...from, ...to })
    await this.tween(seconds, (t) => {
      const e = curve(t)
      // Zoom moves on a log scale so it feels even throughout
      this.camera = {
        x: lerp(from.x, target.x, e),
        y: lerp(from.y, target.y, e),
        zoom: Math.exp(lerp(Math.log(from.zoom), Math.log(target.zoom), e)),
      }
    })
  }

  // The cursor glides along a gentle arc, and the real pointer follows so hover states show
  async moveTo(target: Vec | Locator, seconds = 0.9, alongside?: (t: number) => void) {
    const end = 'x' in target ? target : await centre(target)
    const start = { ...this.cursor }
    const bend = { x: (end.y - start.y) * 0.08, y: -(end.x - start.x) * 0.08 }
    await this.tween(seconds, async (t) => {
      const e = ease.inOut(t)
      const arc = Math.sin(Math.PI * e)
      this.cursor = { x: lerp(start.x, end.x, e) + bend.x * arc, y: lerp(start.y, end.y, e) + bend.y * arc }
      alongside?.(t)
      if (Math.round(t * 1000) % 3 === 0 || t === 1) await this.page.mouse.move(this.cursor.x, this.cursor.y)
    })
    await this.page.mouse.move(end.x, end.y)
  }

  async press() {
    await this.tween(0.08, (t) => void (this.cursorScale = lerp(1, 0.86, t)))
    await this.page.mouse.down()
  }

  async release() {
    await this.page.mouse.up()
    await this.tween(0.12, (t) => void (this.cursorScale = lerp(0.86, 1, ease.out(t))))
  }

  async click(target?: Vec | Locator, seconds = 0.9) {
    if (target) await this.moveTo(target, seconds)
    await this.press()
    await this.release()
  }

  async showCursor(seconds = 0.3, visible = true) {
    const from = this.cursorOpacity
    await this.tween(seconds, (t) => void (this.cursorOpacity = lerp(from, visible ? 1 : 0, t)))
  }

  // Types like a person: an even rhythm with small natural variations
  async type(text: string, perChar = 0.075) {
    const jitter = [1, 0.7, 1.3, 0.9, 1.1, 0.8, 1.4, 1, 0.75, 1.2]
    for (const [i, char] of [...text].entries()) {
      await this.page.keyboard.type(char)
      const pause = char === ' ' ? perChar * 1.3 : perChar * jitter[i % jitter.length]
      await this.hold(pause)
    }
  }

  save() {
    writeFileSync(`${this.out}/marks.json`, JSON.stringify({ frames: this.frame, width, height, scale, marks: this.marks }, null, 1))
    writeFileSync(`${this.out}/camera.json`, JSON.stringify(this.cameraTrack))
  }
}

export const centre = async (locator: Locator): Promise<Vec> => {
  const box = await locator.boundingBox()
  if (!box) throw new Error(`No box for ${locator}`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

// Finds a component's ref or props through React's fiber tree, starting from a DOM element it rendered near
export const exposeFiber = (page: Page, selector: string, prop: string, name: string) =>
  page.evaluate(
    ([selector, prop, name]) => {
      let el: any = document.querySelector(selector)
      while (el && !Object.keys(el).some((k) => k.startsWith('__reactFiber'))) el = el.parentElement
      let f: any = el[Object.keys(el).find((k) => k.startsWith('__reactFiber'))!]
      while (f && !(f.memoizedProps && prop in f.memoizedProps)) f = f.return
      ;(window as any)[name] = { methods: f.ref?.current, props: f.memoizedProps }
    },
    [selector, prop, name] as const,
  )
