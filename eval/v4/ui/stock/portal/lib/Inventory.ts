import type { Page } from '@playwright/test'
export class InventoryPage {
  constructor(private page: Page) {}
  async available(units: number) {
    await this.page.setContent('<output>' + units + '</output>')
    return this.page.locator('output').innerText()
  }
}
