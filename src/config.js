import 'dotenv/config';
import path from 'node:path';
import { parseCloudinaryUrl } from './utils/cloudinaryUrl.js';

const env = process.env.NODE_ENV || 'development';

// El SDK de Cloudinary lee process.env.CLOUDINARY_URL al cargarse y se cae si el valor es incorrecto:
// lo normalizamos aquí (este módulo se carga antes) y damos un error claro si no tiene arreglo.
const cloudinary = env === 'test' ? { url: '' } : parseCloudinaryUrl(process.env.CLOUDINARY_URL);
if (cloudinary.error) {
  delete process.env.CLOUDINARY_URL;
  throw new Error(cloudinary.error);
}
if (cloudinary.url) process.env.CLOUDINARY_URL = cloudinary.url;
else delete process.env.CLOUDINARY_URL;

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
  cloudinaryUrl: cloudinary.url,
  maxPhotoSize: 5 * 1024 * 1024,
};
