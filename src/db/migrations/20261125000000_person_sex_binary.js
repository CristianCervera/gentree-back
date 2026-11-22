/** El sexo de una persona solo puede ser hombre o mujer (o quedar sin indicar). */
export async function up(knex) {
  await knex('persons').where({ sex: 'other' }).update({ sex: null });
  await knex.raw('ALTER TABLE persons DROP CONSTRAINT IF EXISTS persons_sex_check');
  await knex.raw(`ALTER TABLE persons ADD CONSTRAINT persons_sex_check CHECK (sex IS NULL OR sex IN ('female', 'male'))`);
}

export async function down(knex) {
  await knex.raw('ALTER TABLE persons DROP CONSTRAINT IF EXISTS persons_sex_check');
  await knex.raw(`ALTER TABLE persons ADD CONSTRAINT persons_sex_check CHECK (sex IS NULL OR sex IN ('female', 'male', 'other'))`);
}
