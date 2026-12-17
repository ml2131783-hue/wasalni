// سيرفر وصلني: يفتح التطبيق ويخدم الطلبات، بدون أي مكتبات خارجية
const http = require('http');
const fs = require('fs');
const PAGE = fs.readFileSync(__dirname + '/index.html');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const TEST_CODE = '1234'; // تجريبي لين نربطو خدمة رسائل SMS
const PHONE = /^09[1-4]\d{7}$/;
const pending = new Map(); // رقم الهاتف -> { code, expires, tries }
const sessions = new Map(); // token -> رقم الهاتف
const orders = []; // تنمسح لما السيرفر يعاود التشغيل
const PRICES = { normal: 10, family: 15, truck: 30 }; // أسعار تجريبية بالدينار

// الطلب المفتوح الخاص بالمستخدم (كزبون أو كسائق)
const active = (o) => o.status === 'waiting' || o.status === 'accepted';

function handleOrders(res, url, body, phone) {
  if (url === '/orders/create') {
    const from = String(body.from || '').trim().slice(0, 100);
    const to = String(body.to || '').trim().slice(0, 100);
    if (!from || !to || !Object.hasOwn(PRICES, body.car)) return send(res, 400, { error: 'بيانات الطلب ناقصة' });
    if (orders.some((o) => o.customer === phone && active(o))) return send(res, 400, { error: 'عندك طلب مفتوح' });
    const order = {
      id: crypto.randomUUID(), customer: phone, driver: null, from, to,
      goods: String(body.goods || '').slice(0, 100), car: body.car,
      price: PRICES[body.car], status: 'waiting',
    };
    orders.push(order);
    return send(res, 200, { order });
  }
  if (url === '/orders/mine') {
    const mine = orders.filter((o) => o.customer === phone).pop();
    return send(res, 200, { order: mine || null });
  }
  if (url === '/orders/driver') {
    const current = orders.find((o) => o.driver === phone && o.status === 'accepted');
    // رقم الزبون ما يظهرش للسائق إلا بعد القبول
    const list = orders
      .filter((o) => o.status === 'waiting' && o.customer !== phone)
      .map(({ customer, ...rest }) => rest);
    return send(res, 200, { current: current || null, list });
  }

  const order = orders.find((o) => o.id === body.id);
  if (!order) return send(res, 404, { error: 'الطلب غير موجود' });

  if (url === '/orders/accept') {
    if (order.status !== 'waiting' || order.customer === phone) return send(res, 400, { error: 'الطلب ما عادش متاح' });
    if (orders.some((o) => o.driver === phone && o.status === 'accepted')) return send(res, 400, { error: 'كمل رحلتك الحالية أول' });
    order.driver = phone;
    order.status = 'accepted';
  } else if (url === '/orders/cancel') {
    if (order.customer !== phone || !active(order)) return send(res, 400, { error: 'ما تقدرش تلغي' });
    order.status = 'cancelled';
  } else if (url === '/orders/done') {
    if (order.driver !== phone || order.status !== 'accepted') return send(res, 400, { error: 'ما تقدرش تنهي الرحلة' });
    order.status = 'done';
  } else {
    return send(res, 404, { error: 'غير موجود' });
  }
  send(res, 200, { order });
}

function send(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 10000) req.destroy();
    });
    req.on('end', () => {
      try { resolve(JSON.parse(raw) || {}); } catch { resolve({}); }
    });
  });
}

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 200, {});
  if (req.method === 'GET' && req.url.split('?')[0] === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(PAGE);
  }
  if (req.method !== 'POST') return send(res, 404, { error: 'غير موجود' });

  const body = await readBody(req);
  if (req.url.startsWith('/orders/')) {
    const user = sessions.get(req.headers.authorization);
    if (!user) return send(res, 401, { error: 'سجل دخولك من جديد' });
    return handleOrders(res, req.url, body, user);
  }

  const { phone, code } = body;
  if (!PHONE.test(phone)) return send(res, 400, { error: 'رقم الهاتف غير صحيح' });

  if (req.url === '/auth/send-code') {
    pending.set(phone, { code: TEST_CODE, expires: Date.now() + 5 * 60 * 1000, tries: 0 });
    return send(res, 200, { ok: true });
  }

  if (req.url === '/auth/verify') {
    const entry = pending.get(phone);
    if (!entry || Date.now() > entry.expires) return send(res, 400, { error: 'انتهت صلاحية الرمز' });
    if (++entry.tries > 5) return send(res, 429, { error: 'محاولات كثيرة، اطلب رمز جديد' });
    if (code !== entry.code) return send(res, 400, { error: 'الرمز غلط' });
    pending.delete(phone);
    const token = crypto.randomUUID();
    sessions.set(token, phone);
    return send(res, 200, { ok: true, token });
  }

  send(res, 404, { error: 'غير موجود' });
}).listen(PORT, () => console.log('Wasalni server on port ' + PORT));
