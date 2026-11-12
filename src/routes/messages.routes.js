import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/knex.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../utils/validate.js';
import { badRequest, notFound } from '../utils/httpError.js';
import { publicUser, serializeMessage } from '../utils/serializers.js';
import { emitToUser } from '../realtime.js';

const router = Router();
router.use(requireAuth);

/** Lista de conversaciones: último mensaje con cada usuario y número de no leídos. */
router.get('/conversations', async (req, res) => {
  const me = req.user.id;
  const { rows } = await db.raw(
    `WITH conv AS (
       SELECT DISTINCT ON (other_id) *
       FROM (
         SELECT m.*, CASE WHEN m.sender_id = :me THEN m.recipient_id ELSE m.sender_id END AS other_id
         FROM messages m
         WHERE m.sender_id = :me OR m.recipient_id = :me
       ) x
       ORDER BY other_id, created_at DESC
     )
     SELECT conv.*, u.username, u.display_name, u.avatar_url,
       (SELECT count(*)::int FROM messages um
         WHERE um.sender_id = conv.other_id AND um.recipient_id = :me AND um.read_at IS NULL) AS unread
     FROM conv JOIN users u ON u.id = conv.other_id
     ORDER BY conv.created_at DESC`,
    { me },
  );
  res.json({
    conversations: rows.map((r) => ({
      user: publicUser({ id: r.other_id, username: r.username, display_name: r.display_name, avatar_url: r.avatar_url }),
      lastMessage: serializeMessage(r),
      unread: r.unread,
    })),
  });
});

router.get('/unread-count', async (req, res) => {
  const [{ count }] = await db('messages').where({ recipient_id: req.user.id }).whereNull('read_at').count();
  res.json({ count: Number(count) });
});

async function getOtherUser(id) {
  const user = await db('users').where({ id }).first();
  if (!user) throw notFound('Usuario no encontrado');
  return user;
}

const betweenUs = (me, other) => (q) =>
  q
    .where((w) => w.where({ sender_id: me, recipient_id: other }))
    .orWhere((w) => w.where({ sender_id: other, recipient_id: me }));

/** Historial con un usuario (paginado hacia atrás con ?before=<ISO date>). */
router.get('/:userId', async (req, res) => {
  const other = await getOtherUser(req.params.userId);
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const q = db('messages').where(betweenUs(req.user.id, other.id));
  if (req.query.before) {
    const before = new Date(String(req.query.before));
    if (Number.isNaN(before.getTime())) throw badRequest('Parámetro before no válido');
    q.andWhere('created_at', '<', before);
  }
  const rows = await q.orderBy('created_at', 'desc').limit(limit + 1);
  const hasMore = rows.length > limit;
  res.json({
    user: publicUser(other),
    messages: rows.slice(0, limit).reverse().map(serializeMessage),
    hasMore,
  });
});

router.post('/:userId', async (req, res) => {
  const other = await getOtherUser(req.params.userId);
  if (other.id === req.user.id) throw badRequest('No puedes enviarte mensajes a ti mismo');
  const { body } = validate(
    z.object({ body: z.string().trim().min(1, 'El mensaje está vacío').max(4000, 'El mensaje es demasiado largo') }),
    req.body,
  );
  const [msg] = await db('messages').insert({ sender_id: req.user.id, recipient_id: other.id, body }).returning('*');
  const message = serializeMessage(msg);
  emitToUser(other.id, 'message:new', { message, sender: publicUser(req.user) });
  emitToUser(req.user.id, 'message:new', { message, sender: publicUser(req.user) }); // otras pestañas del emisor
  res.status(201).json({ message });
});

/** Marca como leídos los mensajes recibidos de un usuario. */
router.post('/:userId/read', async (req, res) => {
  const other = await getOtherUser(req.params.userId);
  const updated = await db('messages')
    .where({ sender_id: other.id, recipient_id: req.user.id })
    .whereNull('read_at')
    .update({ read_at: db.fn.now() });
  if (updated) emitToUser(other.id, 'message:read', { readerId: req.user.id });
  res.json({ updated });
});

export default router;
