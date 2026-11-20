import multer from 'multer';
import { HttpError } from '../utils/httpError.js';
import { requestLocale, translate } from '../i18n.js';

export function notFoundHandler(req, res) {
  res.status(404).json({ error: translate('Ruta no encontrada', requestLocale(req)) });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  const locale = requestLocale(req);
  const t = (msg) => translate(msg, locale);
  // Envuelve res.json para traducir el mensaje de error en un único sitio
  const send = (status, body) => res.status(status).json({ ...body, error: t(body.error) });

  if (err instanceof HttpError) {
    const details = err.details?.map((d) => ({ ...d, message: t(d.message) }));
    return send(err.status, { error: err.message, details });
  }
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'La foto supera el tamaño máximo (5 MB)' : err.message;
    return send(400, { error: msg });
  }
  if (err?.type === 'entity.parse.failed') {
    return send(400, { error: 'JSON no válido' });
  }
  // Base de datos inaccesible: respuesta clara en lugar de una petición colgada o un 500
  const DB_DOWN = ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', '57P01', '57P03', '53300'];
  if (DB_DOWN.includes(err?.code) || /Timeout acquiring a connection|Connection terminated|connection timeout/i.test(err?.message || '')) {
    console.error('Base de datos no disponible:', err.message);
    return send(503, { error: 'La base de datos no está disponible en este momento, inténtalo en unos minutos' });
  }
  // Postgres: uuid con formato inválido
  if (err?.code === '22P02') {
    return send(404, { error: 'Recurso no encontrado' });
  }
  console.error(err);
  send(500, { error: 'Error interno del servidor' });
}
