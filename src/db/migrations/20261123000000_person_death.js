/** Fallecimiento: marca (aunque no se sepa la fecha) y fecha opcional. */
export async function up(knex) {
  await knex.schema.alterTable('persons', (t) => {
    t.boolean('deceased').notNullable().defaultTo(false);
    t.date('death_date');
  });
  await knex.raw(`ALTER TABLE persons ADD CONSTRAINT persons_death_after_birth_check
    CHECK (death_date IS NULL OR birth_date IS NULL OR death_date >= birth_date)`);
}

export async function down(knex) {
  await knex.schema.alterTable('persons', (t) => {
    t.dropColumn('deceased');
    t.dropColumn('death_date');
  });
}
