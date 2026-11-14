import 'dotenv/config';
import path from 'node:path';

const env = process.env.NODE_ENV || 'development';

if (env === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'cambia-este-secreto')) {
  throw new Error('JWT_SECRET debe configurarse en producción');
}

export const config = {
  env,
  port: Number(process.env.PORT) || 3000,
  clientUrls: (process.env.CLIENT_URL || 'http://localhost:5173').split(',').map((s) => s.trim()),
  databaseUrl:
    env === 'test'
      ? process.env.TEST_DATABASE_URL || 'postgres://gentree:gentree@localhost:5432/gentree_test'
      : process.env.DATABASE_URL || 'postgres://gentree:gentree@localhost:5432/gentree',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  uploadDir: path.resolve(process.env.UPLOAD_DIR || 'uploads'),
  // Formato: cloudinary://<api_key>:<api_secret>@<cloud_name>. Vacío = fotos en disco local
  cloudinaryUrl: env === 'test' ? '' : process.env.CLOUDINARY_URL || '',
  maxPhotoSize: 5 * 1024 * 1024,
};
