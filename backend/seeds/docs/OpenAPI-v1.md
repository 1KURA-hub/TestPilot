# POST /api/auth/token
提交 username 和 password。成功返回 token，错误凭据返回 401。后续请求使用 Authorization 请求头。
# GET /api/products
返回商品数组，每项包含 sku_id、name、price 与当前 stock。创建订单后刷新库存。
# POST /api/coupons/validate
提交 coupon_code、amount。成功响应 valid 为真，discount 为减免金额，payable 为应付金额。
# POST /api/orders
v1 只接受 sku_id、quantity 和可选 coupon_code。201 响应的 data 包含 order_id、total_amount 和 status。v2 新增必填非空白 currency，并改用 totalAmount。
# GET /api/orders/{id}
用创建步骤提取的订单号替换 id。成功返回订单数据，找不到订单返回 404。
# POST /api/orders/{id}/pay
无需请求体。成功返回已支付的订单。v1 的金额路径为 $.data.total_amount。
