import 'dotenv/config';
import path from 'node:path';
import { parseCloudinaryUrl } from './utils/cloudinaryUrl.js';

const env = process.env.NODE_ENV || 'development';

/**
 * Orígenes permitidos (CORS y Socket.IO). El navegador envía el origen sin barra final ni ruta
 * y en minúsculas, así que normalizamos lo que venga en CLIENT_URL (p. ej. "https://Web.pages.dev/").
 */
export function parseOrigins(value) {
  return String(value)
    .split(',')
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean)
    .map((s) => {
      try {
        return new URL(s).origin;
      } catch {
        return s.replace(/\/+$/, '').toLowerCase();
      }
    });
}

// El SDK de Cloudinary lee process.env.CLOUDINARY_URL al cargarse y se cae si el valor es incorrecto:
// lo normalizamos aquí (este módulo se carga antes). Si no tiene arreglo, el servidor arranca igual
// y solo se desactiva la subida de fotos, con un aviso claro en el log.
const cloudinary = env === 'test' ? { url: '' } : parseCloudinaryUrl(process.env.CLOUDINARY_URL);
if (cloudinary.url) process.env.CLOUDINARY_URL = cloudinary.url;
else delete process.env.CLOUDINARY_URL;
if (cloudinary.error) {
  console.error(`⚠️  CLOUDINARY_URL no es válida: ${cloudinary.error}. La subida de fotos queda desactivada.`);
} else if (env === 'production' && !cloudinary.url) {
  console.error('⚠️  Falta CLOUDINARY_URL: la subida de fotos queda desactivada (el disco del servidor no es persistente).');
}

if (env === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'cambia-este-secreto')) {
  throw new Error('JWT_SECRET debe configurarse en producción');
}

export const config = {
  env,
  port: Number(process.env.PORT) || 3000,
  clientUrls: parseOrigins(process.env.CLIENT_URL || 'http://localhost:5173'),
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
  // En producción no se guardan fotos en disco: sin Cloudinary válido, las subidas se rechazan
  photosEnabled: Boolean(cloudinary.url) || env !== 'production',
  maxPhotoSize: 5 * 1024 * 1024,
  // Cuentas que reciben el rol de superadministrador al arrancar (recuperación de acceso)
  superadminUsernames: (process.env.SUPERADMIN_USERNAMES || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
};
