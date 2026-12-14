import { Director, ease, exposeFiber } from '../scripts/director.ts'

// Take A: the whole network, a slow flight into its worst issue, then that issue's breakdown

const out = process.argv[2]
const { browser, director: d } = await Director.open(out, {
  cookies: { theme: '"light"', scenario_panel: 'false', map_key: '1' },
})
const page = d.page
const target = 'part:heavy-fuel-engine'
// The issue sits between its engine, the powerplant it feeds and the single maker behind both
const framing = ['part:heavy-fuel-engine', 'part:uas-powerplant', 'manufacturer:austro-engine', 'part:exhaust-system']

await page.goto('http://localhost:3000/supply-chain')
await d.settle(8000, async () => (await page.locator('canvas').count()) > 0)
await d.settle(2500)
await exposeFiber(page, 'canvas', 'graphData', '__fg')

const graph = await page.evaluate((framing) => {
  const { methods, props } = (window as any).__fg
  const at = (id: string) => props.graphData.nodes.find((n: any) => n.id === id)
  const points = framing.map(at).filter(Boolean)
  return {
    zoom: methods.zoom() as number,
    centre: methods.centerAt() as { x: number; y: number },
    focus: {
      x: points.reduce((s: number, n: any) => s + n.x, 0) / points.length,
      y: points.reduce((s: number, n: any) => s + n.y, 0) / points.length,
    },
    found: points.map((n: any) => n.id),
  }
}, framing)
console.log(graph)

const setView = (zoom: number, x: number, y: number) =>
  page.evaluate(([zoom, x, y]) => {
    const { methods } = (window as any).__fg
    methods.zoom(zoom)
    methods.centerAt(x, y)
  }, [zoom, x, y] as const)

// The view starts a touch wider than fitted, so the flight has room to build
const startZoom = graph.zoom * 0.92
const endZoom = 33
await setView(startZoom, graph.centre.x, graph.centre.y)
d.mark('overview')
await d.hold(1.6)

// Zoom moves on a log scale while the issue drifts to the centre, as a camera flying in would
d.mark('flight')
const offset = { x: (graph.focus.x - graph.centre.x) * startZoom, y: (graph.focus.y - graph.centre.y) * startZoom }
await d.tween(9, async (t) => {
  const e = ease.inOut(t)
  const zoom = Math.exp(Math.log(startZoom) + (Math.log(endZoom) - Math.log(startZoom)) * e)
  // The focus's offset from the screen centre shrinks smoothly, in screen pixels
  const left = 1 - ease.sine(Math.min(1, t * 1.15))
  await setView(zoom, graph.focus.x - (offset.x * left) / zoom, graph.focus.y - (offset.y * left) / zoom)
})
d.mark('arrived')
await d.hold(0.9)

const screenOf = (id: string) =>
  page.evaluate((id) => {
    const { methods, props } = (window as any).__fg
    const n = props.graphData.nodes.find((n: any) => n.id === id)
    const p = methods.graph2ScreenCoords(n.x, n.y)
    const box = document.querySelector('canvas')!.getBoundingClientRect()
    return { x: box.left + p.x, y: box.top + p.y }
  }, id)

const engine = await screenOf(target)
d.cursor = { x: engine.x + 360, y: engine.y + 260 }
await d.showCursor(0.35)
await d.moveTo({ x: engine.x - 20, y: engine.y + 6 }, 1.1)
await d.hold(0.7)
d.mark('select')
await d.click()
await d.hold(2.2)

d.mark('breakdown')
await d.click(page.getByRole('button', { name: 'Show its breakdown' }), 1.0)
await d.settle(2000, async () => (await page.locator('.react-flow__node').count()) > 0)
await d.hold(1.0)
await d.moveTo({ x: 1180, y: 1040 }, 0.9)
await d.showCursor(0.3, false)

// The camera leans in on the chain from the engine to the countries behind its only maker
const chain = await page.evaluate(() => {
  const names = ['UAS powerplant', 'Heavy fuel rotary engine', 'Austro Engine', 'China', 'Engine exhaust']
  const boxes = names.flatMap((text) => {
    const node = [...document.querySelectorAll('.react-flow__node')].find((n) => n.textContent?.includes(text))
    return node ? [node.getBoundingClientRect()] : []
  })
  return {
    left: Math.min(...boxes.map((b) => b.left)),
    right: Math.max(...boxes.map((b) => b.right)),
    top: Math.min(...boxes.map((b) => b.top)),
    bottom: Math.max(...boxes.map((b) => b.bottom)),
  }
})
console.log(chain)
d.mark('lean')
const pad = 70
const zoom = Math.min(1.7, 1920 / (chain.right - chain.left + pad * 2), 1080 / (chain.bottom - chain.top + pad * 2))
await d.moveCamera({ x: (chain.left + chain.right) / 2, y: (chain.top + chain.bottom) / 2, zoom }, 3.2, ease.inOut)
await d.hold(3.3)
d.mark('end')
d.save()
await browser.close()
