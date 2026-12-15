import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import crypto from 'crypto';

const PORT = process.env.PORT || 3000;
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'change-me';
const SIZE = 128;
const COOLDOWN_MS = 2000;

const gridOwner = new Array(SIZE * SIZE).fill(null);
const gridColor = new Array(SIZE * SIZE).fill(null);
const cooldown = new Map();
const sessions = new Map();

const app = express();
app.use(express.json());
app.use(cors({ origin: true, credentials: true }));
app.use(express.static('public'));

app.get('/api/ping', (req, res) => res.json({ ok: true, time: Date.now() }));

app.post('/api/join', (req, res) => {
  const name = (req.body?.name || '').trim().slice(0, 24);
  if (!name) return res.status(400).json({ error: 'name required' });
  const token = crypto.randomBytes(24).toString('hex');
  const isAdmin = req.body?.adminKey === ADMIN_SECRET;
  sessions.set(token, { name, isAdmin });
  res.json({ token, name, isAdmin });
});

app.get('/api/me', (req, res) => {
  const token = req.headers['x-token'];
  const s = sessions.get(token);
  if (!s) return res.status(401).json({ error: 'no session' });
  res.json({ name: s.name, isAdmin: s.isAdmin });
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true, credentials: true } });

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const s = sessions.get(token);
  if (!s) return next(new Error('bad token'));
  socket.data.user = { token, ...s };
  next();
});

function publicState() {
  const areas = {};
  for (let i = 0; i < gridOwner.length; i++) {
    const o = gridOwner[i];
    if (o !== null) areas[o] = (areas[o] || 0) + 1;
  }
  return { size: SIZE, gridOwner, gridColor, areas };
}

io.on('connection', (socket) => {
  const user = socket.data.user;
  socket.emit('init', publicState());

  socket.on('pixel', ({ x, y, color }) => {
    if (typeof x !== 'number' || typeof y !== 'number') return;
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) return;

    const now = Date.now();
    const last = cooldown.get(user.token) || 0;
    if (now - last < COOLDOWN_MS) return;
    cooldown.set(user.token, now);

    const idx = y * SIZE + x;
    gridOwner[idx] = user.token;
    gridColor[idx] = color;
    io.emit('pixel', { x, y, owner: user.token, color });
  });

  socket.on('clear', () => {
    if (!user.isAdmin) return;
    gridOwner.fill(null);
    gridColor.fill(null);
    io.emit('clear');
  });
});

server.listen(PORT, () => console.log('listening on', PORT));
