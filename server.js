require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');

const app = express();
const PORT = process.env.PORT || 3000;

// ============================================================
// Хранилище данных (JSON-файлы — для простого деплоя без БД)
// ============================================================
const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(__dirname, 'public/uploads');

// Создаём папки автоматически, если их нет (важно для деплоя на Render и др.)
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const SERVICES_FILE = path.join(DATA_DIR, 'services.json');
const WORKS_FILE = path.join(DATA_DIR, 'works.json');
const MASTERS_FILE = path.join(DATA_DIR, 'masters.json');
const REQUESTS_FILE = path.join(DATA_DIR, 'requests.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

function readJSON(file, fallback) {
  try {
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, JSON.stringify(fallback, null, 2));
      return fallback;
    }
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (e) {
    return fallback;
  }
}

function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

// Инициализация дефолтных данных
if (!fs.existsSync(SERVICES_FILE)) {
  writeJSON(SERVICES_FILE, [
    { id: 1, name: 'Женская стрижка', price: 'от 2 500 ₽', duration: '60 мин', description: 'Стрижка с учётом структуры волос и формы лица' },
    { id: 2, name: 'Окрашивание', price: 'от 5 000 ₽', duration: '180 мин', description: 'Сложное окрашивание премиальными красителями' },
    { id: 3, name: 'Маникюр', price: 'от 1 800 ₽', duration: '90 мин', description: 'Аппаратный маникюр с покрытием гель-лаком' },
    { id: 4, name: 'Макияж', price: 'от 3 500 ₽', duration: '60 мин', description: 'Дневной, вечерний или свадебный макияж' }
  ]);
}
if (!fs.existsSync(WORKS_FILE)) {
  writeJSON(WORKS_FILE, []);
}
if (!fs.existsSync(MASTERS_FILE)) {
  writeJSON(MASTERS_FILE, [
    { id: 1, name: 'Анна Соколова', role: 'Стилист-колорист', experience: '8 лет опыта', photo: '' },
    { id: 2, name: 'Мария Иванова', role: 'Мастер маникюра', experience: '5 лет опыта', photo: '' }
  ]);
}
if (!fs.existsSync(REQUESTS_FILE)) {
  writeJSON(REQUESTS_FILE, []);
}
if (!fs.existsSync(SETTINGS_FILE)) {
  writeJSON(SETTINGS_FILE, {
    salonName: 'Étoile',
    tagline: 'Студия красоты',
    description: 'Превращаем визит в ритуал, а внешность — в ваш самый честный язык.',
    phone: '+7 (999) 123-45-67',
    address: 'Москва, ул. Большая Никитская, 24',
    workHours: 'Ежедневно с 10:00 до 22:00',
    instagram: '',
    telegram: ''
  });
}

// ============================================================
// Middleware
// ============================================================
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  secret: process.env.SESSION_SECRET || 'change-me-please',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// Загрузка изображений
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, 'public/uploads')),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, Date.now() + '-' + Math.round(Math.random() * 1e6) + ext);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 МБ
  fileFilter: (req, file, cb) => {
    if (/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error('Только изображения'));
  }
});

// Защита админских роутов
function requireAuth(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Не авторизован' });
  return res.redirect('/admin/login');
}

// ============================================================
// Telegram
// ============================================================
async function sendToTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.warn('⚠️  Telegram не настроен — TELEGRAM_BOT_TOKEN или TELEGRAM_CHAT_ID отсутствуют');
    return { ok: false, reason: 'not_configured' };
  }
  try {
    const url = `https://api.telegram.org/bot${token}/sendMessage`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML'
      })
    });
    const data = await res.json();
    return data;
  } catch (e) {
    console.error('Ошибка отправки в Telegram:', e.message);
    return { ok: false, reason: e.message };
  }
}

// ============================================================
// Публичные API-эндпоинты
// ============================================================

// Данные для главной страницы
app.get('/api/site-data', (req, res) => {
  res.json({
    settings: readJSON(SETTINGS_FILE, {}),
    services: readJSON(SERVICES_FILE, []),
    works: readJSON(WORKS_FILE, []),
    masters: readJSON(MASTERS_FILE, [])
  });
});

// Создание заявки + отправка в Telegram
app.post('/api/requests', async (req, res) => {
  const { name, phone, service, message } = req.body;

  if (!name || !phone) {
    return res.status(400).json({ error: 'Укажите имя и телефон' });
  }

  // Простая валидация телефона
  const cleanPhone = String(phone).replace(/\D/g, '');
  if (cleanPhone.length < 10) {
    return res.status(400).json({ error: 'Некорректный номер телефона' });
  }

  const requests = readJSON(REQUESTS_FILE, []);
  const newRequest = {
    id: Date.now(),
    name: String(name).slice(0, 100),
    phone: String(phone).slice(0, 30),
    service: String(service || '').slice(0, 100),
    message: String(message || '').slice(0, 1000),
    createdAt: new Date().toISOString(),
    status: 'new'
  };
  requests.unshift(newRequest);
  writeJSON(REQUESTS_FILE, requests);

  // Уведомление в Telegram
  const tgText =
    `🌸 <b>Новая заявка</b>\n\n` +
    `<b>Имя:</b> ${escapeHTML(newRequest.name)}\n` +
    `<b>Телефон:</b> ${escapeHTML(newRequest.phone)}\n` +
    (newRequest.service ? `<b>Услуга:</b> ${escapeHTML(newRequest.service)}\n` : '') +
    (newRequest.message ? `<b>Сообщение:</b> ${escapeHTML(newRequest.message)}\n` : '') +
    `\n<i>${new Date(newRequest.createdAt).toLocaleString('ru-RU')}</i>`;

  sendToTelegram(tgText); // не дожидаемся — пользователь получает ответ быстрее

  res.json({ ok: true, id: newRequest.id });
});

