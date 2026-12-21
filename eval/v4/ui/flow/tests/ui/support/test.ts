import { test as base, type APIRequestContext } from '@playwright/test'
import { FeedPage } from './FeedPage'
class Records {
  constructor(private request: APIRequestContext) {}
  keys: string[] = []
  trackPost(key: string) { this.keys.push(key) }
  async clear() {
    for (const key of this.keys) await this.request.delete('/'+key)
  }
}
export const test = base.extend<{actor: FeedPage, data: Records}>({
  actor: async ({page},use) => { await use(new FeedPage(page)) },
  data: async ({request},use) => {
    const records = new Records(request)
    try { await use(records) } finally { await records.clear() }
  }
})
