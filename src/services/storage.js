import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js'; // debe ir antes que el SDK: normaliza CLOUDINARY_URL
import { HttpError } from '../utils/httpError.js';
import { v2 as cloudinary } from 'cloudinary';

/**
 * Almacenamiento de fotos.
 * - Con CLOUDINARY_URL definida (producción) las fotos se suben a Cloudinary.
 * - Sin ella (desarrollo y tests) se guardan en la carpeta local `uploads/`.
 * Los alojamientos gratuitos (Render, etc.) borran el disco en cada reinicio,
 * así que en producción hay que usar Cloudinary.
 */
export const useCloudinary = Boolean(config.cloudinaryUrl);
const FOLDER = 'gentree';
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

if (useCloudinary) {
  // El SDK lee las credenciales de la variable CLOUDINARY_URL
  cloudinary.config({ secure: true });
} else {
  fs.mkdirSync(config.uploadDir, { recursive: true });
}

/** Guarda una foto (archivo de multer en memoria) y devuelve su URL pública. */
export async function savePhoto(file) {
  if (!file) return null;
  if (!config.photosEnabled) {
    throw new HttpError(503, 'La subida de fotos no está disponible: falta configurar Cloudinary en el servidor');
  }
  if (useCloudinary) {
    const result = await new Promise((resolve, reject) => {
      cloudinary.uploader
        .upload_stream(
          {
            folder: FOLDER,
            resource_type: 'image',
            // Las fotos se muestran como mucho a ~240 px: no hace falta guardar el original enorme
            transformation: [{ width: 800, height: 800, crop: 'limit' }, { quality: 'auto', fetch_format: 'auto' }],
          },
          (err, res) => (err ? reject(err) : resolve(res)),
        )
        .end(file.buffer);
    });
    return result.secure_url;
  }
  const name = crypto.randomUUID() + EXT[file.mimetype];
  await fs.promises.writeFile(path.join(config.uploadDir, name), file.buffer);
  return `/uploads/${name}`;
}

/** public_id de Cloudinary a partir de su URL, solo si es una foto nuestra. */
function cloudinaryPublicId(url) {
  const m = url.match(/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/(?:[^/]+\/)*?(?:v\d+\/)?(gentree\/[^.]+)\.\w+$/);
  return m?.[1] ?? null;
}

/** Borra una foto guardada por nosotros. Ignora URLs externas (p. ej. avatares de Google). */
export async function removePhoto(url) {
  if (!url) return;
  if (url.startsWith('/uploads/')) {
    await fs.promises.unlink(path.join(config.uploadDir, path.basename(url))).catch(() => {});
    return;
  }
  const publicId = useCloudinary && cloudinaryPublicId(url);
  if (publicId) await cloudinary.uploader.destroy(publicId).catch((e) => console.error('Cloudinary destroy', e));
}

export const __test = { cloudinaryPublicId };
