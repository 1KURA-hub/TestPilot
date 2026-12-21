import { stockTest as check } from '@stock/harness'
import { expect } from '@playwright/test'
check('existing stock', async ({catalog}) => {
  expect(await catalog.available(3)).toBe('3')
})
