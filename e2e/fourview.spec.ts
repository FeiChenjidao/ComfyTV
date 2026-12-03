import { expect, test } from '@playwright/test'

test('four-view grid preserves reference positions, updates all cells and fits narrow cards', async ({ page }) => {
  await page.goto('/fourview.html')
  await expect(page.locator('.v2-four-view__cell')).toHaveCount(4)
  await expect(page.locator('.v2-four-view img')).toHaveCount(0)
  await page.screenshot({ path: 'test-results/fourview-empty.png' })
  await page.evaluate(() => (window as any).loadFourViews())
  await expect(page.locator('.v2-four-view img')).toHaveCount(4)
  const positions: Record<string, { x: number; y: number }> = {}
  for (const role of ['front', 'right', 'left', 'back']) {
    const cell = page.locator(`[data-view="${role}"]`)
    const box = await cell.boundingBox()
    positions[role] = { x: box!.x, y: box!.y }
    await expect(cell.locator('img')).toHaveAttribute('src', new RegExp(role.toUpperCase()))
  }
  expect(positions.front.x).toBeLessThan(positions.right.x)
  expect(positions.front.y).toBeLessThan(positions.left.y)
  expect(positions.left.x).toBeLessThan(positions.back.x)
  expect(positions.right.y).toBeLessThan(positions.back.y)
  await page.screenshot({ path: 'test-results/fourview-complete.png' })
  await page.setViewportSize({ width: 360, height: 640 })
  const grid = await page.locator('.v2-four-view').boundingBox()
  expect(grid!.x).toBeGreaterThanOrEqual(0)
  expect(grid!.x + grid!.width).toBeLessThanOrEqual(360)
  await page.evaluate(() => (window as any).clearFourViews())
  await expect(page.locator('.v2-four-view img')).toHaveCount(0)
})
