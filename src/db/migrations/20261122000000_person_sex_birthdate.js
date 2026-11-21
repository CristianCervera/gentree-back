/** Sexo y fecha de nacimiento de cada persona (ambos opcionales). */
export async function up(knex) {
  await knex.schema.alterTable('persons', (t) => {
    t.string('sex', 10);
    t.date('birth_date');
  });
  await knex.raw(`ALTER TABLE persons ADD CONSTRAINT persons_sex_check CHECK (sex IS NULL OR sex IN ('female', 'male', 'other'))`);
}

export async function down(knex) {
  await knex.schema.alterTable('persons', (t) => {
    t.dropColumn('sex');
    t.dropColumn('birth_date');
  });
}
