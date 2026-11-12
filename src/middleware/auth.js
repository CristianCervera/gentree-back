import { db } from '../db/knex.js';
import { verifyToken } from '../utils/token.js';
import { unauthorized } from '../utils/httpError.js';

/** Exige un JWT válido en la cabecera Authorization y carga `req.user`. */
export async function requireAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized();

  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    throw unauthorized('Sesión caducada o no válida');
  }
  const user = await db('users').where({ id: payload.sub }).first();
  if (!user) throw unauthorized('El usuario ya no existe');
  req.user = user;
  next();
}
