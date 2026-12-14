import { expect, test } from '@playwright/test'

for (const kind of ['inpaint', 'erase']) {
  test(`${kind} opens the native editor on double-click and restores its saved mask`, async ({ page }) => {
    await page.goto(`/mask.html?kind=${kind}`)
    const preview = page.locator('.painter-stage__preview')
    const read = () => page.evaluate(() => {
      const harness = (window as any).maskHarness
      return { image: harness.editorImage, path: harness.node.widgets[0].value, prepared: harness.prepared }
    })
    await preview.click()
    expect((await read()).image).toBeUndefined()
    expect((await read()).prepared).toBe(0)
    await preview.dblclick()
    await expect.poll(async () => (await read()).image).toBe('source.png [temp]')
    await expect(page.locator('.painter-mask-dialog')).toHaveCount(0)
    await page.evaluate(() => (window as any).maskHarness.saveMask())
    await expect.poll(async () => (await read()).path).toBe('comfytv/painter/mask.png [input]')
    await page.evaluate(() => {
      const harness = (window as any).maskHarness
      harness.saveWorkflow()
      harness.showResult()
    })
    await expect(preview.locator('img')).toHaveCount(2)
    await page.reload()
    await preview.dblclick()
    await expect.poll(read).toEqual({
      image: 'clipspace/clipspace-painted-masked-1.png [input]', path: 'comfytv/painter/mask.png [input]', prepared: 0,
    })
  })
}
