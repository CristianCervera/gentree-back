import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { db } from '../db/knex.js';
import { config } from '../config.js';
import { validate } from '../utils/validate.js';
import { signToken } from '../utils/token.js';
import { privateUser } from '../utils/serializers.js';
import { badRequest, conflict, forbidden, HttpError, unauthorized } from '../utils/httpError.js';
import { LOCALES } from '../i18n.js';
import { requireAuth } from '../middleware/auth.js';
import { verifyGoogleCredential } from '../services/google.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.env === 'test' ? 1000 : 50,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => next(new HttpError(429, 'Demasiados intentos, inténtalo más tarde')),
});

const usernameSchema = z
  .string()
  .trim()
  .min(3, 'El usuario debe tener al menos 3 caracteres')
  .max(40, 'El usuario no puede superar 40 caracteres')
  .regex(/^[a-zA-Z0-9_.-]+$/, 'El usuario solo puede contener letras, números, puntos, guiones y guiones bajos');

const localeSchema = z.enum(LOCALES);
const themeSchema = z.enum(['light', 'dark', 'system']);
/** Apariencia personalizada. El acento es un color predefinido o uno propio (#rrggbb). */
const appearanceSchema = z
  .object({
    accent: z.union([
      z.enum(['green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'red', 'orange', 'graphite']),
      z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color no válido').transform((c) => c.toLowerCase()),
    ]),
    tone: z.enum(['neutral', 'paper', 'sage', 'sky', 'lavender', 'rose']),
    canvas: z.enum(['dots', 'grid', 'plain']),
    textSize: z.enum(['small', 'normal', 'large']),
    // Transparencia del cristal: 0 = muy transparente, 100 = tintado (opaco)
    glass: z.number().int().min(0).max(100),
  })
  .partial()
  .strict();

const registerSchema = z.object({
  locale: localeSchema.optional(),
  theme: themeSchema.optional(),
  username: usernameSchema,
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(128),
  displayName: z.string().trim().max(100).optional(),
  email: z.union([z.email('Email no válido'), z.literal('')]).optional(),
});

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Introduce tu usuario o email'),
  password: z.string().min(1, 'Introduce tu contraseña'),
});

const session = (user) => ({ token: signToken(user), user: privateUser(user) });

/** Comprueba que la cuenta no esté desactivada y anota el último acceso. */
async function startSession(user) {
  if (user.disabled) throw forbidden('Tu cuenta está desactivada. Contacta con la administración.');
  const [updated] = await db('users').where({ id: user.id }).update({ last_login_at: db.fn.now() }).returning('*');
  return session(updated);
}

export const passwordSchema = z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(128);

router.post('/register', authLimiter, async (req, res) => {
  const data = validate(registerSchema, req.body);
  const email = data.email ? data.email.toLowerCase() : null;

  const taken = await db('users').whereRaw('lower(username) = lower(?)', [data.username]).first();
  if (taken) throw conflict('Ese nombre de usuario ya está en uso');
  if (email && (await db('users').whereRaw('lower(email) = ?', [email]).first())) {
    throw conflict('Ese email ya está registrado');
  }

  const [user] = await db('users')
    .insert({
      username: data.username,
      email,
      password_hash: await bcrypt.hash(data.password, 10),
      display_name: data.displayName || data.username,
      ...(data.locale && { locale: data.locale }),
      ...(data.theme && { theme: data.theme }),
    })
    .returning('*');
  res.status(201).json(await startSession(user));
});

router.post('/login', authLimiter, async (req, res) => {
  const { username, password } = validate(loginSchema, req.body);
  const user = await db('users')
    .whereRaw('lower(username) = lower(?)', [username])
    .orWhereRaw('lower(email) = lower(?)', [username])
    .first();
  const ok = user?.password_hash && (await bcrypt.compare(password, user.password_hash));
  if (!ok) throw unauthorized('Usuario o contraseña incorrectos');
  res.json(await startSession(user));
});

