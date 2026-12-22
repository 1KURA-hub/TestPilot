import { expect, test } from '@playwright/test';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const USERNAME = process.env.E2E_USERNAME || '';
const PASSWORD = process.env.E2E_PASSWORD || '';

function makeNetworkBase64(statuses: number[], targetPresent: boolean, slow = false, failed = false) {
  return Buffer.from(
    JSON.stringify({ statuses, slow, failed, target_present: targetPresent }),
  ).toString('base64');
}

test.describe('V3 CI Integration, Repair Evidence & Flaky Governance', () => {
  test('validates login, project isolation, suites, webhook, CI builds, L1->L2 repair evidence, private artifacts, public share privacy, and flaky quarantine', async ({
    page,
    browser,
  }) => {
    test.skip(!USERNAME || !PASSWORD, 'Set E2E_USERNAME and E2E_PASSWORD to run live V3 E2E');

    const suffix = Date.now().toString(36);
    const projectAName = `V3-E2E-A-${suffix}`;
    const projectBName = `V3-E2E-B-${suffix}`;
    const ciRepo = `demo/aitp-e2e-${suffix}`;
    let ciToken = '';
    let projectAId = 0;

    await test.step('1. 登录正式账号并创建两个隔离项目，验证切换与刷新不串数据', async () => {
      await page.goto('/settings');
      await page.getByRole('button', { name: /^登录$|登录正式账号|登录账号/ }).first().click();
      const loginModal = page.locator('.ant-modal').filter({ hasText: '登录 TestPilot AI' });
      await expect(loginModal).toBeVisible();
      await loginModal.getByPlaceholder('输入正式账号用户名').fill(USERNAME);
      await loginModal.getByPlaceholder('输入密码').fill(PASSWORD);
      await loginModal.getByRole('button', { name: '登录', exact: true }).click();
      await expect(page.getByText('免登录模式')).toHaveCount(0, { timeout: 15_000 });

      // Create Project A (from template)
      await page.getByRole('button', { name: '新建项目' }).first().click();
      const createModalA = page.locator('.ant-modal').filter({ hasText: '新建项目' });
      await createModalA.getByPlaceholder('例如：支付结算服务').fill(projectAName);
      await createModalA.getByRole('button', { name: '创建项目' }).click();
      await expect(page.getByText(projectAName).first()).toBeVisible({ timeout: 20_000 });

      const meA = await (await page.request.get('/api/v1/me')).json();
      projectAId = meA.project_id;
      expect(projectAId).toBeGreaterThan(0);

      // Create Project B (empty)
      await page.getByRole('button', { name: '新建项目' }).first().click();
      const createModalB = page.locator('.ant-modal').filter({ hasText: '新建项目' });
      await createModalB.getByPlaceholder('例如：支付结算服务').fill(projectBName);
      await createModalB.getByRole('checkbox').uncheck();
      await createModalB.getByRole('button', { name: '创建项目' }).click();
      await expect(page.getByText(projectBName).first()).toBeVisible({ timeout: 20_000 });

      // Reload keeps Project B
      await page.reload();
      await expect(page.getByText(projectBName).first()).toBeVisible({ timeout: 15_000 });

      // Switch back to Project A and verify reload keeps Project A
      const projARow = page.locator('.listrow').filter({ hasText: projectAName });
      await projARow.getByRole('button', { name: '切换至此项目' }).click();
      await expect(page.locator('.workspace').getByText(projectAName)).toBeVisible({ timeout: 15_000 });
      await page.reload();
      await expect(page.locator('.workspace').getByText(projectAName)).toBeVisible({ timeout: 15_000 });
    });

    await test.step('2. 签发 CI Token（明文仅展示一次）并验证环境与 Webhook Tab', async () => {
      await page.getByRole('tab', { name: /CI 凭证/ }).click();
      await page.getByRole('button', { name: /新建凭证/ }).click();
      const tokenModal = page.locator('.ant-modal').filter({ hasText: '新建 CI 凭证' });
      await tokenModal.getByPlaceholder('例如：GitHub Actions 主分支').fill('e2e-runner');
      const scopesSelect = tokenModal.locator('.ant-select-selector');
      await scopesSelect.click();
      await page.locator('.ant-select-item-option').filter({ hasText: 'ci:run' }).click();
      await page.locator('.ant-select-item-option').filter({ hasText: 'ci:repair' }).click();
      await scopesSelect.click();
      await tokenModal.getByRole('button', { name: '生成凭证' }).click();

      const saveModal = page.locator('.ant-modal').filter({ hasText: '请立即保存你的 CI 凭证' });
      await expect(saveModal).toBeVisible({ timeout: 10_000 });
      ciToken = await saveModal.locator('textarea').inputValue();
      expect(ciToken.startsWith('aitp_')).toBeTruthy();
      await saveModal.getByRole('button', { name: '我已保存，关闭' }).click();
      await expect(saveModal).toBeHidden();
      // Plaintext no longer visible on page (prefix is only 12 chars, full token must be gone)
      await expect(page.getByText(ciToken)).toHaveCount(0);
      await expect(page.getByText('e2e-runner')).toBeVisible();

      // Webhook tab visible and notes failure doesn't override test result
      await page.getByRole('tab', { name: /通知配置/ }).click();
      await expect(page.getByText('通知投递失败不影响原始测试执行与门禁结果')).toBeVisible();
    });

    await test.step('3. 创建 smoke 套件、验证非法 Cron 报错保留表单、停用后仍可手动执行', async () => {
      await page.getByRole('tab', { name: '测试套件' }).click();
      await page.getByRole('button', { name: '新建套件' }).click();
      const suiteModal = page.locator('.ant-modal').filter({ hasText: '新建测试套件' });
      await suiteModal.getByPlaceholder('例如：smoke').fill('smoke');
      await suiteModal.locator('.ant-checkbox-wrapper').first().click();
      await expect(suiteModal.getByRole('checkbox').first()).toBeChecked();
      await suiteModal.getByPlaceholder(/0 2 \* \* \*/).fill('*/1 * * * *');
      await suiteModal.getByRole('button', { name: '创建套件' }).click();

      // Error shown and form preserved
      await expect(suiteModal.locator('.ant-alert-error')).toBeVisible({ timeout: 10_000 });
      await expect(suiteModal.getByPlaceholder('例如：smoke')).toHaveValue('smoke');

      // Fix cron to valid schedule
      await suiteModal.getByPlaceholder(/0 2 \* \* \*/).fill('0 3 * * *');
      await suiteModal.getByRole('button', { name: '创建套件' }).click();
      await expect(suiteModal).toBeHidden({ timeout: 10_000 });

      const row = page.locator('.listrow').filter({ hasText: 'smoke' });
      await expect(row.getByText('定时开启')).toBeVisible();
      await row.getByRole('button', { name: '停用计划' }).click();
      await expect(row.getByText('定时已停用')).toBeVisible({ timeout: 10_000 });

      // Manual run still works when schedule disabled
      await row.getByRole('button', { name: '立即运行' }).click();
      await expect(page).toHaveURL(/\/runs\?runId=\d+/, { timeout: 15_000 });
    });

    let reportRunId = 0;
    let reportShareUrl = '';
    const flakyTitle = 'checkout-flaky-case';
    const otherTitle = 'checkout-locator-broken';

    await test.step('4. 上报真实 CI 构建（含 flaky、script_outdated、L1->L2 升级、真实 PNG 证据），核对报告与公开分享页零私有请求', async () => {
      const reportPayload = {
        suites: [
          {
            title: 'Checkout Suite',
            specs: [
              {
                title: flakyTitle,
                file: 'checkout.spec.ts',
                line: 10,
                tests: [
                  {
                    projectName: 'chromium',
                    expectedStatus: 'passed',
                    results: [
                      {
                        status: 'failed',
                        duration: 120,
                        retry: 0,
                        error: { message: 'flaky transient failure' },
                        attachments: [
                          {
                            name: 'aitp-network',
                            body: makeNetworkBase64([200], true),
                          },
                        ],
                      },
                      {
                        status: 'passed',
                        duration: 110,
                        retry: 1,
                        attachments: [],
                      },
                    ],
                  },
                ],
              },
              {
                title: otherTitle,
                file: 'checkout.spec.ts',
                line: 25,
                tests: [
                  {
                    projectName: 'chromium',
                    expectedStatus: 'passed',
                    results: [0, 1, 2].map((retry) => ({
                      status: 'failed',
                      duration: 210,
                      retry,
                      error: {
                        message:
                          "locator.click: waiting for locator('#submit-order') to be visible",
                      },
                      attachments: [
                        {
                          name: 'aitp-network',
                          body: makeNetworkBase64([200], true),
                        },
                      ],
                    })),
                  },
                ],
              },
            ],
          },
        ],
        errors: [],
      };

      const meta = {
        repo: ciRepo,
        branch: 'main',
        commit_sha: 'abcdef1234567890',
        environment: 'default',
        pr_number: 42,
        external_run_id: `gh-${suffix}-1`,
        attempt: 1,
      };

      const uploadResp = await page.request.post('/api/v1/ci/builds', {
        headers: {
          Authorization: `Bearer ${ciToken}`,
          'Idempotency-Key': `e2e:${suffix}:build1`,
        },
        multipart: {
          meta: JSON.stringify(meta),
          report: {
            name: 'report.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(reportPayload)),
          },
        },
      });
      expect(uploadResp.ok()).toBeTruthy();
      const ingest = await uploadResp.json();
      reportRunId = ingest.run_id;
      reportShareUrl = ingest.report_url;
      expect(ingest.gate.should_fail).toBe(true);
      const failure = ingest.failures.find((f: { title: string }) => f.title.includes(otherTitle));
      expect(failure).toBeTruthy();
      expect(failure.triage.repairable).toBe(true);

      // L1 failed verification -> L2 verified (not yet PR) with PNG evidence
      const l1Resp = await page.request.post('/api/v1/ci/repair/attempts', {
        headers: { Authorization: `Bearer ${ciToken}` },
        data: {
          build_id: ingest.build_id,
          result_id: failure.result_id,
          layer: 'L1',
          parent_id: null,
          ops: [
            {
              file: 'tests/checkout.spec.ts',
              line: 25,
              fingerprint: 'a'.repeat(64),
              op: 'replace_locator',
              strategy: 'button',
              value: '提交订单',
              within: null,
            },
          ],
          diff: '- #submit-order\n+ button[name=确认下单]',
          reason: 'L1 guessed wrong role locator',
          trace: ['read DOM snapshot', 'propose candidate'],
          usage: { prompt_tokens: 100, completion_tokens: 20, duration_ms: 850, tool_steps: 0 },
        },
      });
      expect(l1Resp.ok()).toBeTruthy();
      const l1 = await l1Resp.json();

      await page.request.patch(`/api/v1/ci/repair/attempts/${l1.id}`, {
        headers: { Authorization: `Bearer ${ciToken}` },
        data: { status: 'verify_failed', verify: { passed: 1, file_passed: false, invariant: true } },
      });

      const l2Resp = await page.request.post('/api/v1/ci/repair/attempts', {
        headers: { Authorization: `Bearer ${ciToken}` },
        data: {
          build_id: ingest.build_id,
          result_id: failure.result_id,
          layer: 'L2',
          parent_id: l1.id,
          ops: [
            {
              file: 'tests/checkout.spec.ts',
              line: 25,
              fingerprint: 'a'.repeat(64),
              op: 'replace_locator',
              strategy: 'testid',
              value: 'confirm-v2',
              within: null,
            },
          ],
          diff: '- #submit-order\n+ #btn-confirm-v2',
          reason: 'L2 explored preview page and confirmed #btn-confirm-v2',
          trace: ['navigate preview', 'snapshot aria', 'verify button click'],
          usage: { prompt_tokens: 260, completion_tokens: 55, duration_ms: 2100, tool_steps: 3 },
        },
      });
      expect(l2Resp.ok()).toBeTruthy();
      const l2 = await l2Resp.json();

      await page.request.post(`/api/v1/ci/repair/attempts/${l2.id}/evidence?kind=before`, {
        headers: { Authorization: `Bearer ${ciToken}` },
        multipart: {
          file: { name: 'before.png', mimeType: 'image/png', buffer: TINY_PNG },
        },
      });
      await page.request.patch(`/api/v1/ci/repair/attempts/${l2.id}`, {
        headers: { Authorization: `Bearer ${ciToken}` },
        data: { status: 'verified', verify: { passed: 3, file_passed: true, invariant: true } },
      });

      // Verify RunsPage shows CI 上报, PR #42, 门禁阻断
      await page.goto(`/runs?runId=${reportRunId}`);
      await expect(page.getByText('CI 上报').first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('PR #42').first()).toBeVisible();
      await expect(page.getByText('重试通过').first()).toBeVisible();

      // Verify ResultDetailDrawer for external test has NO "#null"
      await page.locator('.scrollResults tr').filter({ hasText: otherTitle }).click();
      const drawer = page.locator('.ant-drawer-open');
      await expect(drawer.getByText('外部 CI 用例').first()).toBeVisible({ timeout: 10_000 });
      await expect(drawer.getByText('#null')).toHaveCount(0);
      await drawer.locator('.ant-drawer-close').click();

      // Verify ReportPage shows L1->L2 escalation, usage=0 shown as 0, verified not PR, no direct apply button
      await page.goto(`/runs/${reportRunId}/report`);
      await expect(page.getByText('CI 自动修复证据（L1 / L2）')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('已验证（未开 PR）')).toBeVisible();
      await expect(page.getByText('验证失败')).toBeVisible();
      await expect(page.getByText('L2 explored preview page')).toBeVisible();
      await expect(page.locator('img[alt="修复前截图（before）"]')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText('暂无截图附件')).toBeVisible();
      await expect(page.getByRole('button', { name: '一键回写用例库' })).toHaveCount(0);

      // Verify public share page makes ZERO /artifacts/ requests and hides private repair diff
      const incognito = await browser.newContext();
      try {
        const sharePage = await incognito.newPage();
        const privateRequests: string[] = [];
        sharePage.on('request', (req) => {
          if (req.url().includes('/artifacts/')) {
            privateRequests.push(req.url());
          }
        });
        await sharePage.goto(reportShareUrl);
        await expect(sharePage.getByText('只读分享视图', { exact: true })).toBeVisible({ timeout: 15_000 });
        await expect(sharePage.getByText('CI 自动修复证据（L1 / L2）')).toHaveCount(0);
        await expect(sharePage.getByText('#btn-confirm-v2')).toHaveCount(0);
        expect(privateRequests).toHaveLength(0);
      } finally {
        await incognito.close();
      }
    });

    await test.step('5. Flaky 隔离后验证：仅隔离失败门禁放行，混合失败门禁阻断，随后释放隔离', async () => {
      await page.goto('/runs');
      await page.getByRole('tab', { name: 'Flaky 治理' }).click();
      const targetRow = page.locator('.listrow').filter({ hasText: otherTitle });
      await expect(targetRow).toBeVisible({ timeout: 15_000 });
      await targetRow.getByRole('button', { name: '隔离观察' }).click();
      await page.locator('.ant-popconfirm').getByRole('button', { name: '确认隔离' }).click();
      await expect(targetRow.getByText(/手动隔离/)).toBeVisible({ timeout: 10_000 });

      // Build 2: ONLY quarantined test fails -> gate should PASS (should_fail = false)
      const onlyIsoPayload = {
        suites: [
          {
            title: 'Checkout Suite',
            specs: [
              {
                title: otherTitle,
                file: 'checkout.spec.ts',
                line: 25,
                tests: [
                  {
                    projectName: 'chromium',
                    expectedStatus: 'passed',
                    results: [
                      {
                        status: 'failed',
                        duration: 150,
                        retry: 0,
                        error: { message: 'isolated failure' },
                        attachments: [],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
        errors: [],
      };
      const isoResp = await page.request.post('/api/v1/ci/builds', {
        headers: {
          Authorization: `Bearer ${ciToken}`,
          'Idempotency-Key': `e2e:${suffix}:build2`,
        },
        multipart: {
          meta: JSON.stringify({
            repo: ciRepo,
            branch: 'main',
            commit_sha: 'abcdef2234567890',
            environment: 'default',
            external_run_id: `gh-${suffix}-2`,
            attempt: 1,
          }),
          report: {
            name: 'report.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(onlyIsoPayload)),
          },
        },
      });
      const isoIngest = await isoResp.json();
      expect(isoIngest.gate.should_fail).toBe(false);
      await page.goto(`/runs/${isoIngest.run_id}/report`);
      await expect(page.getByText('CI 门禁放行')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(/隔离失败 1/).first()).toBeVisible();

      // Build 3: Mixed failure (quarantined + non-quarantined) -> gate MUST FAIL
      const mixedPayload = {
        suites: [
          {
            title: 'Checkout Suite',
            specs: [
              {
                title: otherTitle,
                file: 'checkout.spec.ts',
                line: 25,
                tests: [
                  {
                    projectName: 'chromium',
                    expectedStatus: 'passed',
                    results: [{ status: 'failed', duration: 100, retry: 0, error: { message: 'iso fail' }, attachments: [] }],
                  },
                ],
              },
              {
                title: flakyTitle,
                file: 'checkout.spec.ts',
                line: 10,
                tests: [
                  {
                    projectName: 'chromium',
                    expectedStatus: 'passed',
                    results: [{ status: 'failed', duration: 100, retry: 0, error: { message: 'Expected: 200 Received: 500' }, attachments: [] }],
                  },
                ],
              },
            ],
          },
        ],
        errors: [],
      };
      const mixedResp = await page.request.post('/api/v1/ci/builds', {
        headers: {
          Authorization: `Bearer ${ciToken}`,
          'Idempotency-Key': `e2e:${suffix}:build3`,
        },
        multipart: {
          meta: JSON.stringify({
            repo: ciRepo,
            branch: 'main',
            commit_sha: 'abcdef3234567890',
            environment: 'default',
            external_run_id: `gh-${suffix}-3`,
            attempt: 1,
          }),
          report: {
            name: 'report.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(mixedPayload)),
          },
        },
      });
      const mixedIngest = await mixedResp.json();
      expect(mixedIngest.gate.should_fail).toBe(true);
      await page.goto(`/runs/${mixedIngest.run_id}/report`);
      await expect(page.getByText('CI 门禁阻断')).toBeVisible({ timeout: 15_000 });

      // Release quarantine
      await page.goto('/runs');
      await page.getByRole('tab', { name: 'Flaky 治理' }).click();
      const isoRow = page.locator('.listrow').filter({ hasText: otherTitle });
      await isoRow.getByRole('button', { name: '释放隔离' }).click();
      await page.locator('.ant-popconfirm').getByRole('button', { name: '确认释放' }).click();
      await expect(isoRow.getByRole('button', { name: '隔离观察' })).toBeVisible({ timeout: 10_000 });
    });
  });
});
