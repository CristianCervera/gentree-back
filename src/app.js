import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config.js';
import { dbStatus } from './db/status.js';
import authRoutes from './routes/auth.routes.js';
import usersRoutes from './routes/users.routes.js';
import treesRoutes from './routes/trees.routes.js';
import messagesRoutes from './routes/messages.routes.js';
import adminRoutes from './routes/admin.routes.js';
import invitesRoutes from './routes/invites.routes.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: config.clientUrls }));
  app.use(express.json({ limit: '100kb' }));
  if (config.env === 'development') app.use(morgan('dev'));

  // Fotos en disco local (solo cuando no se usa Cloudinary)
  app.use('/uploads', express.static(config.uploadDir, { maxAge: '7d', index: false }));

  // Siempre responde 200 (el proceso está vivo) e informa del estado de la base de datos
  app.get('/api/health', (_req, res) =>
    res.json({ ok: true, db: dbStatus.state, ...(dbStatus.error && { dbError: dbStatus.error }) }),
  );
  app.get('/api/config', (_req, res) => res.json({ googleClientId: config.googleClientId || null }));
  app.use('/api/auth', authRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/trees', treesRoutes);
  app.use('/api/messages', messagesRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/invites', invitesRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
