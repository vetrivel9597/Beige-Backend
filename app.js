
require('./config/environment');

var createError = require('http-errors');
var express = require('express');
var fs = require('fs');
const path = require('path');
var cookieParser = require('cookie-parser');
var compression = require('compression');
var logger = require('morgan');
const mongoose = require("mongoose");
const userRouter = require('./routes/userRoute');
const adminRouter = require('./routes/adminRoute');
const bodyParser = require('body-parser');
const cors = require('cors');
const session = require('express-session');

var app = express();


const allowedOrigins = [
  process.env.FRONTEND_URL,
  process.env.ADMIN_URL,
  ...(process.env.NODE_ENV !== 'production' ? ['http://localhost:5173'] : [])
]
  .flatMap((value) => String(value || '').split(','))
  .map((value) => value.trim())
  .filter(Boolean)
  .map((value) => {
    try {
      return new URL(value).origin;
    } catch (error) {
      console.error('Invalid CORS origin:', value);
      return null;
    }
  })
  .filter(Boolean);

console.log('Allowed CORS Origins:', allowedOrigins);

app.use(cors({
  origin(origin, callback) {
    let isLocalDevelopmentOrigin = false;
    if (process.env.NODE_ENV !== 'production' && origin) {
      try {
        const { hostname } = new URL(origin);
        isLocalDevelopmentOrigin = ['localhost', '127.0.0.1', '::1'].includes(hostname);
      } catch (error) {
        isLocalDevelopmentOrigin = false;
      }
    }

    if (!origin || allowedOrigins.includes(origin) || isLocalDevelopmentOrigin) {
      return callback(null, true);
    }

    console.log('Blocked CORS origin:', origin);
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  allowedHeaders: [
    'Origin',
    'X-Requested-With',
    'Content-Type',
    'Accept',
    'Authorization'
  ],
  methods: [
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS'
  ]
}));


app.use(logger('dev'));
// Event streams must not be buffered by compression.
app.use(compression({
  filter: (req, res) => !String(res.getHeader('Content-Type') || '').startsWith('text/event-stream') &&
    compression.filter(req, res),
}));
app.use(express.json());
app.use(bodyParser.urlencoded({ extended: false }));
app.use(cookieParser());


app.get('/sitemap.xml', async (req, res, next) => {
  try {
    const sitemapPath = path.join(__dirname, 'public', 'sitemap.xml');

    const sitemap = await fs.promises.readFile(
      sitemapPath,
      'utf8'
    );

    const frontendOrigin = (
      process.env.FRONTEND_URL || 'http://localhost:5173'
    ).replace(/\/+$/, '');

    const dynamicSitemap = sitemap.replace(
      /<loc>(.*?)<\/loc>/g,
      (_match, location) => {
        const pathOrUrl = new URL(
          location,
          `${frontendOrigin}/`
        ).pathname;

        return `<loc>${frontendOrigin}${pathOrUrl}</loc>`;
      }
    );

    // Every active product page, unless the file already lists it.
    const { productSitemapEntries } = require('./services/productSlugs');
    const entries = (await productSitemapEntries(frontendOrigin))
      .filter(({ loc }) => !dynamicSitemap.includes(`<loc>${loc}</loc>`))
      .map(({ loc, lastmod }) => `  <url><loc>${loc.replace(/&/g, '&amp;')}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>weekly</changefreq></url>\n`)
      .join('');
    res.type('application/xml').send(dynamicSitemap.replace('</urlset>', `${entries}</urlset>`));

  } catch (error) {
    next(error);
  }
});


const adminAuth = require('./Middleware/adminAuth');
const checkAdminPermission = require('./Middleware/CheckAdminPermission');
for (const route of ['/invoices', '/Assets/invoices']) {
  app.use(route, adminAuth, checkAdminPermission('ORDERS', 'view'),
    express.static(path.join(__dirname, 'public', route), { fallthrough: false, index: false }));
}
app.use(express.static(path.join(__dirname, 'public')));


const storefrontBuild = process.env.STOREFRONT_BUILD_DIR
  ? path.resolve(process.env.STOREFRONT_BUILD_DIR)
  : path.join(__dirname, '..', 'Beige', 'dist');

// ================= SESSION =================

app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: true
}));

// ================= ROUTES =================

app.get('/api/v1/ai/config', require('./services/aiAvailability').publicConfig);
app.post('/api/v1/ai/events', express.json({ limit: '1kb' }), require('./services/aiFunnel').recordEvent);
app.post('/api/v1/webhooks/courier', require('./services/courierWebhook').handleCourierWebhook);
app.use('/api/admin/v1/ai', require('./routes/aiAdminRoute'));
app.use('/user', userRouter);
app.use('/admin', adminRouter);

// Vite puts a content hash in these file names, so browsers can keep them.
app.use('/assets', express.static(path.join(storefrontBuild, 'assets'), { immutable: true, maxAge: '1y' }));
app.use(express.static(storefrontBuild, { index: false }));
app.get('/products/:slug', require('./services/productPage').productPage(storefrontBuild));
app.get('*', (req, res, next) => {
  if (/^\/(user|admin)(?:\/|$)/.test(req.path) || !req.accepts('html')) return next();
  return res.sendFile(path.join(storefrontBuild, 'index.html'), (error) => {
    if (error) next(error);
  });
});

// ================= 404 ERROR =================

app.use(function (req, res, next) {
  next(createError(404));
});

// ================= ERROR HANDLER =================

app.use(function (err, req, res, next) {
  res.status(err.status || 500).json({
    status: false,
    message: err.message || 'Internal server error'
  });
});

// ================= MONGODB CONNECTION =================

const MONGODB_URI = process.env.MONGODB_URI;

mongoose.connect(MONGODB_URI)
  .then(() => {
    console.log('MongoDB connected');
  })
  .catch((err) => {
    console.error('MongoDB connection error:', err);
  });

module.exports = app;
