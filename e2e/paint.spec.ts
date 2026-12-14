import { existsSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

import { expect, test } from '@playwright/test'
import type { LayerEditorController } from '../packages/pentrado/src'

const distHtml = fileURLToPath(new URL('./dist/index.html', import.meta.url))

type Px = [number, number, number, number]
interface Probe {
  center: Px
  corner: Px
  edgeInside: Px
  edgeOutside: Px
}
interface PaintResults {
  glOk: boolean
  midStroke?: Probe
  afterBrush?: Probe
  afterUndo?: Probe
  afterRedo?: Probe
  afterErase?: Probe
  roundTripChildren?: number
  selInside?: Px
  selOutside?: Px
}

test.beforeAll(() => {
  if (!existsSync(distHtml)) {
    throw new Error('e2e/dist not built — run `npm run e2e:build` first')
  }
})

test('paint path: brush stroke, undo/redo, eraser through the full editor stack', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto('/')
  await page.waitForFunction(() => typeof (window as Window & { runPaintTests?: unknown }).runPaintTests === 'function')

  const res = (await page.evaluate(() => (window as Window & { runPaintTests: () => unknown }).runPaintTests())) as PaintResults

  expect(errors, errors.join('\n')).toHaveLength(0)
  expect(res.glOk).toBe(true)

  const m = res.midStroke!
  expect(m.center[3], `mid-stroke centre ${JSON.stringify(m.center)}`).toBeGreaterThan(200)
  expect(m.center[0]).toBeGreaterThan(200)

  const b = res.afterBrush!
  expect(b.center[3], `brush centre ${JSON.stringify(b.center)}`).toBeGreaterThan(200)
  expect(b.center[0], `brush centre ${JSON.stringify(b.center)}`).toBeGreaterThan(200)
  expect(b.center[1]).toBeLessThan(60)
  expect(b.corner[3], `corner should stay transparent ${JSON.stringify(b.corner)}`).toBeLessThan(10)

  expect(b.edgeInside[3], `inside r=9 ${JSON.stringify(b.edgeInside)}`).toBeGreaterThan(200)
  expect(b.edgeOutside[3], `outside r=15 ${JSON.stringify(b.edgeOutside)}`).toBeLessThan(10)

  expect(res.afterUndo!.center[3], `undo centre ${JSON.stringify(res.afterUndo!.center)}`).toBeLessThan(10)
  expect(res.afterRedo!.center[3], `redo centre ${JSON.stringify(res.afterRedo!.center)}`).toBeGreaterThan(200)

  const e = res.afterErase!
  expect(e.center[3], `erase centre ${JSON.stringify(e.center)}`).toBeLessThan(30)
  expect(e.corner[3], `erase corner ${JSON.stringify(e.corner)}`).toBeGreaterThan(240)

  expect(res.roundTripChildren).toBe(1)

  expect(res.selInside![3], `inside selection painted ${JSON.stringify(res.selInside)}`).toBeGreaterThan(200)
  expect(res.selInside![0]).toBeGreaterThan(200)
  expect(res.selOutside![3], `outside selection clean ${JSON.stringify(res.selOutside)}`).toBeLessThan(10)
})

test('smudge scales its strength with pen pressure and uses full strength for mouse input', async ({ page }) => {
  await page.goto('/ui.html')
  await page.waitForFunction(() => (window as Window & { uiReady?: boolean }).uiReady === true)
  await page.evaluate(async () => {
    const { editorCtl: editor } = window as unknown as { editorCtl: LayerEditorController }
    for (const { node } of editor.layers.value.filter(row => row.depth === 0)) editor.removeLayer(node.id)
    editor.setArtboardSize(128, 128)
    const source = document.createElement('canvas')
    source.width = source.height = 128
    const ctx = source.getContext('2d')!
    ctx.fillStyle = 'black'
    ctx.fillRect(0, 0, 64, 128)
    ctx.fillStyle = 'white'
    ctx.fillRect(64, 0, 64, 128)
    await editor.addImageFromUrl(source.toDataURL(), 'Smudge pressure test')
    editor.fitView()
    editor.tool.value = 'smudge'
    editor.brushSize.value = 20
    editor.brushHardness.value = 1
    editor.brushOpacity.value = 1
  })

  const canvas = page.getByTestId('pentrado-main-canvas')
  const readRed = (rows: number[]) => canvas.evaluate((el: HTMLCanvasElement, ys) => {
    const ctx = el.getContext('2d')!
    return ys.map(y => ctx.getImageData(66, y, 1, 1).data[0])
  }, rows)
  await expect.poll(() => readRed([16])).toEqual([255])

  const strokes = [
    { y: 16, pointerType: 'pen', pressure: 0 },
    { y: 40, pointerType: 'pen', pressure: 0.2 },
    { y: 64, pointerType: 'pen', pressure: 0.8 },
    { y: 88, pointerType: 'pen', pressure: 1 },
    { y: 112, pointerType: 'mouse', pressure: 0.5 },
  ]
  const box = (await canvas.boundingBox())!
  await page.getByTestId('pentrado-viewport').evaluate((viewport, { bounds, strokes }) => {
    for (const [index, stroke] of strokes.entries()) {
      const send = (type: string, x: number, pressure: number) => viewport.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerType: stroke.pointerType, pointerId: index + 1, pressure,
        clientX: bounds.x + x * bounds.width / 128,
        clientY: bounds.y + stroke.y * bounds.height / 128,
        button: type === 'pointermove' ? -1 : 0,
        buttons: type === 'pointerup' ? 0 : 1,
      }))
      send('pointerdown', 44, stroke.pressure)
      for (let x = 46; x <= 84; x += 2) send('pointermove', x, stroke.pressure)
      send('pointerup', 84, 0)
    }
  }, { bounds: box, strokes })
  const rows = strokes.map(stroke => stroke.y)
  await expect.poll(async () => (await readRed(rows))[4]).toBeLessThan(230)
  const [zero, light, heavy, full, mouse] = await readRed(rows)
  expect(zero).toBe(255)
  expect(light).toBeLessThan(zero)
  expect(heavy).toBeLessThan(light)
  expect(mouse).toBe(full)
})
