from copy import deepcopy

from seeds.minimal import cases, create, login, step


def api_cases():
    for title, steps in cases.items():
        steps = deepcopy(steps)
        if steps[-1]["id"] == "create":
            steps[-1]["assert"].append(
                dict(type="jsonpath", expr="$.data.total_amount", op="eq", value=100)
            )
        yield title, "positive", steps

    def order(qty, code, sku=1, **extra):
        return step("create", "orders", dict(quantity=qty, sku_id=sku, **extra), code, protected=True)

    yield (
        "订单数量边界",
        "boundary",
        [
            login,
            order(
                "{{data.quantity|99}}",
                "{{expect.status|201}}",
                "{{data.sku_id|1}}",
                coupon_code="{{data.coupon_code|null}}",
            ),
        ],
    )
    for n in [0, 100, -1, "abc", None]:
        yield f"拒绝数量 {n}", "negative", [login, order(n, 422)]
    yield "未知商品", "negative", [login, order(1, 404, 999)]
    yield "单笔五万元", "boundary", [login, order(50, 201, 3)]
    yield "折前超额", "negative", [login, order(51, 400, 3, coupon_code="SAVE10")]
    yield "未满百用券", "negative", [login, order(1, 400, 2, coupon_code="SAVE10")]
    yield "无令牌下单", "auth", [step("anonymous", "orders", dict(quantity=1, sku_id=1), 401)]
    yield "错误密码", "auth", [step("denied", "auth/token", dict(username="demo", password="wrong"), 401)]
    pay = step("pay", "orders/{{order_id}}/pay", protected=True)
    pay["request"]["method"] = "POST"
    pay["assert"].append(dict(type="jsonpath", expr="$.data.status", op="eq", value="paid"))
    yield "订单支付", "positive", [login, create, pay]
    repeat = deepcopy(pay)
    repeat.update({"id": "repeat", "assert": [dict(type="status", eq=409)]})
    yield "重复支付", "negative", [login, create, pay, repeat]


def ui_cases():
    for title, qty, coupon, submit, expected in [
        ("默认实付", 1, None, False, "¥100.00"),
        ("满百券预览", 1, "SAVE10", False, "¥90.00"),
        ("确认下单", 1, None, True, "下单成功"),
        ("两件用券", 2, "SAVE10", True, "¥180.00"),
        ("非法券提示", 1, "BAD", True, "下单失败"),
        ("上限金额预览", 99, None, False, "¥9900.00"),
    ]:

        def css(value):
            return dict(strategy="css", value=value)

        steps = [
            dict(kind="goto", url="{{env.target_base}}/checkout"),
            dict(kind="expect_visible", locator=dict(strategy="text", value="确认订单")),
            dict(kind="fill", locator=css("#qty"), value=str(qty), intent="购买数量"),
        ]
        if coupon:
            steps.append(
                dict(kind="fill", locator=css("input[name=coupon]"), value=coupon, intent="优惠券")
            )
        if submit:
            steps.append(dict(kind="click", locator=css("#submit-order"), intent="确认下单"))
        steps.append(
            dict(kind="expect_text", locator=css(".result-msg" if submit else "output"), contains=expected)
        )
        yield title, ("negative" if coupon == "BAD" else "boundary" if qty == 99 else "positive"), steps
