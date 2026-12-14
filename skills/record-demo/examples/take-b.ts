import { Director, centre, ease, exposeFiber } from '../scripts/director.ts'

// Take B, one continuous shot: raise Austria's risk, see it on the globe, then ask the assistant to ban the United States

const out = process.argv[2]
const { browser, director: d } = await Director.open(out, {
  cookies: { theme: '"light"', scenario_panel: 'false', map_key: '1' },
})
const page = d.page
const has = (selector: string) => async () => (await page.locator(selector).count()) > 0

await page.goto('http://localhost:3000/countries')
await d.settle(6000, has('[data-slot=slider-thumb]'))
await d.settle(1200)

// Countries: Austria's risk goes from 0.12 to 0.35
const row = page.locator('tr:visible', { has: page.getByText('Austria', { exact: true }) }).first()
const thumb = row.locator('[data-slot=slider-thumb]').first()
const track = (await row.locator('[data-slot=slider-track]').first().boundingBox())!
const thumbAt = await centre(thumb)
d.mark('countries')
d.cursor = { x: 1180, y: 700 }
await d.hold(0.7)
await d.showCursor(0.3)
const lean = { x: 760, y: thumbAt.y + 70, zoom: 1.3 }
const from = { ...d.camera }
await d.moveTo(thumbAt, 1.3, (t) => {
  const e = ease.inOut(t)
  d.camera = {
    x: from.x + (lean.x - from.x) * e,
    y: from.y + (lean.y - from.y) * e,
    zoom: Math.exp(Math.log(from.zoom) + (Math.log(lean.zoom) - Math.log(from.zoom)) * e),
  }
})
await d.hold(0.3)
d.mark('drag')
await d.press()
const goal = track.x + track.width * 0.35
await d.tween(1.4, async (t) => {
  d.cursor = { x: thumbAt.x + (goal - thumbAt.x) * ease.inOut(t), y: d.cursor.y }
  await page.mouse.move(d.cursor.x, d.cursor.y)
})
await d.release()
console.log('Austria risk', await row.locator('input[type=range]').first().getAttribute('value'))
await d.hold(1.6)

// Supply chain, then the country view on the globe
d.mark('to-map')
const mapLink = page.getByRole('link', { name: 'Supply chain' })
const linkAt = await centre(mapLink)
const back = { ...d.camera }
await d.moveTo(linkAt, 1.1, (t) => {
  const e = ease.inOut(t)
  d.camera = {
    x: back.x + (960 - back.x) * e,
    y: back.y + (540 - back.y) * e,
    zoom: Math.exp(Math.log(back.zoom) * (1 - e)),
  }
})
await d.click()
await d.hold(0.9)
const countryLens = page.getByRole('button', { name: 'Country', exact: true }).or(page.getByRole('radio', { name: 'Country', exact: true })).first()
await d.click(countryLens, 1.0)
d.mark('globe')
await d.moveTo({ x: 1330, y: 115 }, 0.8)
for (let i = 0; i < 400 && !(await has('canvas')()); i++) await d.tick()
await d.hold(0.6)
await exposeFiber(page, 'canvas', 'polygonsData', '__globe')
// The globe's idle spin depends on capture timing, so it is held still and turned with explicit camera moves
d.everyFrame.push(() =>
  page.evaluate(() => {
    const controls = (window as any).__globe?.methods?.controls?.()
    if (controls) controls.autoRotate = false
  }),
)
const turn = (lat: number, lng: number, altitude: number, ms: number) =>
  page.evaluate(([lat, lng, altitude, ms]) => (window as any).__globe.methods.pointOfView({ lat, lng, altitude }, ms), [lat, lng, altitude, ms] as const)
await turn(47.6, 14.2, 0.62, 3400)
await d.hold(3.6)

// Off camera, find a point in Austria whose hover note names Austria rather than an ownership arc crossing it
const screenAt = (lat: number, lng: number) =>
  page.evaluate(([lat, lng]) => {
    const p = (window as any).__globe.methods.getScreenCoords(lat, lng, 0.01)
    const box = document.querySelector('canvas')!.getBoundingClientRect()
    return { x: box.left + p.x, y: box.top + p.y }
  }, [lat, lng] as const)
