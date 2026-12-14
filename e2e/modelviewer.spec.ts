import { expect, test } from '@playwright/test'

test.describe('model viewer', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/modelviewer.html')
    await page.waitForFunction(() => (window as unknown as { uiReady?: boolean }).uiReady === true)
  })

  test('shows material modes and the texture inspector', async ({ page }) => {
    await expect(page.getByTitle('材质', { exact: true })).toBeVisible()
    const dataUrl = await page.locator('canvas').evaluate((canvas) =>
      (canvas as HTMLCanvasElement).toDataURL('image/png'))
    expect(dataUrl.length).toBeGreaterThan(1000)
    await page.getByTitle('材质检查器').click()
    await expect(page.getByText('漫反射').first()).toBeVisible()
    await expect(page.getByText('法线').first()).toBeVisible()
    await expect(page.getByText('未使用').first()).toBeVisible()
  })

  test('edits, adds, switches and removes numbered directional lights', async ({ page }) => {
    await page.getByTitle('材质检查器').click()
    await page.getByRole('button', { name: 'PBR' }).click()
    await page.getByRole('button', { name: '自定义' }).click()
    await page.getByRole('button', { name: '添加灯光' }).click()
    const thirdLight = page.getByRole('button', { name: '灯光 3', exact: true })
    await expect(thirdLight).toHaveAttribute('aria-pressed', 'true')

    const previewImage = () => page.locator('canvas').evaluate((canvas) =>
      (canvas as HTMLCanvasElement).toDataURL())
    const x = page.getByRole('slider', { name: 'X 轴旋转' })
    const before = await previewImage()
    await x.scrollIntoViewIfNeeded()
    const track = (await x.boundingBox())!
    const trackY = track.y + track.height / 2
    await page.mouse.move(track.x + track.width / 2, trackY)
    await page.mouse.down()
    await page.mouse.move(track.x + track.width * 0.7, trackY, { steps: 5 })
    await page.mouse.up()
    const angleX = await x.inputValue()
    expect(Number(angleX)).toBeGreaterThan(0)
    await expect(x).toHaveAttribute('aria-valuetext', `${angleX}°`)
    await expect.poll(previewImage).not.toBe(before)
    const y = page.getByRole('slider', { name: 'Y 轴旋转' })
    const z = page.getByRole('slider', { name: 'Z 轴旋转' })
    await y.press('Home')
    await z.press('End')
    await expect(y).toHaveValue('-180')
    await expect(z).toHaveValue('180')
    const color = page.getByRole('textbox', { name: '颜色', exact: true })
    await color.fill('#ff3366')
    await page.getByRole('slider', { name: '强度', exact: true }).focus()
    await page.keyboard.press('Home')

    await page.getByRole('button', { name: '灯光 1', exact: true }).click()
    await expect(x).toHaveValue('0')
    await thirdLight.click()
    await expect(x).toHaveValue(angleX)
    await expect(color).toHaveValue('#ff3366')
    await expect(page.getByRole('slider', { name: '强度', exact: true })).toHaveValue('0')

    await page.getByRole('button', { name: '棚拍', exact: true }).click()
    await expect(thirdLight).toHaveCount(0)
    await page.getByRole('button', { name: '自定义' }).click()
    await thirdLight.click()
    await expect(x).toHaveValue(angleX)
    await page.getByRole('button', { name: '删除灯光 3', exact: true }).click()
    await expect(thirdLight).toHaveCount(0)
    await expect(page.getByRole('button', { name: '灯光 2', exact: true })).toHaveAttribute('aria-pressed', 'true')
  })

  test('keeps the controls inside a narrow viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 360 })
    await page.getByTitle('材质检查器').click()
    const viewport = page.locator('#app')
    const panel = page.locator('aside')
    const viewportBox = await viewport.boundingBox()
    const panelBox = await panel.boundingBox()
    expect(viewportBox).not.toBeNull()
    expect(panelBox).not.toBeNull()
    expect(panelBox!.x).toBeGreaterThanOrEqual(viewportBox!.x)
    expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(viewportBox!.x + viewportBox!.width + 1)
  })
})
