/** Preferencias del usuario: idioma y tema de la interfaz */
export async function up(knex) {
  await knex.schema.alterTable('users', (t) => {
    t.string('locale', 5).notNullable().defaultTo('es');
    t.string('theme', 10).notNullable().defaultTo('system');
  });
  await knex.raw(`ALTER TABLE users
    ADD CONSTRAINT users_locale_check CHECK (locale IN ('es', 'en')),
    ADD CONSTRAINT users_theme_check CHECK (theme IN ('light', 'dark', 'system'))`);
}

export async function down(knex) {
  await knex.schema.alterTable('users', (t) => {
    t.dropColumn('locale');
    t.dropColumn('theme');
  });
}
