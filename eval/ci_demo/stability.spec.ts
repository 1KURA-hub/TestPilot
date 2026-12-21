import {test, expect} from '@playwright/test';

const step=Number(process.env.AITP_SAMPLE);
test('unstable', async ({},info)=>{
  if (([1,3,5].includes(step) && !info.retry) || step===6 || step===7)
    throw Error('transient fixture unavailable');
});
test('stable',async ()=>{expect(2+2).toBe(4)});
test('defect',async ()=>{expect(step).not.toBe(7)});
test('commit dependent',async ()=>{
  if(step<5 && step%2===0) throw Error('changed behavior');
});
