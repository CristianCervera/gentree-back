# gentree-back

API REST + WebSockets de **GenTree**, el generador de árboles genealógicos.
El frontend (Vue 3) vive en el repositorio [`gentree`](https://github.com/CristianCervera/gentree).

## Stack

- **Node.js ≥ 20** + **Express 5**
- **PostgreSQL** con **Knex** (migraciones en `src/db/migrations`)
- **JWT** para la sesión, **bcrypt** para contraseñas
- **Google Identity Services** (verificación del ID token con `google-auth-library`)
- **Socket.IO** para mensajes en tiempo real y avisos de cambios en árboles compartidos
- **Multer** para las fotos de las personas (se guardan en `uploads/`)
- **Zod** para validar las entradas, **Vitest + Supertest** para los tests

## Puesta en marcha

```bash
# 1. Base de datos
createuser -P gentree          # contraseña: gentree
createdb -O gentree gentree
createdb -O gentree gentree_test   # solo para los tests

# 2. Configuración
cp .env.example .env           # revisa JWT_SECRET, CLIENT_URL y GOOGLE_CLIENT_ID

# 3. Dependencias y migraciones
npm install
npm run migrate

# 4. Arrancar
npm run dev                    # http://localhost:3000
```

Tests: `npm test` (usa la base de datos `gentree_test` o `TEST_DATABASE_URL`).

### Login con Google

1. En Google Cloud Console crea un *OAuth client ID* de tipo **Web application**.
2. Añade `http://localhost:5173` (y tu dominio de producción) en *Authorized JavaScript origins*.
3. Pon el client ID en `GOOGLE_CLIENT_ID`. El frontend lo obtiene de `GET /api/config`,
   así que no hace falta configurarlo en dos sitios. Si está vacío, el botón de Google no se muestra.

## Despliegue gratuito (Render + Neon + Cloudinary)

1. **Neon** (PostgreSQL): crea un proyecto y copia la *connection string* (`postgresql://...?sslmode=require`).
2. **Cloudinary** (fotos): en el *Dashboard* copia la **API environment variable**
   (`cloudinary://<api_key>:<api_secret>@<cloud_name>`).
3. **Render**: *New → Blueprint* y elige este repositorio. Usa `render.yaml`, que crea el servicio
   `gentree-api` (plan gratuito, migraciones automáticas al arrancar, `JWT_SECRET` generado).
   Rellena `DATABASE_URL`, `CLOUDINARY_URL`, `CLIENT_URL` (URL del frontend) y, si lo usas, `GOOGLE_CLIENT_ID`.

En producción las fotos **deben** ir a Cloudinary: el disco de Render se borra en cada reinicio.
Sin `CLOUDINARY_URL` se guardan en `uploads/` (pensado solo para desarrollo).

El plan gratuito de Render se duerme tras 15 minutos sin tráfico y tarda ~1 minuto en despertar;
el frontend muestra un aviso mientras tanto. `GET /api/health` sirve como comprobación de estado.

## Modelo de datos

| Tabla           | Descripción |
|-----------------|-------------|
| `users`         | Usuario (contraseña y/o cuenta de Google) y sus preferencias `locale` (`es`/`en`) y `theme` (`light`/`dark`/`system`) |
| `trees`         | Árbol genealógico; pertenece a un usuario y tiene una persona raíz |
| `persons`       | Nodo del árbol: nombre y sexo (`female`/`male`) obligatorios; primer y segundo apellido, fecha de nacimiento y de fallecimiento (exactas o solo el año, opcionales), `deceased`, descripción y foto opcional |
| `relationships` | `parent` (A es progenitor de B) o `partner` (A y B son pareja) |
| `tree_shares`   | Árboles compartidos con otros usuarios, con rol `viewer` o `editor` |
| `tree_sources`  | Árboles combinados: qué árboles incluye cada árbol |
| `tree_positions`| Posición manual, dentro de un árbol combinado, de las personas que vienen de otro árbol |
| `tree_activity` | Historial de cambios de cada árbol: quién (`user_id`), qué (`action` y `data`, con los nombres de ese momento) y cuándo |
| `messages`      | Mensajes directos entre usuarios |

Reglas que valida la API: máximo dos progenitores por persona, sin ciclos
(nadie puede ser antepasado de sí mismo), sin parejas duplicadas ni entre progenitor e hijo.
Los árboles son privados: quien no es propietario ni invitado recibe un 404.

### Árboles combinados

Un árbol puede incluir otros árboles (por ejemplo, «Familia de Ana» y «Familia de Pedro»). Sus personas y relaciones
no se copian: se leen en directo al abrir el árbol, así que siempre están al día, y al cambiar un árbol incluido se
avisa (`tree:changed`) también a quienes tienen abierto el árbol que lo combina.

- En el árbol combinado se pueden crear relaciones entre personas de distintos árboles (unir a Pedro y Ana como
  pareja) y añadir personas nuevas (sus hijos). Todo eso se guarda solo en el árbol combinado: los originales no cambian.
- Las personas y relaciones de un árbol incluido se editan o borran en su propio árbol (desde el combinado, 400).
- Las reglas (dos progenitores, sin ciclos, sin duplicados) se comprueban sobre el árbol y todos los que incluye.
- No se anidan: de un árbol incluido solo se toman sus propias personas, no las de los árboles que a su vez combine.
- Privacidad: cada usuario solo ve los árboles incluidos a los que tiene acceso; del resto solo sabe que existen
  (`sources[].accessible: false`). Para incluir un árbol hay que tener acceso a él.
- Moverlas en el lienzo guarda su posición en el árbol combinado (`tree_positions`) sin mover el árbol original.

## Idiomas

Los mensajes de error se escriben en español en el código y se traducen al responder
(`src/i18n.js`): se usa el idioma guardado del usuario o, sin sesión, la cabecera `Accept-Language`.

## API

Todas las rutas (salvo registro/login/google/config/health) requieren `Authorization: Bearer <token>`.

### Autenticación
| Método | Ruta | Cuerpo / notas |
|---|---|---|
| POST | `/api/auth/register` | `{ username, password, displayName?, email?, locale?, theme? }` → `{ token, user }` |
| POST | `/api/auth/login` | `{ username (o email), password }` → `{ token, user }` |
| POST | `/api/auth/google` | `{ credential, locale?, theme? }` (ID token de Google) → `{ token, user }` |
| GET / PATCH | `/api/auth/me` | Perfil del usuario (incluye `role` y `preferences: { locale, theme, appearance }`); PATCH `{ displayName?, locale?, theme?, appearance? }`. `appearance`: `{ accent, tone, canvas, textSize, glass }` (`accent` predefinido o `#rrggbb`; `glass`: transparencia del cristal, entero de 0 —transparente— a 100 —tintado—); `null` la restablece |
| POST | `/api/auth/password` | `{ currentPassword?, newPassword }` (la actual solo se pide si la cuenta ya tiene contraseña) |

### Usuarios
| GET | `/api/users?q=texto` | Busca usuarios (mín. 2 caracteres) |
|---|---|---|

### Árboles
| Método | Ruta | Notas |
|---|---|---|
| GET | `/api/trees` | `{ owned, shared }` (cada árbol con `personCount` y `sourceCount`) |
| POST | `/api/trees` | `{ name, description?, startFrom: 'self'\|'other', rootPerson?: { name, description }, sources?: [treeId] }`. Con `sources` (árbol combinado) la primera persona es opcional |
| GET | `/api/trees/:id` | `{ tree, sources, persons, relationships }` (incluye `tree.role`). Cada persona y relación lleva `treeId`, el árbol donde está guardada |
| PATCH | `/api/trees/:id` | `{ name?, description?, rootPersonId? }` (editor; la raíz puede ser de un árbol combinado) |
| POST | `/api/trees/:id/sources` | `{ sourceTreeId }`: incluye otro árbol (editor; necesitas acceso a ese árbol; máx. 10) |
| DELETE | `/api/trees/:id/sources/:sourceId` | Deja de incluirlo (editor) |
| DELETE | `/api/trees/:id` | Solo propietario |
| GET | `/api/trees/:id/shares` | Usuarios con acceso |
| POST | `/api/trees/:id/shares` | `{ userId, role: 'viewer'\|'editor' }` (propietario) |
| DELETE | `/api/trees/:id/shares/:userId` | Propietario, o el propio invitado para abandonar el árbol |

### Historial de cambios
| GET | `/api/trees/:id/activity?limit=30&before=ISO` | Cambios del árbol, del más reciente al más antiguo: `{ items: [{ id, action, data, createdAt, user }], nextBefore }`. Lo ve cualquiera con acceso al árbol |
|---|---|---|

Se apuntan: crear el árbol, renombrarlo, cambiar su descripción o la persona raíz; añadir, editar (con los campos
cambiados) y eliminar personas; crear, cambiar y quitar relaciones; compartir, quitar el acceso o abandonar el árbol;
crear, desactivar y usar enlaces de invitación; incluir o quitar árboles combinados y ordenar el árbol
automáticamente. Mover a alguien en el lienzo no se apunta. `data` guarda los nombres tal como eran en ese momento.

### Fechas de nacimiento y fallecimiento: exactas o solo el año
`birthDate` y `deathDate` aceptan `AAAA-MM-DD` o solo `AAAA`. Con solo el año, el nacimiento se guarda el 1 de enero
y el fallecimiento el 31 de diciembre (columnas `birth_precision` / `death_precision` = `'year'`), y la API los devuelve
como `AAAA`. El fallecimiento no puede ser de un año anterior al nacimiento.

### Cambio de apellidos por herencia
`PATCH /persons/:id` acepta `propagateSurnames: true`: el cambio de apellido se aplica también a quien lo lleva por
herencia (hermanos en la misma posición, el progenitor que lo transmitió, hijos que lo heredaron) y en cadena (abuelos,
tíos, primos…). Solo se sigue un vínculo si la otra persona lleva ese mismo apellido (sin distinguir tildes ni
mayúsculas). `POST /persons/:id/surname-impact { firstSurname?, secondSurname? }` devuelve a quién afectaría, sin cambiar
nada. La respuesta del PATCH incluye `surnamesUpdated`.

### Hermanos sin padres en el árbol
Las relaciones también pueden ser de tipo `sibling` (hermanos cuyos padres no están en el árbol). Al añadir un hermano
(`relation: 'sibling'`) a alguien sin progenitores se crea esta relación; con progenitores, el nuevo hermano los comparte
como siempre. `POST /relationships` acepta `type: 'sibling'`. Cuando se añade un progenitor a uno de estos hermanos,
se asigna también a los demás (si caben) y la relación `sibling` se elimina, porque ya se deduce del progenitor común.

### Pareja de un progenitor: hijos en común
Al crear una pareja (`POST /persons` con `relation: 'partner'`) o al unir a dos personas como pareja
(`POST /relationships` con `type: 'partner'`) se puede enviar `sharedChildIds: [id]`: los hijos de uno de los dos
que no tenían otro progenitor pasan a ser también hijos del otro (los que ya tienen dos progenitores o no son de
ninguno se ignoran). Sin `sharedChildIds` no se enlaza a ningún hijo (madrastra o padrastro).

### Parejas: estado, boda y divorcio
Las relaciones `partner` incluyen `status` (`current` | `ex`), `marriageDate` y `divorceDate`.

| Método | Ruta | Notas |
|---|---|---|
| PATCH | `/api/trees/:id/relationships/:relId` | `{ unionStatus?, marriageDate?, divorceDate? }` (solo parejas). Con fecha de divorcio pasa a expareja; volver a `current` borra el divorcio |

Al crear una persona como pareja (`relation: 'partner'`) o una relación de pareja se pueden enviar los mismos campos.

### Posiciones en el lienzo (rol editor o propietario)
| PATCH | `/api/trees/:id/layout` | `{ positions: [{ id, x, y }], reset? }` — fija la posición de personas arrastradas; `x`/`y` a `null` la devuelve a la disposición automática; `reset: true` las devuelve todas |
|---|---|---|

Cada persona incluye `position: { x, y } | null`.

### Personas y relaciones (rol editor o propietario)
| Método | Ruta | Notas |
|---|---|---|
| POST | `/api/trees/:id/persons` | `multipart/form-data` o JSON: `name`, `firstSurname?`, `secondSurname?`, `sex?`, `birthDate?` (`AAAA-MM-DD`), `deceased?`, `deathDate?`, `description?`, `photo?`, `relation?` (`parent`\|`child`\|`partner`\|`sibling`), `relativeId?`, `otherParentId?` |
| PATCH | `/api/trees/:id/persons/:personId` | `name?`, `firstSurname?`, `secondSurname?`, `sex?`, `birthDate?`, `deceased?`, `deathDate?`, `description?`, `photo?`, `removePhoto?` (cadena vacía en fechas o sexo = borrar; `deceased: false` borra también la fecha de fallecimiento) |
| DELETE | `/api/trees/:id/persons/:personId` | Borra también sus relaciones |
| POST | `/api/trees/:id/relationships` | `{ type: 'parent'\|'partner', personAId, personBId }` |
| DELETE | `/api/trees/:id/relationships/:relId` | |

Si se crea un familiar sin enviar `firstSurname` ni `secondSurname`, los apellidos se **heredan**
(hijo/a: primer apellido de `relativeId` y de `otherParentId`; hermano/a: los mismos; progenitor: el
apellido de `relativeId` que aún no aporta ningún progenitor). La migración `person_surnames` separó
los nombres que ya existían con una heurística ("Ana García López" → Ana / García / López).

`relation` describe lo que la persona nueva **es** de `relativeId`: con `child` se puede indicar
`otherParentId` (normalmente la pareja), y con `sibling` la nueva persona hereda los progenitores.

### Invitaciones por enlace
| Método | Ruta | Notas |
|---|---|---|
| GET / POST | `/api/trees/:id/invites` | Solo propietario. POST `{ role: 'viewer' \| 'editor', expiresIn: '1d' \| '7d' \| '30d' \| 'never' }` → `{ invite: { id, token, role, expiresAt, uses } }` |
| DELETE | `/api/trees/:id/invites/:inviteId` | Desactiva el enlace (quien ya se unió conserva el acceso) |
| GET | `/api/invites/:token` | Público: vista previa (árbol, propietario, permiso). 404 si no existe o está desactivado, 410 si caducó |
| POST | `/api/invites/:token/accept` | Con sesión: da acceso con el permiso del enlace (nunca rebaja un permiso). Avisa al propietario (`tree:joined`) |

El enlace que comparte la web es `https://<web>/invite/<token>`.

### Mensajes
| Método | Ruta | Notas |
|---|---|---|
| GET | `/api/messages/conversations` | Último mensaje y no leídos por conversación |
| GET | `/api/messages/unread-count` | Total de no leídos |
| GET | `/api/messages/:userId?before=&limit=` | Historial paginado |
| POST | `/api/messages/:userId` | `{ body }` |
| POST | `/api/messages/:userId/read` | Marca como leídos |

### Administración (rol `admin` o `superadmin`)
Roles: `user` (por defecto), `admin` y `superadmin`. Los administradores ven cualquier árbol **en solo lectura**,
pero **nunca el contenido de los mensajes**. Toda acción queda en el registro `admin_actions`.

| Método | Ruta | Notas |
|---|---|---|
| GET | `/api/admin/stats` | Totales, registros y personas nuevas por día (30 días) y árboles más grandes |
| GET | `/api/admin/users?q&role&status&page&limit` | Lista con nº de árboles, personas, mensajes y último acceso |
| GET / PATCH | `/api/admin/users/:id` | Detalle; PATCH `{ role?, disabled?, displayName? }` (cambiar rol: solo superadmin) |
| POST | `/api/admin/users/:id/reset-password` | Genera una contraseña temporal → `{ password }` |
| DELETE | `/api/admin/users/:id` | Solo superadmin. Borra la cuenta y todo su contenido |
| GET | `/api/admin/trees?q&page&limit` | Todos los árboles con propietario, personas y compartidos |
| DELETE | `/api/admin/trees/:id` | Borra un árbol |
| GET | `/api/admin/audit?page&limit` | Registro de acciones de administración |

Nadie puede gestionarse a sí mismo desde el panel, y solo un superadmin gestiona a otros administradores.
Una cuenta desactivada no puede iniciar sesión y se le cierra la sesión al momento (`account:disabled`).

**Crear un superadmin:** regístrate normalmente y añade tu usuario a `SUPERADMIN_USERNAMES`
(lista separada por comas) en las variables de entorno; al arrancar, el servidor promociona esas cuentas.
Después puedes nombrar más administradores desde el propio panel.

### Eventos Socket.IO
Conexión con `auth: { token }`. El servidor emite:
`message:new`, `message:read`, `typing`, `tree:changed`, `tree:shared`, `tree:removed`, `account:disabled`.
El cliente puede emitir `typing` con `{ to: userId }`.
