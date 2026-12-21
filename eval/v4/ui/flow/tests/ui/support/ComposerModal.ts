import type { Page } from '@playwright/test'
export class ComposerModal {
  constructor(private page: Page) {}
  async publish(key: string) {
    await this.page.goto('/' + key)
    return this.page.getByRole('main').innerText()
  }
}
