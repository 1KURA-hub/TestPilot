import type { Page } from '@playwright/test'

export class StockCard {
  constructor(private page: Page) {}

  async open() {
    await this.page.setContent('<details><summary>Brass</summary><p>7 units</p></details>')
  }

  async expand() {
    await this.page.getByText('Brass', { exact: true }).click()
  }

  get quantity() {
    return this.page.getByText('7 units', { exact: true })
  }
}
