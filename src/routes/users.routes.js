import { Router } from 'express';
import { db } from '../db/knex.js';
import { requireAuth } from '../middleware/auth.js';
import { publicUser } from '../utils/serializers.js';
import { notFound } from '../utils/httpError.js';

const router = Router();
router.use(requireAuth);

/** Busca otros usuarios por nombre de usuario o nombre visible. */
router.get('/', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ users: [] });
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  const users = await db('users')
    .whereNot({ id: req.user.id })
    .andWhere((b) => b.whereILike('username', like).orWhereILike('display_name', like))
    .orderBy('username')
    .limit(20);
  res.json({ users: users.map(publicUser) });
});

router.get('/:id', async (req, res) => {
  const user = await db('users').where({ id: req.params.id }).first();
  if (!user) throw notFound('Usuario no encontrado');
  res.json({ user: publicUser(user) });
});

export default router;
