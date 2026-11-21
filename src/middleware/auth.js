import { db } from '../db/knex.js';
import { verifyToken } from '../utils/token.js';
import { forbidden, unauthorized } from '../utils/httpError.js';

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
  // Una cuenta desactivada pierde la sesión (401: la web vuelve al inicio de sesión)
  if (user.disabled) throw unauthorized('Tu cuenta está desactivada');
  req.user = user;
  next();
}

export const isAdmin = (user) => user?.role === 'admin' || user?.role === 'superadmin';

/** Exige rol de administración ('admin' incluye también a 'superadmin'). */
export function requireRole(role = 'admin') {
  return (req, _res, next) => {
    const ok = role === 'superadmin' ? req.user?.role === 'superadmin' : isAdmin(req.user);
    if (!ok) throw forbidden(role === 'superadmin' ? 'Solo un superadministrador puede hacer esto' : 'Necesitas permisos de administración');
    next();
  };
}
