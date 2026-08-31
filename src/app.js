require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');

const routes = require('./routes/index.route');
const errorHandler = require('./middlewares/errorHandler');
const { frontendUrl } = require('./config/config');

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    compression({
      filter: (req, res) => {
        if (
          req.originalUrl.includes('/files/stream') ||
          req.originalUrl.includes('/files/download')
        ) {
          return false;
        }
        return compression.filter(req, res);
      },
    })
  );
  app.use(morgan('dev'));
  const corsOrigins =
    process.env.NODE_ENV === 'production'
      ? frontendUrl
      : [frontendUrl,
        'https://file-pilot.aritra.online',
        'http://localhost:5173',
        'http://localhost:5174',];

  app.use(
    cors({
      origin: corsOrigins,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Upload-Id', 'Range'],
      exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length', 'Content-Type'],
    })
  );
  app.use(cookieParser());
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json({ limit: '10mb' }));

  app.get('/', (req, res) => {
    res.json({ success: true, message: 'Welcome to File Plot Backend API' });
  });

  app.get('/health', (req, res) => {
    res.json({ success: true, message: 'OK' });
  });

  app.use('/api/v1', routes);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
