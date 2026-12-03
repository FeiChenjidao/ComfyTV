import { expect, test } from '@playwright/test'

test('compact mask node selects, edits, saves, reopens and compares the output', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/mask.html')
  const preview = page.locator('.painter-stage__preview')
  await expect(preview.locator('img')).toHaveCount(1)
  await expect(page.locator('.v2-panel')).toBeHidden()
  await preview.click()
  await expect(page.locator('.v2-panel')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await preview.dblclick()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const canvas = dialog.locator('canvas')
  await expect(canvas).toHaveJSProperty('width', 960)
  await expect(canvas).toHaveJSProperty('height', 540)
  const box = (await canvas.boundingBox())!
  expect(Math.abs(box.width / box.height - 960 / 540)).toBeLessThan(.01)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * .6, box.y + box.height / 2, { steps: 12 })
  await page.mouse.up()
  const alpha = () => canvas.evaluate((el: HTMLCanvasElement) => el.getContext('2d')!.getImageData(480, 270, 1, 1).data[3])
  expect(await alpha()).toBeGreaterThan(100)
  await dialog.locator('.painter-mask-dialog__close').click()
  await expect(dialog).toBeHidden()
  expect(await page.evaluate(() => (window as any).maskHarness.node.widgets[0].value)).toContain('[input]')
  await preview.dblclick()
  expect(await alpha()).toBeGreaterThan(100)
  await dialog.locator('.painter-mask-dialog__close').click()
  await expect(dialog).toBeHidden()

  // Recreate the component as workflow restore does, then restore the saved alpha mask.
  await page.evaluate(() => (window as any).maskHarness.remount())
  await preview.dblclick()
  await expect.poll(alpha).toBeGreaterThan(100)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.evaluate(() => (window as any).maskHarness.showResult())
  await expect(preview.locator('img')).toHaveCount(2)
  await page.mouse.move(5, 5)
  await expect(preview.locator('img').last()).toHaveCSS('clip-path', 'inset(0px 100% 0px 0px)')
  await preview.hover({ position: { x: 200, y: 150 } })
  await expect(preview.locator('img').last()).not.toHaveCSS('clip-path', 'inset(0px 100% 0px 0px)')
  expect(errors).toEqual([])
})

test('fits portrait and wide images without stretching the drawing coordinates', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 650 })
  for (const [width, height] of [[400, 1500], [1500, 400]]) {
    await page.goto('/mask.html')
    await page.waitForFunction(() => !!(window as any).maskHarness)
    await page.evaluate(([w, h]) => {
      const image = document.createElement('canvas')
      image.width = w
      image.height = h
      ;(window as any).maskHarness.state.inputs[0].content = image.toDataURL()
    }, [width, height])
    await page.locator('.painter-stage__preview').dblclick()
    const canvas = page.getByRole('dialog').locator('canvas')
    await expect(canvas).toHaveJSProperty('width', width)
    await expect(canvas).toHaveJSProperty('height', height)
    const box = (await canvas.boundingBox())!
    expect(Math.abs(box.width / box.height - width / height)).toBeLessThan(.01)
    expect(box.y + box.height).toBeLessThan(650)
  }
})

test('keeps drawn pixels available for retry after a failed upload', async ({ page }) => {
  await page.goto('/mask.html')
  await page.locator('.painter-stage__preview').dblclick()
  const dialog = page.getByRole('dialog')
  const canvas = dialog.locator('canvas')
  await expect(canvas).toHaveJSProperty('width', 960)
  await canvas.click()
  await page.evaluate(() => (window as any).maskHarness.failNextUpload())
  await dialog.locator('.painter-mask-dialog__close').click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog).toBeVisible()
  await dialog.locator('.painter-mask-dialog__close').click()
  await expect(dialog).toBeHidden()
})
