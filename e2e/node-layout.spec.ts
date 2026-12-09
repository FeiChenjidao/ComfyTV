import { expect, test } from '@playwright/test'

for (const version of ['legacy', '1.61']) {
  test(`${version}: floating image toolbar remains fully visible and clickable above the node`, async ({ page }) => {
    await page.goto('/node-layout.html')
    await page.locator('#app').evaluate(el => { el.style.padding = '100px 300px' })
    const node = page.locator(`[data-node-id="${version}"]`)
    const toolbar = node.locator('.v2-toolbar')
    const cardBox = (await node.locator('.v2-card').boundingBox())!
    const toolbarBox = (await toolbar.boundingBox())!
    expect(toolbarBox.y + toolbarBox.height).toBeLessThan(cardBox.y)
    for (const action of ['generate', 'model', 'edit:hd']) {
      await toolbar.locator(`[data-action-id="${action}"]`).click({ timeout: 3000 })
      await expect(node).toHaveAttribute('data-toolbar-action', action)
    }
  })

  test(`${version}: preview fills the node and remains interactive when resized`, async ({ page }) => {
    await page.goto('/node-layout.html')
    const node = page.locator(`[data-node-id="${version}"]`)
    const preview = node.locator('.v2-preview')
    const before = await preview.boundingBox()
    expect((await node.locator('.v2-card').boundingBox())!.y).toBeCloseTo((await node.boundingBox())!.y, 0)
    expect((await node.locator('.v2-card').boundingBox())!.width).toBeCloseTo((await node.boundingBox())!.width, 0)
    expect(before!.height).toBeGreaterThan(170)
    expect((await node.locator('.v2-card').boundingBox())!.height).toBeCloseTo(460, 0)
    await node.getByRole('button', { name: '查看模型' }).click()
    await expect(node).toHaveAttribute('data-clicked', '1')

    await node.evaluate(el => (el as HTMLElement).style.setProperty('--node-height', '650px'))
    expect((await preview.boundingBox())!.height - before!.height).toBeCloseTo(190, 0)
    expect((await node.locator('.v2-card').boundingBox())!.height).toBeCloseTo(650, 0)
    if (version === '1.61') await expect(node.getByTestId('growable-region-handle')).toBeHidden()
  })

  test(`${version}: hiding the parameter panel preserves the preview`, async ({ page }) => {
    await page.goto('/node-layout.html')
    const node = page.locator(`[data-node-id="${version}"]`)
    const preview = node.locator('.v2-preview')
    const before = await preview.boundingBox()
    await page.evaluate(() => document.body.setAttribute('data-v2-panel-on-select', ''))
    await node.evaluate(el => el.removeAttribute('data-v2-selected'))
    await expect(node.locator('.v2-panel')).toBeHidden()
    expect((await preview.boundingBox())!.height).toBeGreaterThan(before!.height)
    await node.getByRole('button', { name: '查看模型' }).click()
    await expect(node).toHaveAttribute('data-clicked', '1')
  })
}

test('1.61: socket rows overlay the card, expand, and retain native pointer handlers', async ({ page }) => {
  await page.goto('/node-layout.html')
  const node = page.locator('[data-node-id="1.61"]')
  const grid = node.locator('[data-testid="node-widgets"]').first()
  const rows = grid.locator('[data-v2-grid-socket]')
  const first = rows.first()
  await first.hover()
  await expect(grid).toHaveClass(/v2-open/)
  const slots = rows.locator('.lg-slot--input')
  const boxes = await slots.evaluateAll(slots => slots.map(slot => slot.getBoundingClientRect().y))
  expect(new Set(boxes).size).toBe(7)
  await slots.nth(5).click()
  await expect(node).toHaveAttribute('data-connected-slot', '5')
  expect((await node.locator('.v2-card').boundingBox())!.y).toBeCloseTo((await node.boundingBox())!.y, 0)
  await page.mouse.move(5, 5)
  await expect(grid).not.toHaveClass(/v2-open/)
})

for (const version of ['legacy', '1.61']) {
  test(`${version}: embedded compositor preview and button fill the node width`, async ({ page }) => {
    await page.goto('/node-layout.html')
    const node = page.locator(`[data-node-id="${version}-compositor"]`)
    const host = node.locator('.v2-compositor-host')
    const preview = node.getByTestId('compositor-preview-area')
    const button = node.getByTestId('compositor-open-button')
    for (const width of [400, 620, 320]) {
      await node.evaluate((el, width) => { (el as HTMLElement).style.width = `${width}px` }, width)
      const hostBox = (await host.boundingBox())!
      const previewBox = (await preview.boundingBox())!
      const buttonBox = (await button.boundingBox())!
      expect(previewBox.width).toBeCloseTo(hostBox.width, 0)
      expect(buttonBox.width).toBeCloseTo(hostBox.width, 0)
      expect(previewBox.height).toBeGreaterThan(150)
      expect(previewBox.x).toBeCloseTo(hostBox.x, 0)
      expect(buttonBox.y).toBeGreaterThanOrEqual(previewBox.y + previewBox.height)
    }
    const beforeResize = (await preview.boundingBox())!
    await node.evaluate(el => (el as HTMLElement).style.setProperty('--node-height', '650px'))
    const afterResize = (await preview.boundingBox())!
    expect(afterResize.height - beforeResize.height).toBeCloseTo(190, 0)
    await page.evaluate(() => document.body.setAttribute('data-v2-panel-on-select', ''))
    await node.evaluate(el => el.removeAttribute('data-v2-selected'))
    await expect(node.locator('.v2-panel')).toBeHidden()
    expect((await preview.boundingBox())!.height).toBeGreaterThan(afterResize.height)
    await button.click()
    await expect(node).toHaveAttribute('data-clicked', '1')
    for (const handle of await node.getByTestId('growable-region-handle').all()) {
      await expect(handle).toBeHidden()
    }
  })
}