async function uniqueUsername(base) {
  const clean = (base || 'usuario').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 30) || 'usuario';
  let candidate = clean.length >= 3 ? clean : `${clean}user`;
  for (let i = 1; ; i++) {
    const exists = await db('users').whereRaw('lower(username) = lower(?)', [candidate]).first();
    if (!exists) return candidate;
    candidate = `${clean}${i + 1}`;
  }
}

router.post('/google', authLimiter, async (req, res) => {
  const { credential, locale, theme } = validate(
    z.object({ credential: z.string().min(1), locale: localeSchema.optional(), theme: themeSchema.optional() }),
    req.body,
  );
  const payload = await verifyGoogleCredential(credential);
  const email = payload.email_verified ? payload.email?.toLowerCase() : null;

  let user = await db('users').where({ google_id: payload.sub }).first();
  if (!user && email) {
    // Vincula la cuenta de Google a un usuario existente con el mismo email verificado
    user = await db('users').whereRaw('lower(email) = ?', [email]).first();
    if (user) {
      [user] = await db('users')
        .where({ id: user.id })
        .update({ google_id: payload.sub, avatar_url: user.avatar_url || payload.picture || null })
        .returning('*');
    }
  }
  if (!user) {
    [user] = await db('users')
      .insert({
        username: await uniqueUsername(email?.split('@')[0] || payload.given_name),
        email,
        google_id: payload.sub,
        display_name: (payload.name || email || 'Usuario').slice(0, 100),
        avatar_url: payload.picture || null,
        ...(locale && { locale }),
        ...(theme && { theme }),
      })
      .returning('*');
  }
  res.json(await startSession(user));
});

router.get('/me', requireAuth, async (req, res) => {
  // Al recuperar la sesión también cuenta como acceso (como mucho, una vez por hora)
  const last = req.user.last_login_at ? new Date(req.user.last_login_at).getTime() : 0;
  if (Date.now() - last > 3600_000) await db('users').where({ id: req.user.id }).update({ last_login_at: db.fn.now() });
  res.json({ user: privateUser(req.user) });
});

/** Cambia la contraseña. Pide la actual si la cuenta ya tiene una (las de solo Google no). */
router.post('/password', requireAuth, authLimiter, async (req, res) => {
  const { currentPassword, newPassword } = validate(
    z.object({ currentPassword: z.string().optional(), newPassword: passwordSchema }),
    req.body,
  );
  if (req.user.password_hash) {
    const ok = currentPassword && (await bcrypt.compare(currentPassword, req.user.password_hash));
    if (!ok) throw badRequest('La contraseña actual no es correcta');
  }
  const [user] = await db('users')
    .where({ id: req.user.id })
    .update({ password_hash: await bcrypt.hash(newPassword, 10), updated_at: db.fn.now() })
    .returning('*');
  res.json({ user: privateUser(user) });
});

/** Actualiza el perfil y las preferencias (idioma y tema) del usuario. */
router.patch('/me', requireAuth, async (req, res) => {
  const data = validate(
    z.object({
      displayName: z.string().trim().min(1).max(100).optional(),
      locale: localeSchema.optional(),
      theme: themeSchema.optional(),
      appearance: appearanceSchema.nullable().optional(),
    }),
    req.body,
  );
  const patch = { updated_at: db.fn.now() };
  // null vuelve a la apariencia predeterminada
  if (data.appearance !== undefined) patch.appearance = data.appearance ? JSON.stringify(data.appearance) : null;
  if (data.displayName !== undefined) patch.display_name = data.displayName;
  if (data.locale !== undefined) patch.locale = data.locale;
  if (data.theme !== undefined) patch.theme = data.theme;
  const [user] = await db('users').where({ id: req.user.id }).update(patch).returning('*');
  res.json({ user: privateUser(user) });
});

export default router;
