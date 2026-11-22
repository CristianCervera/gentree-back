/**
 * Relación de hermanos explícita, para hermanos cuyos padres no están en el árbol.
 * (Cuando sí lo están, los hermanos se deducen de los progenitores comunes.)
 */
export async function up(knex) {
  await knex.raw('ALTER TABLE relationships DROP CONSTRAINT IF EXISTS relationships_type_check');
  await knex.raw(`ALTER TABLE relationships ADD CONSTRAINT relationships_type_check CHECK (type IN ('parent', 'partner', 'sibling'))`);
}

export async function down(knex) {
  await knex('relationships').where({ type: 'sibling' }).del();
  await knex.raw('ALTER TABLE relationships DROP CONSTRAINT IF EXISTS relationships_type_check');
  await knex.raw(`ALTER TABLE relationships ADD CONSTRAINT relationships_type_check CHECK (type IN ('parent', 'partner'))`);
}
