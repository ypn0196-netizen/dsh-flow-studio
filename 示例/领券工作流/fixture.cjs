'use strict';
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const pages = Object.fromEntries(['shop', 'admin'].map(role => [
  role, readFileSync(path.join(__dirname, role + '.html'), 'utf8')
]));

// One disposable service per case. No external hosts, accounts, databases or writes to disk.
async function createFixture() {
  const campaigns = new Map();
  const server = http.createServer(async (req, res) => {
    const reply = (status, body, html = false) => {
      res.writeHead(status, {
        'Content-Type': (html ? 'text/html' : 'application/json') + '; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      res.end(html ? body : JSON.stringify(body));
    };
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const role = req.headers['x-demo-role'];
      if (req.method === 'GET' && (url.pathname === '/shop' || url.pathname === '/admin')) {
        const view = url.pathname.slice(1);
        if (role !== view) return reply(403, { error: '角色不匹配' });
        return reply(200, pages[view], true);
      }
      if (req.method === 'POST' && url.pathname === '/campaign') {
        let text = '';
        for await (const chunk of req) text += chunk;
        const { limit } = JSON.parse(text);
        if (!Number.isInteger(limit) || limit < 1 || limit > 20) return reply(400, { error: '无效上限' });
        const id = randomUUID();
        campaigns.set(id, { limit, buyers: new Map() });
        return reply(201, { id, limit });
      }
      const id = url.searchParams.get('id');
      const campaign = campaigns.get(id);
      if (!campaign) return reply(404, { error: '活动不存在' });
      if (req.method === 'POST' && url.pathname === '/claim') {
        const user = req.headers['x-demo-user'];
        if (role !== 'shop' || !user) return reply(403, { error: '只允许测试买家领取' });
        const count = campaign.buyers.get(user) ?? 0;
        if (count >= campaign.limit) return reply(409, { message: '已达领取上限', count });
        campaign.buyers.set(user, count + 1);
        return reply(201, { message: '领取成功', count: count + 1 });
      }
      if (req.method === 'GET' && url.pathname === '/campaign') {
        const count = [...campaign.buyers.values()].reduce((a,b) => a+b, 0);
        const fakeExtra = process.env.DEMO_FAULT === 'admin' && role === 'admin' ? 1 : 0;
        return reply(200, { id, limit: campaign.limit, count: count + fakeExtra });
      }
      if (req.method === 'DELETE' && url.pathname === '/campaign') {
        campaigns.delete(id);
        return reply(200, { deleted: true });
      }
      return reply(404, { error: '没有此测试路径' });
    } catch (err) { reply(400, { error: err.message }); }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    remaining: () => campaigns.size,
    close: () => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    })
  };
}
module.exports = { createFixture };
