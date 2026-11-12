import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { config } from '../config.js';
import { badRequest } from '../utils/httpError.js';

fs.mkdirSync(config.uploadDir, { recursive: true });

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

export const uploadPhoto = multer({
  storage: multer.diskStorage({
    destination: config.uploadDir,
    filename: (_req, file, cb) => cb(null, crypto.randomUUID() + EXT[file.mimetype]),
  }),
  limits: { fileSize: config.maxPhotoSize, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (EXT[file.mimetype]) cb(null, true);
    else cb(badRequest('La foto debe ser JPG, PNG, WEBP o GIF'));
  },
}).single('photo');

export const photoUrlFor = (file) => (file ? `/uploads/${file.filename}` : null);

/** Borra del disco una foto previamente subida (ignora URLs externas). */
export async function removePhoto(url) {
  if (!url || !url.startsWith('/uploads/')) return;
  const file = path.join(config.uploadDir, path.basename(url));
  await fs.promises.unlink(file).catch(() => {});
}
