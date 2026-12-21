import {test} from '@playwright/test';
test('flaky',async ({},info)=>{if(!info.retry) throw Error('transient')});
test('unknown',async ()=>{throw Error('No diagnostic evidence')});
test('slow',async ({page})=>{await page.goto('api/products',{timeout:500})});
