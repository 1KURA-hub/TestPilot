import {test, expect} from '@playwright/test';

test.beforeEach(async ({page},info)=>{
  const statuses:number[]=[];
  let slow=false, failed=false;
  page.on('response', response=>{
    statuses.push(response.status());
    if (response.request().timing().responseStart > 2000) slow=true;
  });
  page.on('requestfailed',()=>{failed=true});
  await page.goto('checkout'+(process.env.AITP_VARIANT?'?variant='+process.env.AITP_VARIANT:''));
  await info.attach('page-url',{body:page.url(),contentType:'text/plain'});
  (info as any).network=()=>({statuses,slow,failed});
});

test.afterEach(async ({page},info)=>{
  if (info.status==='passed' || !(info as any).network) return;
  const target=info.title==='确认下单'
    ? page.getByRole('button',{name:'确认下单',exact:true})
    : page.getByLabel('优惠券',{exact:true});
  const evidence={...(info as any).network(),target_present:await target.count()>0};
  await info.attach('aitp-network',{body:JSON.stringify(evidence),contentType:'application/json'});
  await info.attach('aitp-aria',{body:await page.locator('body').ariaSnapshot(),contentType:'text/plain'});
});

test('确认下单',async ({page})=>{
  await page.locator('#submit-order').click();
  await expect(page.getByRole('status').last()).toContainText('下单成功');
});

test('优惠券',async ({page})=>{
  await page.locator('input[name=coupon]').fill('SAVE10');
  await expect(page.locator('output')).toHaveText('¥90.00');
});
