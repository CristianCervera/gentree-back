import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { db } from '../db/knex.js';
import { config } from '../config.js';
import { validate } from '../utils/validate.js';
import { signToken } from '../utils/token.js';
import { privateUser } from '../utils/serializers.js';
import { conflict, unauthorized } from '../utils/httpError.js';
import { requireAuth } from '../middleware/auth.js';
import { verifyGoogleCredential } from '../services/google.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.env === 'test' ? 1000 : 50,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Demasiados intentos, inténtalo más tarde' },
});

const usernameSchema = z
  .string()
  .trim()
  .min(3, 'El usuario debe tener al menos 3 caracteres')
  .max(40, 'El usuario no puede superar 40 caracteres')
  .regex(/^[a-zA-Z0-9_.-]+$/, 'El usuario solo puede contener letras, números, puntos, guiones y guiones bajos');

const registerSchema = z.object({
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
    })
    .returning('*');
  res.status(201).json(session(user));
});

router.post('/login', authLimiter, async (req, res) => {
  const { username, password } = validate(loginSchema, req.body);
  const user = await db('users')
    .whereRaw('lower(username) = lower(?)', [username])
    .orWhereRaw('lower(email) = lower(?)', [username])
    .first();
  const ok = user?.password_hash && (await bcrypt.compare(password, user.password_hash));
  if (!ok) throw unauthorized('Usuario o contraseña incorrectos');
  res.json(session(user));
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
  const { credential } = validate(z.object({ credential: z.string().min(1) }), req.body);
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
      })
      .returning('*');
  }
  res.json(session(user));
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: privateUser(req.user) });
});

router.patch('/me', requireAuth, async (req, res) => {
  const data = validate(z.object({ displayName: z.string().trim().min(1).max(100) }), req.body);
  const [user] = await db('users')
    .where({ id: req.user.id })
    .update({ display_name: data.displayName, updated_at: db.fn.now() })
    .returning('*');
  res.json({ user: privateUser(user) });
});

export default router;
