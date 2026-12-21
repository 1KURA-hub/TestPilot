import {test,expect} from '@playwright/test';
test('数量上限',async ({request})=>{
  const login=await request.post('api/auth/token',{data:{username:'demo',password:'demo123'}});
  const order=await request.post('api/orders',{headers:{Authorization:'Bearer '+(await login.json()).token},
      data:{sku_id:1,quantity:99}});
  expect(order.status()).toBe(201);
});
