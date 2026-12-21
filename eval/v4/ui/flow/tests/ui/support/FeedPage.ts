import type { Page } from '@playwright/test'
import { ComposerModal } from './ComposerModal'
export class FeedPage {
  constructor(private page: Page) {}
  readonly composer = new ComposerModal(this.page)
}
