import { Router } from 'express';
import { logActivity } from '../services/activity.js';
import rateLimit from 'express-rate-limit';
import { db } from '../db/knex.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError, notFound } from '../utils/httpError.js';
import { publicUser } from '../utils/serializers.js';
import { emitToUser } from '../realtime.js';

/**
 * Invitaciones por enlace (públicas por token).
 * GET  /api/invites/:token         → vista previa (sin sesión): árbol, quién invita y con qué permiso
 * POST /api/invites/:token/accept  → con sesión: da acceso al árbol
 */
const router = Router();
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.env === 'test' ? 1000 : 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => next(new HttpError(429, 'Demasiados intentos, inténtalo más tarde')),
});

async function findInvite(token) {
  const invite = await db('tree_invites as i')
    .join('trees as t', 't.id', 'i.tree_id')
    .join('users as u', 'u.id', 't.owner_id')
    .where('i.token', token)
    .select('i.*', 't.name as tree_name', 't.owner_id', 'u.id as owner_uid', 'u.username', 'u.display_name', 'u.avatar_url')
    .first();
  if (!invite || invite.revoked_at) throw notFound('Esta invitación no existe o ya no es válida');
  if (invite.expires_at && new Date(invite.expires_at) < new Date()) throw new HttpError(410, 'Esta invitación ha caducado');
  return invite;
}

router.get('/:token', limiter, async (req, res) => {
  const invite = await findInvite(req.params.token);
  const [{ n }] = await db('persons').where({ tree_id: invite.tree_id }).count('* as n');
  res.json({
    invite: {
      treeId: invite.tree_id,
      treeName: invite.tree_name,
      role: invite.role,
      persons: Number(n),
      expiresAt: invite.expires_at,
      owner: { id: invite.owner_uid, username: invite.username, displayName: invite.display_name, avatarUrl: invite.avatar_url },
    },
  });
});

router.post('/:token/accept', limiter, requireAuth, async (req, res) => {
  const invite = await findInvite(req.params.token);
  const treeId = invite.tree_id;
  if (invite.owner_id === req.user.id) return res.json({ treeId, role: 'owner' });

  const existing = await db('tree_shares').where({ tree_id: treeId, user_id: req.user.id }).first();
  // Nunca se rebaja un permiso: si ya podía editar, sigue pudiendo
  const role = existing?.role === 'editor' ? 'editor' : invite.role;
  await db('tree_shares').insert({ tree_id: treeId, user_id: req.user.id, role }).onConflict(['tree_id', 'user_id']).merge({ role });
  if (!existing) {
    await db('tree_invites').where({ id: invite.id }).increment('uses', 1);
    await logActivity(treeId, req.user.id, 'invite.accepted', { role });
    emitToUser(invite.owner_id, 'tree:joined', { treeId, treeName: invite.tree_name, user: publicUser(req.user), role });
  }
  res.json({ treeId, role });
});

export default router;
