import { expect, test } from '@playwright/test'
import { StockCard } from '@inventory/StockCard'

test('collapsing a stock card hides its quantity again', async ({ page }) => {
  const card = new StockCard(page)
  await card.open()
  await card.expand()
  await expect(card.quantity).toBeVisible()
  await card.expand()
  await expect(card.quantity).toBeHidden()
})
