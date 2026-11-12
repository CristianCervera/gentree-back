/** Esquema inicial de GenTree */
export async function up(knex) {
  await knex.raw('CREATE EXTENSION IF NOT EXISTS pgcrypto');

  await knex.schema.createTable('users', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.string('username', 40).notNullable();
    t.string('email', 255);
    t.string('password_hash');
    t.string('google_id').unique();
    t.string('display_name', 100).notNullable();
    t.string('avatar_url');
    t.timestamps(true, true);
  });
  await knex.raw('CREATE UNIQUE INDEX users_username_lower_idx ON users (lower(username))');
  await knex.raw('CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email)) WHERE email IS NOT NULL');

  await knex.schema.createTable('trees', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('owner_id').notNullable().references('users.id').onDelete('CASCADE').index();
    t.string('name', 120).notNullable();
    t.text('description').notNullable().defaultTo('');
    t.uuid('root_person_id');
    t.timestamps(true, true);
  });

  await knex.schema.createTable('persons', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('tree_id').notNullable().references('trees.id').onDelete('CASCADE').index();
    t.string('name', 120).notNullable();
    t.text('description').notNullable().defaultTo('');
    t.string('photo_url');
    t.timestamps(true, true);
  });

  await knex.schema.alterTable('trees', (t) => {
    t.foreign('root_person_id').references('persons.id').onDelete('SET NULL');
  });

  // type = 'parent'  -> person_a es progenitor de person_b
  // type = 'partner' -> person_a y person_b son pareja (se guarda con a < b)
  await knex.schema.createTable('relationships', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('tree_id').notNullable().references('trees.id').onDelete('CASCADE').index();
    t.string('type', 10).notNullable();
    t.uuid('person_a_id').notNullable().references('persons.id').onDelete('CASCADE');
    t.uuid('person_b_id').notNullable().references('persons.id').onDelete('CASCADE');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.unique(['type', 'person_a_id', 'person_b_id']);
  });
  await knex.raw(`ALTER TABLE relationships
    ADD CONSTRAINT relationships_type_check CHECK (type IN ('parent', 'partner')),
    ADD CONSTRAINT relationships_distinct_check CHECK (person_a_id <> person_b_id)`);

  await knex.schema.createTable('tree_shares', (t) => {
    t.uuid('tree_id').notNullable().references('trees.id').onDelete('CASCADE');
    t.uuid('user_id').notNullable().references('users.id').onDelete('CASCADE').index();
    t.string('role', 10).notNullable().defaultTo('viewer');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.primary(['tree_id', 'user_id']);
  });
  await knex.raw(`ALTER TABLE tree_shares ADD CONSTRAINT tree_shares_role_check CHECK (role IN ('viewer', 'editor'))`);

  await knex.schema.createTable('messages', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('sender_id').notNullable().references('users.id').onDelete('CASCADE');
    t.uuid('recipient_id').notNullable().references('users.id').onDelete('CASCADE');
    t.text('body').notNullable();
    t.timestamp('read_at');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['sender_id', 'recipient_id', 'created_at']);
    t.index(['recipient_id', 'read_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('messages');
  await knex.schema.dropTableIfExists('tree_shares');
  await knex.schema.dropTableIfExists('relationships');
  await knex.schema.alterTable('trees', (t) => t.dropForeign('root_person_id'));
  await knex.schema.dropTableIfExists('persons');
  await knex.schema.dropTableIfExists('trees');
  await knex.schema.dropTableIfExists('users');
}
