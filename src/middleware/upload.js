import multer from 'multer';
import { config } from '../config.js';
import { badRequest } from '../utils/httpError.js';

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/**
 * Recibe la foto en memoria (máx. 5 MB). Se guarda después, en el handler,
 * una vez comprobados los permisos (ver services/storage.js).
 */
export const uploadPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxPhotoSize, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.includes(file.mimetype)) cb(null, true);
    else cb(badRequest('La foto debe ser JPG, PNG, WEBP o GIF'));
  },
}).single('photo');
