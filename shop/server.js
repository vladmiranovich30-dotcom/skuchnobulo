import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';

const { BOT_TOKEN, ADMIN_ID, PORT = 3000 } = process.env;
if (!BOT_TOKEN || !ADMIN_ID) { console.error('Задайте BOT_TOKEN и ADMIN_ID'); process.exit(1); }

const FILE = './data.json';
const db = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { items: [], orders: [], counter: 0 };
const save = () => fs.writeFileSync(FILE, JSON.stringify(db));

const tg = (chat_id, text) =>
  fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id, text }),
  }).catch(() => {});

function auth(req, res, next) {
  const p = new URLSearchParams(req.get('x-init-data') || '');
  const hash = p.get('hash'); p.delete('hash');
  const str = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const calc = crypto.createHmac('sha256', secret).update(str).digest('hex');
  if (!hash || calc !== hash) return res.status(401).json({ error: 'Откройте магазин из Telegram' });
  req.user = JSON.parse(p.get('user'));
  req.isAdmin = String(req.user.id) === String(ADMIN_ID);
  next();
}
const admin = (req, res, next) => (req.isAdmin ? next() : res.status(403).json({ error: 'Нет доступа' }));

const app = express();
app.use(express.json({ limit: '3mb' }));
app.use(express.static('public'));

app.get('/api/items', auth, (req, res) => res.json({ isAdmin: req.isAdmin, items: db.items }));

app.post('/api/items', auth, admin, (req, res) => {
  const { id, name, description = '', price, image = '', available = true } = req.body;
  if (!name || !(Number(price) >= 0)) return res.status(400).json({ error: 'Укажите название и цену' });
  const item = { id: id || crypto.randomUUID(), name: String(name).slice(0, 100),
    description: String(description).slice(0, 1000), price: Number(price), image, available: !!available };
  const i = db.items.findIndex(x => x.id === item.id);
  i >= 0 ? (db.items[i] = item) : db.items.push(item);
  save(); res.json(item);
});

app.delete('/api/items/:id', auth, admin, (req, res) => {
  db.items = db.items.filter(x => x.id !== req.params.id); save(); res.json({ ok: true });
});

app.get('/api/orders', auth, admin, (req, res) => res.json(db.orders.slice().reverse()));

app.post('/api/orders', auth, async (req, res) => {
  const { lines = [], phone = '', comment = '' } = req.body;
  const rows = lines.map(l => {
    const it = db.items.find(x => x.id === l.id && x.available);
    const qty = Math.max(1, Math.min(99, parseInt(l.qty) || 1));
    return it && { id: it.id, name: it.name, price: it.price, qty };
  }).filter(Boolean);
  if (!rows.length) return res.status(400).json({ error: 'Корзина пуста' });
  const total = rows.reduce((s, r) => s + r.price * r.qty, 0);
  const order = { number: ++db.counter, date: new Date().toISOString(), total, rows,
    phone: String(phone).slice(0, 40), comment: String(comment).slice(0, 500),
    customer: { id: req.user.id, name: [req.user.first_name, req.user.last_name].filter(Boolean).join(' '), username: req.user.username || '' } };
  db.orders.push(order); save();

  const list = rows.map(r => `• ${r.name} × ${r.qty} = ${r.price * r.qty}`).join('\n');
  tg(ADMIN_ID, `Новый заказ №${order.number}\n${list}\nИтого: ${total}\n\nКлиент: ${order.customer.name}${order.customer.username ? ' @' + order.customer.username : ''}\nТел.: ${order.phone || '—'}\nКомментарий: ${order.comment || '—'}`);
  tg(req.user.id, `Ваш заказ №${order.number} принят.\n${list}\nИтого: ${total}`);
  res.json({ number: order.number, total });
});

app.listen(PORT, () => console.log('Магазин запущен на порту ' + PORT));