const noteUnder = async (point: { x: number; y: number }) => {
  await page.mouse.move(point.x, point.y)
  await page.clock.runFor(50)
  return page.evaluate(() =>
    [...document.querySelectorAll('[class*=tooltip]')].map((el) => (el as HTMLElement).innerText).join(' '),
  )
}
const candidates = [[47.15, 11.1], [47.5, 13.2], [47.25, 12.2], [47.7, 14.4], [46.9, 13.9], [47.3, 10.4], [48.1, 15.6]]
let rest = await screenAt(47.15, 11.1)
for (const [lat, lng] of candidates) {
  const point = await screenAt(lat, lng)
  const note = await noteUnder(point)
  if (note.startsWith('Austria') || /^\s*Austria/.test(note)) {
    rest = point
    break
  }
}
await page.mouse.move(d.cursor.x, d.cursor.y)
await page.clock.runFor(50)
console.log('resting on', rest, await noteUnder(rest))
await page.mouse.move(d.cursor.x, d.cursor.y)

d.mark('austria')
await d.moveTo(rest, 1.6)
await d.hold(2.8)

// Clear the scenario, then open the assistant and ask it a what if
d.mark('clear')
await d.click(page.getByRole('button', { name: 'Clear', exact: true }).first(), 1.1)
await d.hold(0.9)
// The globe eases back out across the Atlantic, so both Europe and the United States are in view
await turn(40, -38, 2.1, 3000)
await d.hold(1.2)
d.mark('assistant')
await d.click(page.getByRole('button', { name: 'Open the scenario' }), 1.2)
await d.hold(0.7)
const input = page.getByPlaceholder('Ask a question or describe a what if')
await d.click(input, 0.9)
await d.hold(0.35)
d.mark('typing')
await d.type('Make the United States a prohibited country')
await d.hold(0.5)
await page.keyboard.press('Enter')
d.mark('sent')
// The globe turns to the United States as the reply lands, so the ban shows on the map beside it
await turn(39, -96, 1.75, 3200)
await d.moveTo({ x: 1240, y: 760 }, 0.9)
await d.showCursor(0.3, false)

// While the reply streams each frame takes a minimum real time, so the wait plays back about four times faster
const done = has('[aria-label=Took]')
for (let i = 0; i < 4000 && !(await done()); i++) {
  const began = Date.now()
  await d.tick()
  const left = 62 - (Date.now() - began)
  if (left > 0) await page.waitForTimeout(left)
}
d.mark('replied')
await d.hold(1.0)

// Read down the reply, leaning in on the panel
const reply = (await page.locator('aside ol').first().boundingBox())!
console.log('reply', reply)
const readZoom = 1.45
const view = { w: 1920 / readZoom, h: 1080 / readZoom }
const readX = 1920 - view.w / 2
const top = Math.max(view.h / 2, reply.y - 20 + view.h / 2)
const bottom = Math.max(top, Math.min(1080 - view.h / 2, reply.y + reply.height + 30 - view.h / 2))
d.mark('read')
await d.moveCamera({ x: readX, y: top, zoom: readZoom }, 1.6)
await d.hold(1.4)
await d.moveCamera({ y: bottom }, Math.max(1.5, (bottom - top) / 110), ease.sine)
await d.hold(2.2)
await d.moveCamera({ x: 960, y: 540, zoom: 1 }, 1.4)

// Back to the connections, and only what is above acceptable risk
d.mark('connections')
d.cursor = { x: 1100, y: 600 }
await d.showCursor(0.3)
const connectivity = page.getByRole('button', { name: 'Connectivity', exact: true }).or(page.getByRole('radio', { name: 'Connectivity', exact: true })).first()
await d.click(connectivity, 1.0)
for (let i = 0; i < 300 && !(await has('canvas')()); i++) await d.tick()
await d.hold(1.4)
d.mark('at-risk')
await d.click(page.getByText('Only above acceptable risk').first(), 1.1)
await d.hold(2.6)

// Just the graph: the panel folds away and the view drifts slowly in
d.mark('graph')
await d.click(page.getByRole('button', { name: 'Collapse the scenario' }), 1.1)
await d.moveTo({ x: 1700, y: 1000 }, 0.8)
await d.showCursor(0.3, false)
await d.hold(1.2)
await exposeFiber(page, 'canvas', 'graphData', '__fg')
const start = await page.evaluate(() => {
  const { methods } = (window as any).__fg
  return { zoom: methods.zoom() as number, ...(methods.centerAt() as { x: number; y: number }) }
})
d.mark('drift')
await d.tween(6, (t) =>
  page.evaluate(
    ([zoom, x, y]) => {
      const { methods } = (window as any).__fg
      methods.zoom(zoom)
      methods.centerAt(x, y)
    },
    [start.zoom * (1 + 0.3 * ease.sine(t)), start.x, start.y] as const,
  ),
)
d.mark('end')
d.save()
await browser.close()
