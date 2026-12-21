import { expect, test } from '@playwright/test'
import { StockCard } from '@inventory/StockCard'

test('expanding a stock card reveals available units', async ({ page }) => {
  const card = new StockCard(page)
  await card.open()
  await expect(card.quantity).toBeHidden()
  await card.expand()
  await expect(card.quantity).toBeVisible()
})
