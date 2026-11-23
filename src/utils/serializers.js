export const publicUser = (u) =>
  u && {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    avatarUrl: u.avatar_url,
  };

export const privateUser = (u) =>
  u && {
    ...publicUser(u),
    email: u.email,
    hasPassword: Boolean(u.password_hash),
    hasGoogle: Boolean(u.google_id),
    role: u.role || 'user',
    preferences: { locale: u.locale, theme: u.theme, appearance: u.appearance || null },
    createdAt: u.created_at,
  };

export const serializeTree = (t) => ({
  id: t.id,
  ownerId: t.owner_id,
  name: t.name,
  description: t.description,
  rootPersonId: t.root_person_id,
  createdAt: t.created_at,
  updatedAt: t.updated_at,
});

export const serializePerson = (p) => ({
  id: p.id,
  treeId: p.tree_id,
  name: p.name,
  firstSurname: p.first_surname ?? '',
  secondSurname: p.second_surname ?? '',
  sex: p.sex ?? null,
  // Solo el año: «1990»; fecha exacta: «1990-05-17»
  birthDate: p.birth_date ? (p.birth_precision === 'year' ? p.birth_date.slice(0, 4) : p.birth_date) : null,
  deceased: Boolean(p.deceased || p.death_date),
  deathDate: p.death_date ? (p.death_precision === 'year' ? p.death_date.slice(0, 4) : p.death_date) : null,
  extramarital: Boolean(p.extramarital),
  description: p.description,
  photoUrl: p.photo_url,
  position: p.pos_x !== null && p.pos_x !== undefined ? { x: p.pos_x, y: p.pos_y } : null,
  createdAt: p.created_at,
  updatedAt: p.updated_at,
});

export const serializeRelationship = (r) => ({
  id: r.id,
  treeId: r.tree_id,
  type: r.type,
  personAId: r.person_a_id,
  personBId: r.person_b_id,
  ...(r.type === 'partner' && {
    status: r.status || 'current',
    marriageDate: r.marriage_date ?? null,
    divorceDate: r.divorce_date ?? null,
  }),
});

export const serializeMessage = (m) => ({
  id: m.id,
  senderId: m.sender_id,
  recipientId: m.recipient_id,
  body: m.body,
  readAt: m.read_at,
  createdAt: m.created_at,
});
