'use strict';
const { test, expect } = require('playwright/test');
const { compile } = require('./preview.cjs');
const { createFixture } = require('./fixture.cjs');
const plan = compile();

for (const scenario of plan.scenarios) {
  test(scenario.id + ' · 每人限领 ' + scenario.limit + ' 张', async ({ browser, request }, testInfo) => {
    const service = await createFixture();
    let id, shopContext, adminContext, shop, admin, claimed = 0;
    const log = [];
    const endpoint = route => service.origin + route + '?id=' + encodeURIComponent(id);
    try {
      await test.step('准备 · 创建独立活动和两个浏览器身份', async () => {
        const r = await request.post(service.origin + '/campaign', { data: { limit: scenario.limit } });
        expect(r.status()).toBe(201);
        id = (await r.json()).id;
        expect(id).toBeTruthy();
        shopContext = await browser.newContext({ extraHTTPHeaders: { 'x-demo-role': 'shop', 'x-demo-user': 'buyer-A' } });
        adminContext = await browser.newContext({ extraHTTPHeaders: { 'x-demo-role': 'admin' } });
        shop = await shopContext.newPage();
        admin = await adminContext.newPage();
      });
      const actions = {
        async openShop() {
          const r = await shop.goto(endpoint('/shop'));
          expect(r.status()).toBe(200);
          await expect(shop.getByTestId('count')).toHaveText('0');
        },
        async claim(s) {
          const [response] = await Promise.all([
            shop.waitForResponse(r => r.url() === endpoint('/claim') && r.request().method() === 'POST'),
            shop.getByRole('button', { name: '领取优惠券' }).click()
          ]);
          const data = await response.json();
          log.push({ action: 'claim', expected: s.expectedStatus, actual: response.status(), count: data.count });
          expect(response.status(), '领取接口状态码').toBe(s.expectedStatus);
          if (s.expectedStatus === 201) claimed++;
          expect(data.count, '超限请求不能增加计数').toBe(claimed);
          await expect(shop.getByRole('status')).toHaveText(s.expectedMessage ?? '领取成功');
          await expect(shop.getByTestId('count')).toHaveText(String(claimed));
        },
        async checkAdmin(s) {
          const r = await admin.goto(endpoint('/admin'));
          expect(r.status()).toBe(200);
          const count = admin.getByTestId('count');
          await expect(count).not.toHaveText('加载中');
          log.push({ action: s.action, expected: s.expectedCount, actual: Number(await count.textContent()) });
          await expect(count, '管理端计数必须和已成功的领取次数一致').toHaveText(String(s.expectedCount));
        },
        async checkApi(s) {
          const r = await request.get(endpoint('/campaign'));
          const data = await r.json();
          log.push({ action: s.action, expected: s.expectedCount, actual: data.count });
          expect(r.status()).toBe(200);
          expect(data).toMatchObject({ id, limit: scenario.limit, count: s.expectedCount });
        }
      };
      const labels = { openShop: '打开用户端', claim: '用户领取', checkAdmin: '管理端核对计数', checkApi: '接口复核' };
      for (const [index, group] of scenario.stages.entries()) {
        const run = step => test.step(labels[step.action] + (step.expectedStatus ? ' → HTTP ' + step.expectedStatus : ''),
          () => actions[step.action](step));
        if (group.length === 1) {
          await run(group[0]);
          continue;
        }
        await test.step((index + 1) + ' · 并行核对管理端与接口', async () => {
          const results = await Promise.allSettled(group.map(run));
          const errors = results.filter(r => r.status === 'rejected').map(r => r.reason);
          if (errors.length === 1) throw errors[0];
          if (errors.length > 1) throw new AggregateError(errors, '多项核验未通过');
        });
      }
    } catch (error) {
      for (const [role, page] of [['买家', shop], ['管理员', admin]]) {
        if (page && !page.isClosed()) {
          try { await testInfo.attach(role + '现场', { body: await page.screenshot({timeout: 2000}), contentType: 'image/png' }); }
          catch { /* Evidence collection must not replace the initial error. */ }
        }
      }
      throw error;
    } finally {
      try {
        await test.step('清理 · 即使断言失败也要移除测试数据', async () => {
          if (id) {
            const deletion = await request.delete(endpoint('/campaign'));
            expect(deletion.status()).toBe(200);
            const readBack = await request.get(endpoint('/campaign'));
            log.push({ action: 'deleteCampaign', expected: 404, actual: readBack.status() });
            expect(readBack.status()).toBe(404);
          }
          expect(service.remaining()).toBe(0);
        });
      } finally {
        await Promise.allSettled([shopContext?.close(), adminContext?.close()]);
        await service.close();
        const recordPath = testInfo.outputPath('steps.json');
        await require('node:fs/promises').writeFile(recordPath,
          JSON.stringify({ scenario: scenario.id, limit: scenario.limit, log }, null, 2));
        await testInfo.attach('执行记录', { path: recordPath, contentType: 'application/json' });
      }
    }
  });
}
