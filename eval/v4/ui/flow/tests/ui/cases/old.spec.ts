import { test } from '../support/test'
import { expect } from '@playwright/test'
test('existing post', async ({actor,data}) => {
  const key = await actor.composer.publish('previous')
  data.trackPost(key)
  expect(key).toBe('previous')
})