function escapeHTML(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ============================================================
// Админка — авторизация
// ============================================================
app.get('/admin/login', (req, res) => {
  res.sendFile(path.join(__dirname, 'views/login.html'));
});

app.post('/admin/login', async (req, res) => {
  const { login, password } = req.body;
  const ADMIN_LOGIN = process.env.ADMIN_LOGIN || 'admin';
  const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

  if (login === ADMIN_LOGIN && password === ADMIN_PASSWORD) {
    req.session.isAdmin = true;
    return res.redirect('/admin');
  }
  res.redirect('/admin/login?error=1');
});

app.get('/admin/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/admin/login'));
});

// Главная страница админки
app.get('/admin', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'views/admin.html'));
});

// ============================================================
// Админка — API (защищённые)
// ============================================================

// Заявки
app.get('/api/admin/requests', requireAuth, (req, res) => {
  res.json(readJSON(REQUESTS_FILE, []));
});
app.patch('/api/admin/requests/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const requests = readJSON(REQUESTS_FILE, []);
  const idx = requests.findIndex(r => r.id === id);
  if (idx === -1) return res.status(404).json({ error: 'Не найдено' });
  if (req.body.status) requests[idx].status = req.body.status;
  writeJSON(REQUESTS_FILE, requests);
  res.json(requests[idx]);
});
app.delete('/api/admin/requests/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  let requests = readJSON(REQUESTS_FILE, []);
  requests = requests.filter(r => r.id !== id);
  writeJSON(REQUESTS_FILE, requests);
  res.json({ ok: true });
});

// CRUD-фабрика для услуг/работ/мастеров
function crudRoutes(routePath, file, allowImage = false) {
  app.get(`/api/admin/${routePath}`, requireAuth, (req, res) => {
    res.json(readJSON(file, []));
  });

  const middlewares = allowImage ? [requireAuth, upload.single('image')] : [requireAuth];

  app.post(`/api/admin/${routePath}`, ...middlewares, (req, res) => {
    const items = readJSON(file, []);
    const item = { id: Date.now(), ...req.body };
    if (req.file) item.photo = '/uploads/' + req.file.filename;
    items.push(item);
    writeJSON(file, items);
    res.json(item);
  });

  app.put(`/api/admin/${routePath}/:id`, ...middlewares, (req, res) => {
    const id = Number(req.params.id);
    const items = readJSON(file, []);
    const idx = items.findIndex(x => x.id === id);
    if (idx === -1) return res.status(404).json({ error: 'Не найдено' });
    items[idx] = { ...items[idx], ...req.body, id };
    if (req.file) items[idx].photo = '/uploads/' + req.file.filename;
    writeJSON(file, items);
    res.json(items[idx]);
  });

  app.delete(`/api/admin/${routePath}/:id`, requireAuth, (req, res) => {
    const id = Number(req.params.id);
    let items = readJSON(file, []);
    items = items.filter(x => x.id !== id);
    writeJSON(file, items);
    res.json({ ok: true });
  });
}

crudRoutes('services', SERVICES_FILE);
crudRoutes('works', WORKS_FILE, true);
crudRoutes('masters', MASTERS_FILE, true);

// Настройки сайта
app.get('/api/admin/settings', requireAuth, (req, res) => {
  res.json(readJSON(SETTINGS_FILE, {}));
});
app.put('/api/admin/settings', requireAuth, (req, res) => {
  writeJSON(SETTINGS_FILE, req.body);
  res.json(req.body);
});

// Тест отправки в Telegram
app.post('/api/admin/test-telegram', requireAuth, async (req, res) => {
  const result = await sendToTelegram('✅ Тестовое сообщение из админки — Telegram настроен правильно.');
  res.json(result);
});

// ============================================================
// Главная страница сайта
// ============================================================
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'views/index.html'));
});

// ============================================================
// Запуск
// ============================================================
app.listen(PORT, () => {
  console.log(`\n🌸 Сайт салона: http://localhost:${PORT}`);
  console.log(`🔐 Админка:     http://localhost:${PORT}/admin/login`);
  console.log(`   логин:       ${process.env.ADMIN_LOGIN || 'admin'}`);
  console.log(`   пароль:      ${process.env.ADMIN_PASSWORD || 'admin123'}\n`);
});
