import { Telegraf } from 'telegraf';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOT_TOKEN = process.env.BOT_TOKEN;
const WEBAPP_URL = process.env.WEBAPP_URL || '';
const PORT = process.env.PORT || 3000;

if (!BOT_TOKEN) {
  console.error('ERROR: BOT_TOKEN env var is missing!');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);
const users = new Map();
const friendLinks = new Map();

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(userId, payload) {
  for (const c of wss.clients) {
    if (c.readyState === 1 && c.userId !== userId) {
      c.send(JSON.stringify({ type: 'location', userId, ...payload }));
    }
  }
}

bot.start((ctx) => {
  if (WEBAPP_URL) {
    return ctx.reply('Открой карту:', {
      reply_markup: {
        inline_keyboard: [[{ text: '🗺️ Открыть Blink', web_app: { url: WEBAPP_URL } }]]
      }
    });
  }
  return ctx.reply('Привет! Настрой WEBAPP_URL в переменных окружения.');
});

bot.command('me', (ctx) =>
  ctx.reply(`Твой ID: ${ctx.from.id}\nДругу нужно: /add ${ctx.from.id}`)
);

bot.command('add', (ctx) => {
  const fid = Number(ctx.message.text.split(' ')[1]);
  if (!fid) return ctx.reply('Использование: /add 123456789');
  const me = ctx.from.id;
  if (!friendLinks.has(me)) friendLinks.set(me, new Set());
  if (!friendLinks.has(fid)) friendLinks.set(fid, new Set());
  friendLinks.get(me).add(fid);
  friendLinks.get(fid).add(me);
  ctx.reply('✅ Теперь вы друзья');
});

bot.on('message', (ctx) => {
  const loc = ctx.message.location;
  if (!loc) return;
  const id = ctx.from.id;
  const name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || 'User';
  const prev = users.get(id) || {};
  const rec = {
    name,
    lat: loc.latitude,
    lng: loc.longitude,
    updatedAt: Date.now(),
    frozen: prev.frozen ?? false
  };
  users.set(id, rec);
  broadcast(id, rec);
});

bot.launch().then(() => console.log('Bot started'));

app.post('/api/location', (req, res) => {
  const { userId, lat, lng, name } = req.body;
  const id = Number(userId);
  const prev = users.get(id) || {};
  const rec = {
    name: name || prev.name || 'User',
    lat,
    lng,
    updatedAt: Date.now(),
    frozen: prev.frozen ?? false
  };
  users.set(id, rec);
  broadcast(id, rec);
  res.json({ ok: true });
});

app.get('/api/friends/:userId', (req, res) => {
  const set = friendLinks.get(Number(req.params.userId));
  if (!set) return res.json([]);
  const out = [];
  for (const fid of set) {
    const u = users.get(fid);
    if (u && !u.frozen) out.push({ id: fid, ...u });
  }
  res.json(out);
});

app.post('/api/freeze', (req, res) => {
  const u = users.get(Number(req.body.userId));
  if (u) u.frozen = !!req.body.frozen;
  res.json({ ok: true });
});

app.get('/health', (_, res) => res.json({ ok: true, ts: Date.now() }));

app.use(express.static(path.join(__dirname, 'public')));

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  ws.userId = Number(url.searchParams.get('userId'));
});

server.listen(PORT, () => console.log(`Server on :${PORT}`));