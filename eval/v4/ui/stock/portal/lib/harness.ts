import { test as base } from '@playwright/test'
import { InventoryPage as Inventory } from '@stock/Inventory'
export const stockTest = base.extend<{catalog: Inventory}>({
  catalog: async ({page},use) => { await use(new Inventory(page)) }
})
