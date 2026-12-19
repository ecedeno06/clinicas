-- =========================================================
-- Esquema de base de datos - Gestion de Clinica Medica
-- Motor: PostgreSQL
-- Multitenant: cada clinica (tabla "empresas") comparte el
-- mismo esquema, filtrado por empresa_id (row-level multi-tenancy).
-- Basado en el mismo patron usado en el proyecto "Servicio-Horas".
-- =========================================================

create extension if not exists "pgcrypto"; -- para gen_random_uuid()

-- ---------------------------------------------------------
-- Tabla: empresas (clinicas, tenants del sistema)
-- ---------------------------------------------------------
create table if not exists empresas (
    id              uuid primary key default gen_random_uuid(),
    nombre          text not null,
    identificacion  text unique,          -- RUC / NIT / Cedula juridica de la clinica
    email           text,
    telefono        text,
    direccion       text,
    -- Logo en base64 (data URI), ej: "data:image/png;base64,..."
    logo            text,
    activo          boolean not null default true,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: usuarios (personas con acceso al sistema: admin,
-- doctores, recepcionistas). Es GLOBAL: un mismo usuario puede
-- pertenecer a varias clinicas (ver usuarios_empresas_rol).
-- ---------------------------------------------------------
create table if not exists usuarios (
    id              uuid primary key default gen_random_uuid(),
    nombre          text not null,
    email           text not null unique,
    password_hash   text not null,
    telefono        text,
    -- Indica si "telefono" recibe WhatsApp, mismo patron que
    -- doctores.acepta_whatsapp / pacientes.acepta_whatsapp.
    acepta_whatsapp boolean not null default false,
    activo          boolean not null default true,
    -- Acceso global de super-administracion (gestiona todas las clinicas),
    -- independiente del rol que tenga en usuarios_empresas_rol.
    es_super_admin  boolean not null default false,
    -- Si es_super_admin: si quiere recibir los correos de notificacion de
    -- consentimiento (aceptacion/rechazo de compartir historial entre
    -- clinicas, ver notificacionConsentimiento.js). Default true para no
    -- romper el comportamiento previo a esta columna.
    acepta_correo_super_admin boolean not null default true,
    -- Foto de perfil en base64 (data URI)
    avatar          text,
    -- Pista de contrasena, mostrada en el login (GET /auth/pista). Se
    -- valida al guardarla que no se parezca demasiado a la contrasena
    -- (ver PASSWORD_HINT_MAX_SIMILARITY).
    pista           text,
    -- 2FA por app autenticadora (TOTP). El secreto se guarda cifrado
    -- (AES-256-CBC, ver CRYPTO_SECRET_KEY), nunca en texto plano.
    -- two_factor_enabled queda en false por defecto: el usuario debe
    -- enrolarse explicitamente desde la pantalla de seguridad.
    two_factor_enabled boolean not null default false,
    two_factor_secret  text,
    -- Frase-reto independiente de la contrasena, definida al activar el
    -- 2FA (hasheada con bcrypt, nunca reversible) -- se pide antes de
    -- enviar el correo de recuperacion de 2FA. Se limpia al desactivar.
    two_factor_challenge_hash text,
    -- Fuerza cambio de contrasena en el siguiente login: se activa al
    -- crear el usuario o al resetearle la contrasena desde Usuarios (el
    -- admin conoce esa contrasena, es temporal); se limpia sola cuando el
    -- usuario la cambia el mismo via /auth/password.
    debe_cambiar_password boolean not null default false,
    -- Bloqueo: bloqueado_en con bloqueado_hasta nulo = hasta que se desbloquee.
    bloqueado_en    timestamptz,
    bloqueado_hasta timestamptz,
    -- Obliga a activar el 2FA para entrar (tambien puede exigirlo el rol).
    exige_2fa       boolean not null default false,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tablas: roles y rol_permisos. Un rol dice que puede hacer la
-- persona en cada modulo; los edita el super-admin en Seguridad.
-- ---------------------------------------------------------
create table if not exists roles (
    codigo      text primary key check (codigo ~ '^[a-z][a-z0-9_]{1,39}$'),
    nombre      text not null,
    -- De sistema: el codigo tiene logica propia para estos, no se borran ni desactivan.
    es_sistema  boolean not null default false,
    activo      boolean not null default true,
    exige_2fa   boolean not null default false,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);
create unique index if not exists uq_roles_nombre on roles (lower(nombre));

-- modulo y accion salen del catalogo de src/utils/permisos.js.
create table if not exists rol_permisos (
    rol     text not null references roles(codigo) on delete cascade,
    modulo  text not null,
    accion  text not null,
    primary key (rol, modulo, accion)
);

insert into roles (codigo, nombre, es_sistema) values
    ('admin', 'Administrador', true),
    ('doctor', 'Doctor', true),
    ('recepcionista', 'Recepcionista', true),
    ('paciente', 'Paciente', true)
on conflict (codigo) do nothing;

-- Solo la primera vez.
insert into rol_permisos (rol, modulo, accion)
select v.rol, v.modulo, unnest(string_to_array(v.acciones, ','))
from (values
    ('admin', 'dashboard', 'ver'),
    ('admin', 'citas', 'ver,crear,editar,eliminar'),
    ('admin', 'solicitudes', 'ver,editar'),
    ('admin', 'signos_vitales', 'ver,crear,editar'),
    ('admin', 'historia_clinica', 'ver,crear,editar,eliminar'),
    ('admin', 'antecedentes', 'ver,crear,editar,eliminar'),
    ('admin', 'historial', 'ver'),
    ('admin', 'pacientes', 'ver,crear,editar,eliminar,acceso,datos_acceso'),
    ('admin', 'doctores', 'ver,crear,editar,eliminar,acceso'),
    ('admin', 'horarios', 'crear,editar,eliminar'),
    ('admin', 'especialidades', 'ver,crear,editar,eliminar'),
    ('admin', 'sucursales', 'ver,crear,editar'),
    ('admin', 'campanas', 'ver,crear,editar'),
    ('admin', 'examenes', 'ver,crear,editar,eliminar'),
    ('admin', 'usuarios', 'ver,crear,editar,eliminar,bloquear'),
    ('admin', 'reportes', 'ver'),
    ('admin', 'accesos', 'ver'),
    ('recepcionista', 'dashboard', 'ver'),
    ('recepcionista', 'citas', 'ver,crear,editar'),
    ('recepcionista', 'solicitudes', 'ver,editar'),
    ('recepcionista', 'signos_vitales', 'ver,crear,editar'),
    ('recepcionista', 'antecedentes', 'ver,crear,editar,eliminar'),
    ('recepcionista', 'historial', 'ver'),
    ('recepcionista', 'pacientes', 'ver,crear,editar'),
    ('recepcionista', 'doctores', 'ver'),
    ('recepcionista', 'especialidades', 'ver'),
    ('doctor', 'citas', 'ver,crear,editar'),
    ('doctor', 'signos_vitales', 'ver,crear,editar'),
    ('doctor', 'historia_clinica', 'ver,crear,editar,eliminar'),
    ('doctor', 'antecedentes', 'ver,crear,editar,eliminar'),
    ('doctor', 'historial', 'ver'),
    ('doctor', 'horarios', 'crear,editar,eliminar')
) as v(rol, modulo, acciones)
where not exists (select 1 from rol_permisos);

-- ---------------------------------------------------------
-- Tabla: usuarios_empresas_rol (relacion N:M usuario <-> clinica,
-- el rol es un atributo de esta relacion, no del usuario)
-- ---------------------------------------------------------
create table if not exists usuarios_empresas_rol (
    id              uuid primary key default gen_random_uuid(),
    usuario_id      uuid not null references usuarios(id) on delete cascade,
    empresa_id      uuid not null references empresas(id) on delete cascade,
    rol             text not null default 'recepcionista' constraint fk_usuarios_empresas_rol_rol references roles(codigo),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
    -- Un mismo usuario puede tener a lo sumo un rol de staff Y a lo sumo
    -- un rol 'paciente' en la MISMA clinica (ver los dos indices unicos
    -- parciales mas abajo) -- nunca dos roles de staff a la vez.
);

-- ---------------------------------------------------------
-- Tabla: especialidades. Catalogo HIBRIDO (mismo patron que
-- categorias_examenes_laboratorio): empresa_id nulo = especialidad
-- global compartida por toda la red (solo super admin la administra;
-- es la unica que se puede asignar a un doctor, ver
-- doctor_especialidades mas abajo); empresa_id no nulo = especialidad
-- propia de esa clinica, solo utilizable por ella para elegir
-- especialidad al agendar (Citas/Campanas).
-- ---------------------------------------------------------
create table if not exists especialidades (
    id              uuid primary key default gen_random_uuid(),
    empresa_id      uuid references empresas(id),
    nombre          text not null,
    descripcion     text,
    activo          boolean not null default true,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);
create index if not exists idx_especialidades_empresa on especialidades(empresa_id);
-- El unique(empresa_id, nombre) mas abajo (uq_especialidades_empresa_nombre)
-- no evita nombres globales repetidos entre si (NULL <> NULL en una
-- unique constraint) -- este indice parcial cubre ese caso.
create unique index if not exists uq_especialidades_global_nombre on especialidades (nombre) where empresa_id is null;

-- ---------------------------------------------------------
-- Tabla: especialidades_empresas. Representa que especialidades
-- GLOBALES tiene "activadas" cada clinica para su propio uso en
-- Citas/Campanas -- agregar una especialidad a una clinica significa
-- activar una del catalogo global, no crear un nombre nuevo privado
-- (las especialidades privadas ya existentes no pasan por aqui, viven
-- directo en especialidades.empresa_id).
-- ---------------------------------------------------------
create table if not exists especialidades_empresas (
    id              uuid primary key default gen_random_uuid(),
    especialidad_id uuid not null references especialidades(id) on delete cascade,
    empresa_id      uuid not null references empresas(id) on delete cascade,
    activo          boolean not null default true,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    unique (especialidad_id, empresa_id)
);
create index if not exists idx_especialidades_empresas_empresa on especialidades_empresas(empresa_id);
create index if not exists idx_especialidades_empresas_especialidad on especialidades_empresas(especialidad_id);

-- ---------------------------------------------------------
-- Catalogo global de antecedentes patologicos (categorias + detalle),
-- compartido por todas las clinicas -- no lleva empresa_id. Solo lectura
-- para cualquier usuario autenticado; crear/editar/eliminar requiere ser
-- super administrador. El seed real (14 categorias, 76 condiciones) vive
-- en la migracion 036, no aqui.
-- ---------------------------------------------------------
create table if not exists categorias_antecedentes (
    id         uuid primary key default gen_random_uuid(),
    nombre     text not null unique,
    orden      integer not null default 0,
    activo     boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists antecedentes_patologicos (
    id           uuid primary key default gen_random_uuid(),
    categoria_id uuid not null references categorias_antecedentes(id),
    nombre       text not null,
    orden        integer not null default 0,
    activo       boolean not null default true,
    created_at   timestamptz not null default now(),
    updated_at   timestamptz not null default now(),
    unique(categoria_id, nombre)
);

-- ---------------------------------------------------------
-- Catalogo global de aseguradoras (companias de seguro medico) --
-- compartido por todas las clinicas, mismo patron que el catalogo
-- global de antecedentes patologicos: no lleva empresa_id (migracion 060).
-- ---------------------------------------------------------
create table if not exists aseguradoras (
    id                  uuid primary key default gen_random_uuid(),
    nombre              text not null,
    pais                text,
    provincia           text,
    distrito            text,
    corregimiento       text,
    pagina_web          text,
    telefono_asistencia text,
    activo              boolean not null default true,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);
create unique index if not exists uq_aseguradoras_nombre on aseguradoras (nombre);

-- ---------------------------------------------------------
-- Catalogo de examenes de laboratorio (categorias + detalle). Hibrido:
-- empresa_id nulo = catalogo GLOBAL compartido por todas las clinicas
-- (solo lo administra un super admin); empresa_id no nulo = agregado por
-- esa clinica especificamente, visible solo para ella (ademas del
-- global) y administrable solo por ella. El seed global real (14
-- categorias, ~100 examenes) vive en la migracion 040; empresa_id se
-- agrego despues en la migracion 042.
-- ---------------------------------------------------------
create table if not exists categorias_examenes_laboratorio (
    id         uuid primary key default gen_random_uuid(),
    nombre     text not null,
    empresa_id uuid references empresas(id),
    orden      integer not null default 0,
    activo     boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
-- Nombre unico dentro de su ambito: entre las categorias globales, o
-- dentro de las propias de una misma clinica (dos clinicas distintas si
-- pueden repetir nombre).
create unique index if not exists uq_categorias_examenes_lab_global_nombre on categorias_examenes_laboratorio (nombre) where empresa_id is null;
create unique index if not exists uq_categorias_examenes_lab_empresa_nombre on categorias_examenes_laboratorio (empresa_id, nombre) where empresa_id is not null;
create index if not exists idx_categorias_examenes_lab_empresa on categorias_examenes_laboratorio(empresa_id);

create table if not exists examenes_laboratorio_catalogo (
    id               uuid primary key default gen_random_uuid(),
    categoria_id     uuid not null references categorias_examenes_laboratorio(id),
    nombre           text not null,
    empresa_id       uuid references empresas(id),
    valor_referencia text,
    unidad           text,
    orden            integer not null default 0,
    activo           boolean not null default true,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);
create unique index if not exists uq_examenes_laboratorio_catalogo_global on examenes_laboratorio_catalogo (categoria_id, nombre) where empresa_id is null;
create unique index if not exists uq_examenes_laboratorio_catalogo_empresa on examenes_laboratorio_catalogo (categoria_id, empresa_id, nombre) where empresa_id is not null;
create index if not exists idx_examenes_laboratorio_catalogo_categoria on examenes_laboratorio_catalogo(categoria_id);
create index if not exists idx_examenes_laboratorio_catalogo_empresa on examenes_laboratorio_catalogo(empresa_id);

-- ---------------------------------------------------------
-- Tabla: pacientes. Es GLOBAL (mismo patron que usuarios): una
-- misma persona puede ser atendida en varias clinicas de la red
-- sin duplicar su registro (ver pacientes_empresas). La identificacion
-- es unica en toda la plataforma (documento legal), no por clinica.
-- El email NO es unico: varios pacientes pueden compartir uno (ej. un
-- familiar/cuidador presta su correo para alguien que no tiene propio) --
-- es solo un dato de contacto, no una credencial de acceso como en
-- usuarios.email.
-- ---------------------------------------------------------
create table if not exists pacientes (
    id                  uuid primary key default gen_random_uuid(),
    nombre              text not null,
    identificacion      text unique,          -- cedula / pasaporte
    fecha_nacimiento    date,
    sexo                text check (sexo in ('M', 'F', 'Otro')),
    estado_civil        text check (estado_civil in ('soltero', 'casado', 'unido', 'viudo')),
    -- tipo_trabajo/lugar_trabajo solo aplican si estado_laboral = 'trabaja'
    -- (el backend los limpia si deja de ser el caso).
    estado_laboral      text check (estado_laboral in ('trabaja', 'jubilado', 'pensionado', 'no_aplica')),
    tipo_trabajo        text check (tipo_trabajo in ('privada', 'gobierno', 'independiente')),
    lugar_trabajo       text,
    telefono            text,
    -- Indica si "telefono" recibe WhatsApp (se usa para decidir si mostrar
    -- la opcion de "compartir ubicacion por WhatsApp" en Citas).
    acepta_whatsapp     boolean not null default false,
    email               text,
    alergias            text,
    tipo_sangre         text check (tipo_sangre in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
    medicacion_actual   text,
    -- Foto del paciente en base64 (data URI), igual que usuarios.avatar
    foto                text,
    -- Cuenta con la que este paciente puede loguearse (rol 'paciente' en
    -- usuarios_empresas_rol), si fue invitado. Igual patron que
    -- doctores.usuario_id: nullable, on delete set null.
    usuario_id          uuid references usuarios(id) on delete set null,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

create unique index if not exists uq_pacientes_usuario on pacientes(usuario_id) where usuario_id is not null;

-- Un paciente puede tener varias direcciones (casa, trabajo, etc.), una
-- marcada como principal -- esa es la que usan Google Maps/Waze/WhatsApp
-- al doctor en las comunicaciones existentes (Citas, historial clinico).
create table if not exists direcciones_paciente (
    id                 uuid primary key default gen_random_uuid(),
    paciente_id        uuid not null references pacientes(id) on delete cascade,
    direccion          text,
    google_maps_url    text,
    pais               text,
    provincia          text,
    distrito           text,
    -- Nivel mas fino de la division politica de Panama -- Google no lo
    -- provee via geocodificacion inversa (verificado empiricamente), asi
    -- que en la practica se escribe a mano casi siempre.
    corregimiento      text,
    -- Consentimiento explicito para compartir ESTA direccion con el
    -- personal/doctor -- por direccion, no por paciente (una puede
    -- compartirse y otra no).
    comparte_ubicacion boolean not null default false,
    es_principal       boolean not null default false,
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now()
);

-- Lista de familiares del paciente (reemplazo del antiguo campo unico
-- "contacto de emergencia"). Se reemplaza como conjunto en cada guardado
-- del paciente -- ver reemplazarFamiliares en pacientes.controller.js.
create table if not exists familiares_paciente (
    id              uuid primary key default gen_random_uuid(),
    paciente_id     uuid not null references pacientes(id) on delete cascade,
    nombre          text not null,
    telefono        text,
    parentesco      text,
    -- mismo patron que pacientes.acepta_whatsapp (migracion 052).
    acepta_whatsapp boolean not null default false,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: pacientes_empresas (relacion N:M paciente <-> clinica,
-- paralela a usuarios_empresas_rol). "activo" es un atributo de
-- la relacion: un paciente puede estar activo en una clinica e
-- inactivo (dado de baja) en otra.
-- ---------------------------------------------------------
create table if not exists pacientes_empresas (
    id           uuid primary key default gen_random_uuid(),
    paciente_id  uuid not null references pacientes(id) on delete cascade,
    empresa_id   uuid not null references empresas(id) on delete cascade,
    activo       boolean not null default true,
    -- Consentimiento del paciente para que ESTA clinica libere su
    -- historial clinico (citas/historias/signos vitales/recetas/
    -- laboratorio) hacia las demas clinicas del ecosistema a las que
    -- tambien este vinculado. Es por relacion paciente-clinica, no
    -- global al paciente -- ver consentimiento_datos_tokens. No aplica
    -- a antecedentes patologicos, que ya se comparten siempre.
    comparte_historial_clinico boolean not null default false,
    created_at   timestamptz not null default now(),
    updated_at   timestamptz not null default now(),
    unique (paciente_id, empresa_id)
);

-- ---------------------------------------------------------
-- Tabla: doctores. Es GLOBAL (mismo patron que pacientes/usuarios): un
-- mismo medico puede atender en varias clinicas de la red sin duplicar
-- su registro (ver doctores_empresas). "identificacion" (cedula) es la
-- llave para buscarlo en toda la red al agregarlo a una clinica nueva,
-- igual que pacientes.identificacion -- es unica cuando no es null,
-- pero puede quedar sin capturar. usuario_id es opcional: se puede
-- crear el doctor antes de darle acceso al sistema, o nunca dárselo si
-- solo se usa para agendar sus citas. Un doctor puede tener varias
-- especialidades (ver doctor_especialidades mas abajo) -- por eso
-- especialidad_id/numero_colegiado NO viven aqui.
-- ---------------------------------------------------------
create table if not exists doctores (
    id                  uuid primary key default gen_random_uuid(),
    usuario_id          uuid references usuarios(id) on delete set null,
    nombre              text not null,
    identificacion      text,
    telefono            text,
    -- Indica si "telefono" recibe WhatsApp, mismo patron que
    -- pacientes.acepta_whatsapp.
    acepta_whatsapp     boolean not null default false,
    email               text,
    -- Foto del doctor en base64 (data URI), igual que pacientes.foto
    -- (migracion 008) y usuarios.avatar.
    foto                text,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);
create unique index if not exists uq_doctores_identificacion on doctores (identificacion) where identificacion is not null;

-- ---------------------------------------------------------
-- Tabla: doctores_empresas (relacion N:M doctor <-> clinica, paralela a
-- pacientes_empresas/usuarios_empresas_rol). "activo" es un atributo de
-- la relacion: un doctor puede estar activo en una clinica e inactivo
-- (dado de baja) en otra.
-- ---------------------------------------------------------
create table if not exists doctores_empresas (
    id         uuid primary key default gen_random_uuid(),
    doctor_id  uuid not null references doctores(id) on delete cascade,
    empresa_id uuid not null references empresas(id) on delete cascade,
    activo     boolean not null default true,
    -- Tarifas de consulta en esta clinica (migracion 074). null = sin definir.
    precio_presencial numeric(10,2),
    precio_virtual    numeric(10,2),
    precio_domicilio  numeric(10,2),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (doctor_id, empresa_id),
    constraint chk_doctores_empresas_precios check (coalesce(precio_presencial, 0) >= 0 and coalesce(precio_virtual, 0) >= 0 and coalesce(precio_domicilio, 0) >= 0)
);
create index if not exists idx_doctores_empresas_empresa on doctores_empresas(empresa_id);
create index if not exists idx_doctores_empresas_doctor on doctores_empresas(doctor_id);

-- Antecedentes patologicos que presenta el paciente (del catalogo global
-- antecedentes_patologicos) -- misma logica que familiares_paciente: se
-- reemplaza como conjunto en cada guardado del paciente. La categoria se
-- obtiene por join a traves de antecedente_id, no se duplica aqui.
create table if not exists paciente_antecedente (
    id             uuid primary key default gen_random_uuid(),
    paciente_id    uuid not null references pacientes(id) on delete cascade,
    antecedente_id uuid not null references antecedentes_patologicos(id),
    fecha_inicio   date,
    tratamiento    text,
    observacion    text,
    -- El doctor que diagnostico el antecedente (distinto de creado_por:
    -- puede registrarlo una recepcionista u otro usuario).
    doctor_id      uuid references doctores(id),
    -- Solo quien lo creo puede editarlo/eliminarlo (null = autor
    -- desconocido, sin restriccion) -- mismo criterio que recetas.creado_por.
    creado_por     uuid references usuarios(id),
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now(),
    unique(paciente_id, antecedente_id)
);

-- Especialidades de un doctor (N:M): la junta medica certifica por
-- especialidad, asi que cada una tiene su propio numero de colegiado.
create table if not exists doctor_especialidades (
    id                uuid primary key default gen_random_uuid(),
    doctor_id         uuid not null references doctores(id) on delete cascade,
    especialidad_id   uuid not null references especialidades(id) on delete cascade,
    numero_colegiado  text,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now(),
    unique (doctor_id, especialidad_id)
);

-- ---------------------------------------------------------
-- Tabla: sucursales (sedes fisicas de una empresa). Una empresa
-- siempre tiene al menos una ("Sede Principal" en instalaciones
-- que aun no usan mas de una). Un doctor puede atender en varias
-- sucursales de su empresa (ver doctor_horarios.sucursal_id).
-- ---------------------------------------------------------
create table if not exists sucursales (
    id              uuid primary key default gen_random_uuid(),
    empresa_id      uuid not null references empresas(id) on delete cascade,
    nombre          text not null,
    direccion       text,
    telefono        text,
    -- mismo patron que pacientes.acepta_whatsapp (migracion 053).
    acepta_whatsapp boolean not null default false,
    google_maps_url text,
    -- Coordenadas reales, calculadas por mapa-selector.component.ts al
    -- elegir el punto (migracion 058) -- google_maps_url sigue siendo la
    -- fuente original, esto es para poder ubicar la sucursal en un mapa
    -- (ej. mapa de calor de diagnosticos por sucursal) sin tener que
    -- parsear el link cada vez.
    latitud         numeric(10,7),
    longitud        numeric(10,7),
    zona_horaria    text not null default 'America/Panama',
    -- Horario general de atencion (limite superior, distinto del horario
    -- individual de cada doctor -- ver DISENO-ZONA-HORARIA-SUCURSALES.md
    -- seccion 5). Nullable: si no se define, no agrega ninguna restriccion.
    hora_apertura   time,
    hora_cierre     time,
    activo          boolean not null default true,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: contactos_sucursal (contactos de una sucursal -- ej. encargado
-- de sede, contacto administrativo, recepcion alterna -- no son usuarios
-- del sistema ni tienen acceso al login, migracion 059).
-- ---------------------------------------------------------
create table if not exists contactos_sucursal (
    id               uuid primary key default gen_random_uuid(),
    sucursal_id      uuid not null references sucursales(id) on delete cascade,
    nombre           text not null,
    cargo            text,
    correo           text,
    telefono         text,
    acepta_whatsapp  boolean not null default false,
    activo           boolean not null default true,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: doctor_horarios (patron semanal recurrente de dias/horas
-- en que atiende cada doctor -- tablero de turnos). No restringe
-- la creacion de citas: es informativo para calcular disponibilidad,
-- un doctor sin filas aqui sigue funcionando igual que antes.
-- ---------------------------------------------------------
create table if not exists doctor_horarios (
    id           uuid primary key default gen_random_uuid(),
    doctor_id    uuid not null references doctores(id) on delete cascade,
    sucursal_id  uuid not null references sucursales(id) on delete cascade,
    dia_semana   smallint not null check (dia_semana between 0 and 6), -- 0=domingo … 6=sabado
    hora_inicio  time not null,
    hora_fin     time not null,
    activo       boolean not null default true,
    created_at   timestamptz not null default now(),
    updated_at   timestamptz not null default now(),
    constraint chk_horario_doctor check (hora_fin > hora_inicio)
);

-- ---------------------------------------------------------
-- Tabla: campanas (visitas medicas puntuales a un lugar externo -- oficina
-- de un cliente, feria de salud, evento comunitario). NO es un tipo de
-- sucursal: es puntual y en un lugar de un tercero ("lugar" es texto
-- libre); sucursal_id indica solo que sede de la clinica la organiza
-- administrativamente. Las citas que resulten de ella son citas normales
-- (ver mas abajo, citas.campana_id) -- todo el flujo clinico posterior
-- sigue igual, sin ningun cambio.
-- ---------------------------------------------------------
create table if not exists campanas (
    id                  uuid primary key default gen_random_uuid(),
    empresa_id          uuid not null references empresas(id) on delete cascade,
    sucursal_id         uuid references sucursales(id),
    nombre              text not null,
    lugar               text not null,
    contacto_lugar      text,
    google_maps_url     text,
    fecha_inicio        date not null,
    fecha_fin           date not null,
    hora_inicio         time,
    hora_fin            time,
    descripcion         text,
    estado              text not null default 'borrador'
                        check (estado in (
                          'borrador', 'pendiente_aprobacion', 'aprobada',
                          'rechazada', 'en_curso', 'finalizada', 'cancelada'
                        )),
    aprobado_por        uuid references usuarios(id),
    fecha_aprobacion    timestamptz,
    motivo_rechazo      text,
    creado_por          uuid references usuarios(id),
    log                 jsonb not null default '[]'::jsonb,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now(),
    constraint chk_fechas_campana check (fecha_fin >= fecha_inicio)
);

-- Reclutamiento: que doctores estan invitados/confirmados para la campana.
create table if not exists campana_doctores (
    id            uuid primary key default gen_random_uuid(),
    campana_id    uuid not null references campanas(id) on delete cascade,
    doctor_id     uuid not null references doctores(id) on delete cascade,
    estado        text not null default 'invitado'
                  check (estado in ('invitado', 'confirmado', 'rechazado')),
    notas         text,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now(),
    unique (campana_id, doctor_id)
);

-- ---------------------------------------------------------
-- Tabla: citas (agenda de citas paciente <-> doctor)
-- ---------------------------------------------------------
create table if not exists citas (
    id              uuid primary key default gen_random_uuid(),
    empresa_id      uuid not null references empresas(id),
    sucursal_id     uuid not null references sucursales(id),
    paciente_id     uuid not null references pacientes(id) on delete restrict,
    doctor_id       uuid not null references doctores(id) on delete restrict,
    campana_id      uuid references campanas(id),
    -- Especialidad elegida como filtro al agendar (el doctor puede tener
    -- varias). Sin "references": es dato informativo para reportes, no una
    -- relacion protegida -- especialidades puede cambiar sin afectar citas
    -- ya creadas.
    especialidad_id uuid,
    -- Visita a domicilio del paciente en vez de en la sucursal (sucursal_id
    -- sigue siendo la sede organizadora, igual que en una campana).
    es_domicilio    boolean not null default false,
    -- Urgencia: permite asignar cualquier doctor sin que el horario
    -- configurado (doctor_horarios) lo bloquee. No omite los choques
    -- reales de horario (otra cita a la misma hora).
    es_urgencia     boolean not null default false,
    -- A distancia, por video: ver utils/videollamada.js.
    es_virtual      boolean not null default false,
    -- Tarifa confirmada al paciente (migracion 074); sale de la del doctor.
    precio          numeric(10,2),
    fecha           date not null,
    hora_inicio     time not null,
    hora_fin        time not null,
    estado          text not null check (estado in ('pendiente', 'confirmada', 'atendida', 'cancelada', 'no_asistio', 'reagendar')) default 'pendiente',
    motivo          text,
    observaciones   text,
    log             jsonb not null default '[]'::jsonb,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    constraint chk_horario_cita check (hora_fin > hora_inicio),
    constraint chk_cita_virtual_o_domicilio check (not (es_virtual and es_domicilio)),
    constraint chk_citas_precio check (coalesce(precio, 0) >= 0)
);

-- ---------------------------------------------------------
-- Tabla: signos_vitales (temperatura, peso, talla/IMC, presion
-- arterial y glucosa tomados al llegar el paciente a su cita
-- (recepcion / enfermeria), antes de que el doctor cree la
-- historia clinica -- por eso se ata a cita_id y no a
-- historia_clinica_id: de lo contrario no se podrian tomar los
-- signos vitales hasta que el doctor ya hubiera registrado
-- diagnostico/tratamiento.
-- ---------------------------------------------------------
create table if not exists signos_vitales (
    id                      uuid primary key default gen_random_uuid(),
    empresa_id              uuid not null references empresas(id),
    cita_id                 uuid not null unique references citas(id) on delete cascade,
    paciente_id             uuid not null references pacientes(id) on delete restrict,
    temperatura             numeric(4,1),   -- °C, ej. 36.5
    peso                    numeric(5,2),   -- kg, ej. 72.30
    talla                   numeric(5,2),   -- cm, ej. 170.00
    imc                     numeric(5,2) generated always as (
                                case
                                    when peso is not null and talla is not null and talla > 0
                                        then round((peso / ((talla / 100.0) ^ 2))::numeric, 2)
                                    else null
                                end
                            ) stored,
    presion_sistolica       smallint,       -- mmHg
    presion_diastolica      smallint,       -- mmHg
    glucosa                 numeric(5,1),   -- mg/dL (glucosa capilar/venosa puntual)
    glucosa_glicosilada     numeric(4,1),   -- % (HbA1c, promedio de los ultimos ~3 meses)
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now(),

    constraint chk_signos_vitales_temperatura   check (temperatura is null or (temperatura between 30 and 45)),
    constraint chk_signos_vitales_peso          check (peso is null or (peso between 0 and 400)),
    constraint chk_signos_vitales_talla         check (talla is null or (talla between 0 and 250)),
    constraint chk_signos_vitales_presion_sist  check (presion_sistolica is null or (presion_sistolica between 40 and 260)),
    constraint chk_signos_vitales_presion_diast check (presion_diastolica is null or (presion_diastolica between 20 and 200)),
    constraint chk_signos_vitales_glucosa       check (glucosa is null or (glucosa between 0 and 700)),
    constraint chk_signos_vitales_glucosa_glicosilada check (glucosa_glicosilada is null or (glucosa_glicosilada between 3 and 20))
);

-- ---------------------------------------------------------
-- Tabla: historias_clinicas (registro de lo atendido en una
-- cita). Una cita atendida tiene, a lo sumo, una historia clinica.
-- ---------------------------------------------------------
create table if not exists historias_clinicas (
    id                  uuid primary key default gen_random_uuid(),
    empresa_id          uuid not null references empresas(id),
    cita_id             uuid not null unique references citas(id) on delete cascade,
    paciente_id         uuid not null references pacientes(id) on delete restrict,
    doctor_id           uuid not null references doctores(id) on delete restrict,
    motivo_consulta     text,
    diagnostico         text,
    tratamiento         text,
    notas               text,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: recetas (cabecera, N por cita -- un doctor puede emitir
-- mas de una receta en la misma consulta) y receta_medicamentos
-- (lineas, N por receta). Se ata a cita_id, no a
-- historia_clinica_id: el doctor puede emitir una receta (ej.
-- una renovacion) sin necesitar haber completado la historia
-- clinica de esa cita.
-- ---------------------------------------------------------
create table if not exists recetas (
    id                      uuid primary key default gen_random_uuid(),
    empresa_id              uuid not null references empresas(id),
    cita_id                 uuid not null references citas(id) on delete cascade,
    paciente_id             uuid not null references pacientes(id) on delete restrict,
    doctor_id               uuid not null references doctores(id) on delete restrict,
    indicaciones_generales  text,
    creado_por              uuid references usuarios(id),
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now()
);

-- Lineas de la receta. Se reemplazan como conjunto en cada
-- actualizacion (borrar + reinsertar), no se editan una a una,
-- por lo que no necesitan su propio updated_at.
create table if not exists receta_medicamentos (
    id              uuid primary key default gen_random_uuid(),
    receta_id       uuid not null references recetas(id) on delete cascade,
    medicamento     text not null,
    dosis           text,
    frecuencia      text,
    duracion        text,
    indicaciones    text,
    orden           integer not null default 0,
    created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: ordenes_laboratorio (cabecera, N por cita) y
-- orden_laboratorio_examenes (lineas, N por orden). Mismo patron que
-- recetas: se ata a cita_id, no a historia_clinica_id, y las lineas
-- se reemplazan como conjunto en cada actualizacion. MVP sin archivos
-- adjuntos: resultado y valor de referencia son texto libre.
-- ---------------------------------------------------------
create table if not exists ordenes_laboratorio (
    id              uuid primary key default gen_random_uuid(),
    empresa_id      uuid not null references empresas(id),
    cita_id         uuid not null references citas(id) on delete cascade,
    paciente_id     uuid not null references pacientes(id) on delete restrict,
    doctor_id       uuid not null references doctores(id) on delete restrict,
    estado          text not null check (estado in ('pendiente', 'completada', 'cancelada')) default 'pendiente',
    observaciones   text,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);

create table if not exists orden_laboratorio_examenes (
    id                  uuid primary key default gen_random_uuid(),
    orden_id            uuid not null references ordenes_laboratorio(id) on delete cascade,
    examen_id           uuid references examenes_laboratorio_catalogo(id),
    nombre_examen       text not null,
    valor_referencia    text,
    resultado           text,
    unidad              text,
    orden               integer not null default 0,
    created_at          timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: sesiones. "token" guarda el refresh token opaco (no el JWT --
-- el access token es corto y stateless, se verifica solo por firma). Se
-- valida contra esta tabla unicamente en POST /auth/refresh, rotando el
-- valor en cada uso; sirve tambien de bitacora (quien esta/estuvo
-- conectado, desde que clinica/sucursal, por cuanto tiempo y por que
-- se cerro). Ver DISENO-AUTENTICACION-2FA-SESION.md.
-- ---------------------------------------------------------
create table if not exists sesiones (
    id                uuid primary key default gen_random_uuid(),
    usuario_id        uuid not null references usuarios(id) on delete cascade,
    empresa_id        uuid references empresas(id) on delete cascade,
    empresa_nombre    text,
    sucursal_id       uuid references sucursales(id) on delete set null,
    sucursal_nombre   text,
    rol               text,
    token             text not null unique,
    activo            boolean not null default true,
    razon_salida      text,
    duracion_segundos integer,
    expira_en         timestamptz not null,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: politica_password. Singleton (una sola fila, id=1) editable
-- solo por super admin -- ver politicaPassword.controller.js. Los
-- valores por defecto reproducen el comportamiento historico (minimo 6,
-- sin requisitos de caracteres, pista minima 4, similitud maxima 70%).
-- ---------------------------------------------------------
create table if not exists politica_password (
    id                                smallint primary key default 1 check (id = 1),
    longitud_minima                   integer not null default 6 check (longitud_minima >= 1),
    requiere_mayuscula                boolean not null default false,
    requiere_minuscula                boolean not null default false,
    requiere_numero                   boolean not null default false,
    requiere_caracter_especial        boolean not null default false,
    pista_longitud_minima             integer not null default 4 check (pista_longitud_minima >= 1),
    pista_similitud_maxima_porcentaje integer not null default 70 check (pista_similitud_maxima_porcentaje between 0 and 100),
    updated_at                        timestamptz not null default now()
);
insert into politica_password (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------
-- Tabla: password_reset_tokens (recuperar contrasena por correo,
-- self-service). Token de un solo uso, corta duracion -- ver
-- POST /auth/forgot-password y /auth/reset-password.
-- ---------------------------------------------------------
create table if not exists password_reset_tokens (
    id          uuid primary key default gen_random_uuid(),
    usuario_id  uuid not null references usuarios(id) on delete cascade,
    token       text not null unique,
    expira_en   timestamptz not null,
    usado       boolean not null default false,
    created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: dos_factor_recovery_tokens (recuperar acceso cuando se perdio el
-- dispositivo con la app autenticadora de 2FA). Token de un solo uso; al
-- confirmarse desactiva el 2FA de la cuenta (no toca la contrasena) -- ver
-- POST /auth/2fa/recovery y /auth/2fa/recovery/confirm.
-- ---------------------------------------------------------
create table if not exists dos_factor_recovery_tokens (
    id          uuid primary key default gen_random_uuid(),
    usuario_id  uuid not null references usuarios(id) on delete cascade,
    token       text not null unique,
    expira_en   timestamptz not null,
    usado       boolean not null default false,
    created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: cambio_email_tokens (autoservicio de cambio de correo de acceso --
-- migracion 054). El correo nuevo se guarda en el token, no en la cuenta,
-- hasta que se confirma el enlace que llega a ESE correo -- ver
-- POST /auth/cambiar-email/solicitar y /auth/cambiar-email/confirmar.
-- ---------------------------------------------------------
create table if not exists cambio_email_tokens (
    id          uuid primary key default gen_random_uuid(),
    usuario_id  uuid not null references usuarios(id) on delete cascade,
    nuevo_email text not null,
    token       text not null unique,
    expira_en   timestamptz not null,
    usado       boolean not null default false,
    created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tabla: consentimiento_datos_tokens (consentimiento del paciente para
-- compartir su historial clinico entre clinicas, por clinica --
-- migracion 055). Link publico enviado por correo, sin sesion; respuesta
-- guarda la eleccion real (no solo "usado") para tener el historial de
-- que decidio y cuando. El otp (6 digitos, mostrado en el mismo correo)
-- solo se exige para confirmar un 'aceptado' -- ver
-- POST /consentimiento-datos/responder.
-- ---------------------------------------------------------
create table if not exists consentimiento_datos_tokens (
    id            uuid primary key default gen_random_uuid(),
    paciente_id   uuid not null references pacientes(id) on delete cascade,
    empresa_id    uuid not null references empresas(id) on delete cascade,
    token         text not null unique,
    otp           text not null,
    respuesta     text not null default 'pendiente' check (respuesta in ('pendiente', 'aceptado', 'rechazado')),
    -- 'solicitud' (default): pide compartir, Aceptar exige OTP y
    -- Rechazar no. 'revocacion': el paciente ya autenticado pide DEJAR
    -- de compartir algo activo -- siempre exige OTP (migracion 057).
    accion        text not null default 'solicitud' check (accion in ('solicitud', 'revocacion')),
    expira_en     timestamptz not null,
    respondido_en timestamptz,
    created_at    timestamptz not null default now()
);

create index if not exists idx_consentimiento_datos_tokens_paciente on consentimiento_datos_tokens(paciente_id);

-- ---------------------------------------------------------
-- Indices
-- ---------------------------------------------------------
create index if not exists idx_sesiones_usuario on sesiones(usuario_id);
create index if not exists idx_sesiones_empresa on sesiones(empresa_id);
create index if not exists idx_sesiones_token_activo on sesiones(token) where activo = true;
create index if not exists idx_password_reset_tokens_usuario on password_reset_tokens(usuario_id);
create index if not exists idx_password_reset_tokens_token_activo on password_reset_tokens(token) where usado = false;
create index if not exists idx_dos_factor_recovery_tokens_usuario on dos_factor_recovery_tokens(usuario_id);
create index if not exists idx_dos_factor_recovery_tokens_token_activo on dos_factor_recovery_tokens(token) where usado = false;
create index if not exists idx_cambio_email_tokens_usuario on cambio_email_tokens(usuario_id);
create index if not exists idx_usuarios_empresas_rol_usuario on usuarios_empresas_rol(usuario_id);
create index if not exists idx_usuarios_empresas_rol_empresa on usuarios_empresas_rol(empresa_id);
-- Permite mas de un rol de staff simultaneo por clinica (ej. admin Y
-- doctor a la vez) -- solo bloquea repetir el MISMO rol dos veces (ver
-- migracion 051). Nunca dos roles 'paciente' a la vez (ver el indice de
-- abajo, sin cambios).
create unique index if not exists uq_usuarios_empresas_rol_staff
  on usuarios_empresas_rol(usuario_id, empresa_id, rol) where rol <> 'paciente';
create unique index if not exists uq_usuarios_empresas_rol_paciente
  on usuarios_empresas_rol(usuario_id, empresa_id) where rol = 'paciente';
create index if not exists idx_pacientes_empresas_paciente on pacientes_empresas(paciente_id);
create index if not exists idx_pacientes_empresas_empresa on pacientes_empresas(empresa_id);
create index if not exists idx_direcciones_paciente_paciente on direcciones_paciente(paciente_id);
create index if not exists idx_familiares_paciente_paciente on familiares_paciente(paciente_id);
create index if not exists idx_antecedentes_patologicos_categoria on antecedentes_patologicos(categoria_id);
create index if not exists idx_paciente_antecedente_paciente on paciente_antecedente(paciente_id);
create index if not exists idx_paciente_antecedente_antecedente on paciente_antecedente(antecedente_id);
-- Como maximo una direccion principal por paciente.
create unique index if not exists uq_direcciones_paciente_principal on direcciones_paciente(paciente_id) where es_principal;
create index if not exists idx_sucursales_empresa on sucursales(empresa_id);
create index if not exists idx_contactos_sucursal_sucursal on contactos_sucursal(sucursal_id);
create index if not exists idx_doctor_especialidades_doctor on doctor_especialidades(doctor_id);
create index if not exists idx_doctor_especialidades_especialidad on doctor_especialidades(especialidad_id);
create index if not exists idx_doctor_horarios_doctor on doctor_horarios(doctor_id);
create index if not exists idx_doctor_horarios_sucursal on doctor_horarios(sucursal_id);
create index if not exists idx_campanas_empresa on campanas(empresa_id);
create index if not exists idx_campana_doctores_campana on campana_doctores(campana_id);
create index if not exists idx_campana_doctores_doctor on campana_doctores(doctor_id);
create index if not exists idx_citas_empresa on citas(empresa_id);
create index if not exists idx_citas_sucursal on citas(sucursal_id);
create index if not exists idx_citas_doctor_fecha on citas(doctor_id, fecha);
create index if not exists idx_citas_paciente on citas(paciente_id);
create index if not exists idx_historias_clinicas_paciente on historias_clinicas(paciente_id);
create index if not exists idx_signos_vitales_paciente on signos_vitales(paciente_id);
create index if not exists idx_signos_vitales_empresa on signos_vitales(empresa_id);
create index if not exists idx_recetas_paciente on recetas(paciente_id);
create index if not exists idx_recetas_empresa on recetas(empresa_id);
create index if not exists idx_recetas_cita on recetas(cita_id);
create index if not exists idx_receta_medicamentos_receta on receta_medicamentos(receta_id);
create index if not exists idx_ordenes_laboratorio_paciente on ordenes_laboratorio(paciente_id);
create index if not exists idx_ordenes_laboratorio_empresa on ordenes_laboratorio(empresa_id);
create index if not exists idx_ordenes_laboratorio_cita on ordenes_laboratorio(cita_id);
create index if not exists idx_orden_laboratorio_examenes_orden on orden_laboratorio_examenes(orden_id);

-- ---------------------------------------------------------
-- Notificaciones en la app y logs del sistema (migracion 062)
-- ---------------------------------------------------------
-- Una fila por destinatario. Se crean como efecto de otra accion (cita,
-- laboratorio, campana, consentimiento): si fallan, la accion NO se revierte.
create table if not exists notificaciones (
    id               uuid primary key default gen_random_uuid(),
    usuario_id       uuid not null references usuarios(id) on delete cascade,
    empresa_id       uuid not null references empresas(id) on delete cascade,
    -- La misma cuenta puede ser staff y paciente a la vez (migracion 049):
    -- cada sesion ve solo las de su lado.
    audiencia        text not null default 'staff' check (audiencia in ('staff', 'paciente')),
    tipo             text not null,
    titulo           text not null,
    mensaje          text,
    -- Ruta interna del frontend a abrir al hacer clic (null: solo informa).
    enlace           text,
    cita_id          uuid references citas(id) on delete cascade,
    actor_id         uuid references usuarios(id) on delete set null,
    leida_en         timestamptz,
    -- La X del aviso fijo: lo oculta, pero sigue sin leer en la campanita.
    aviso_cerrado_en timestamptz,
    created_at       timestamptz not null default now()
);

create index if not exists idx_notificaciones_usuario on notificaciones (usuario_id, audiencia, created_at desc);
create index if not exists idx_notificaciones_no_leidas on notificaciones (usuario_id) where leida_en is null;
create index if not exists idx_notificaciones_cita on notificaciones (cita_id) where cita_id is not null;

-- Errores del servidor, operaciones rechazadas y acciones exitosas. NUNCA
-- guarda datos clinicos ni personales del body (ver sanitizarBody).
create table if not exists logs_sistema (
    id           uuid primary key default gen_random_uuid(),
    nivel        text not null default 'error' check (nivel in ('error', 'advertencia', 'exito')),
    mensaje      text not null,
    stack        text,
    codigo       text,
    metodo_http  text,
    ruta         text,
    status_http  int,
    empresa_id   uuid references empresas(id) on delete set null,
    usuario_id   uuid references usuarios(id) on delete set null,
    ip           text,
    body         jsonb,
    created_at   timestamptz not null default now()
);

create index if not exists idx_logs_sistema_fecha on logs_sistema (created_at desc);

-- Fila unica: cuantos dias se guardan los logs y que niveles se registran.
create table if not exists parametros_logs (
    id              int primary key default 1 check (id = 1),
    dias_retencion  int not null default 90 check (dias_retencion between 7 and 730),
    niveles         text[] not null default array['error', 'advertencia', 'exito']
                    check (cardinality(niveles) > 0 and niveles <@ array['error', 'advertencia', 'exito']),
    updated_at      timestamptz not null default now()
);

insert into parametros_logs (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------
-- Restricciones unicas por clinica
-- (pacientes.identificacion y pacientes.email ya son unicos
-- globalmente, definidos inline en la tabla mas arriba)
-- ---------------------------------------------------------
alter table especialidades add constraint uq_especialidades_empresa_nombre unique (empresa_id, nombre);

-- Terminos y condiciones + politica de privacidad (Ley 81 de 2019 de Panama):
-- texto editable con versiones y aceptacion de cada usuario. Logica portada
-- del proyecto ise (alla solo existe la politica). Ver src/utils/textosLegales.js.

-- Un borrador por documento y una fila por version publicada. Mientras no se
-- publique ninguna rige el texto inicial de src/legales/*.html.
create table if not exists textos_legales (
    id             uuid primary key default gen_random_uuid(),
    documento      text not null check (documento in ('privacidad', 'terminos', 'telemedicina', 'grabacion')),
    estado         text not null check (estado in ('borrador', 'publicada')),
    version        text,
    contenido      text not null,
    editado_por    text,
    publicado_por  text,
    publicado_en   timestamptz,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now(),
    check ((estado = 'publicada' and version is not null and publicado_en is not null)
        or (estado = 'borrador' and version is null))
);

create unique index if not exists uq_textos_legales_borrador on textos_legales (documento) where estado = 'borrador';
create unique index if not exists uq_textos_legales_version on textos_legales (documento, version) where estado = 'publicada';

-- Prueba del consentimiento: no se borra. "Poner en pendiente" la anula
-- (anulada_en/anulada_por) y el usuario vuelve a aceptar.
create table if not exists aceptaciones_legales (
    id                          uuid primary key default gen_random_uuid(),
    usuario_id                  uuid not null references usuarios(id) on delete cascade,
    documento                   text not null check (documento in ('privacidad', 'terminos')),
    version                     text not null,
    -- Consentimientos expresos: solo con la politica de privacidad.
    datos_sensibles             boolean,
    transferencia_internacional boolean,
    ip                          text,
    navegador                   text,
    anulada_en                  timestamptz,
    anulada_por                 text,
    created_at                  timestamptz not null default now(),
    check ((anulada_en is null) = (anulada_por is null)),
    check (documento = 'terminos' or (datos_sensibles is not null and transferencia_internacional is not null))
);

create unique index if not exists uq_aceptaciones_legales_vigente on aceptaciones_legales (usuario_id, documento, version) where anulada_en is null;

-- Autorizaciones voluntarias del paciente (migracion 067). Los da y los retira
-- en su portal. No se borran: son la prueba.
create table if not exists consentimientos_paciente (
    id           uuid primary key default gen_random_uuid(),
    paciente_id  uuid not null references pacientes(id) on delete restrict,
    usuario_id   uuid references usuarios(id) on delete set null,
    documento    text not null check (documento in ('telemedicina', 'grabacion')),
    version      text not null,
    ip           text,
    navegador    text,
    aceptado_en  timestamptz not null default now(),
    revocado_en  timestamptz
);
create unique index if not exists uq_consentimientos_paciente_vigente on consentimientos_paciente (paciente_id, documento, version) where revocado_en is null;

-- ---------------------------------------------------------
-- Quien consulto la ficha de que paciente (migracion 067)
-- ---------------------------------------------------------
-- empresa_id es la clinica desde la que se miro. paciente_id nulo: se vio la
-- lista de pacientes (total = cuantos traia). El nombre del usuario queda
-- copiado para que el registro valga aunque la cuenta se borre.
create table if not exists accesos_ficha (
    id              uuid primary key default gen_random_uuid(),
    empresa_id      uuid not null references empresas(id) on delete cascade,
    usuario_id      uuid references usuarios(id) on delete set null,
    usuario_nombre  text not null,
    rol             text,
    paciente_id     uuid references pacientes(id) on delete set null,
    recurso         text not null,
    total           integer,
    ip              text,
    created_at      timestamptz not null default now()
);
create index if not exists idx_accesos_ficha_empresa on accesos_ficha (empresa_id, created_at desc);
create index if not exists idx_accesos_ficha_usuario on accesos_ficha (usuario_id, created_at desc);
create index if not exists idx_accesos_ficha_paciente on accesos_ficha (paciente_id, created_at desc);

-- ---------------------------------------------------------
-- Intentos fallidos al iniciar sesion (migracion 065)
-- ---------------------------------------------------------
-- Una sola fila. Los edita el super-admin en Intentos de ingreso.
create table if not exists parametros_login (
    id                     smallint primary key default 1 check (id = 1),
    -- Fallos con una cuenta desde una misma conexion.
    intentos_cuenta        integer not null default 5 check (intentos_cuenta between 3 and 20),
    -- Fallos con una cuenta sumando todas las conexiones (ataque repartido).
    intentos_cuenta_total  integer not null default 20 check (intentos_cuenta_total between 5 and 200),
    -- Fallos desde una conexion con cualquier cuenta (una clinica comparte la suya).
    intentos_conexion      integer not null default 30 check (intentos_conexion between 10 and 500),
    -- 0 = hasta que alguien la desbloquee o restablezca su contrasena.
    espera_minutos         integer not null default 15 check (espera_minutos between 0 and 1440),
    updated_at             timestamptz not null default now(),
    check (intentos_cuenta_total >= intentos_cuenta)
);
insert into parametros_login (id) values (1) on conflict (id) do nothing;

-- Fallos vigentes. Las filas vencidas no cuentan y se borran solas.
create table if not exists intentos_login (
    clave   text primary key,
    tipo    text not null check (tipo in ('clave', '2fa', 'conexion')),
    -- El correo escrito (tipo clave, exista o no) o el id del usuario (2fa).
    cuenta  text,
    -- Nula en la fila que suma todas las conexiones de una cuenta.
    ip      text,
    fallos  integer not null,
    vence   timestamptz not null
);
create index if not exists idx_intentos_login_cuenta on intentos_login (tipo, cuenta);
create index if not exists idx_intentos_login_vence on intentos_login (vence);

-- Enlaces que se le mandan al paciente para ver una receta o una orden de
-- laboratorio sin entrar al portal. Caducan y piden su fecha de nacimiento. Del
-- enlace solo se guarda el hash. intentos: fechas equivocadas seguidas.
create table if not exists documentos_compartidos (
    id           uuid primary key default gen_random_uuid(),
    empresa_id   uuid not null references empresas(id) on delete cascade,
    paciente_id  uuid not null references pacientes(id) on delete cascade,
    receta_id    uuid references recetas(id) on delete cascade,
    orden_id     uuid references ordenes_laboratorio(id) on delete cascade,
    token_hash   text not null unique,
    creado_por   uuid references usuarios(id) on delete set null,
    expira_en    timestamptz not null,
    anulado_en   timestamptz,
    intentos     integer not null default 0,
    aperturas    integer not null default 0,
    abierto_en   timestamptz,
    created_at   timestamptz not null default now(),
    constraint chk_documento_compartido check (num_nonnulls(receta_id, orden_id) = 1)
);
create index if not exists idx_documentos_compartidos_paciente on documentos_compartidos (paciente_id, empresa_id);
create index if not exists idx_documentos_compartidos_receta on documentos_compartidos (receta_id);
create index if not exists idx_documentos_compartidos_orden on documentos_compartidos (orden_id);

-- Enlace con el que el paciente entra a la videollamada de su cita sin cuenta en
-- el portal: solo le pide su fecha de nacimiento. Deja de servir cuando la cita
-- ya no admite video (finalizada, cancelada o pasada). No guarda nada medico, y
-- el token queda legible para poder reenviar siempre el mismo enlace.
-- intentos: fechas equivocadas seguidas.
create table if not exists enlaces_video (
    cita_id     uuid primary key references citas(id) on delete cascade,
    token       text not null unique,
    intentos    integer not null default 0,
    abierto_en  timestamptz,
    created_at  timestamptz not null default now(),
    -- Hora de la cita de la que ya se le recordo al doctor (un aviso por horario).
    recordado_para timestamp
);

-- ---------------------------------------------------------
-- Tabla: visitas_domicilio
-- ---------------------------------------------------------
-- Visita a domicilio: a donde va el doctor (copia, porque las direcciones del
-- paciente se reemplazan al guardar su ficha, y puede ser otro lugar) y el
-- seguimiento de su viaje. El paciente confirma el lugar y sigue el viaje desde un
-- enlace, con su fecha de nacimiento, igual que en enlaces_video.
-- De la ubicacion del doctor solo se guarda la ultima, y se borra al llegar.
create table if not exists visitas_domicilio (
    cita_id          uuid primary key references citas(id) on delete cascade,
    direccion        text,
    latitud          double precision check (latitud between -90 and 90),
    longitud         double precision check (longitud between -180 and 180),
    -- El punto del personal es aproximado hasta que el paciente lo confirma.
    referencias      text,
    confirmada_en    timestamptz,
    token            text not null unique,
    intentos         integer not null default 0,
    abierto_en       timestamptz,
    salida_en        timestamptz,
    llegada_en       timestamptz,
    -- Ya se aviso que esta a punto de llegar.
    cerca_en         timestamptz,
    doctor_latitud   double precision check (doctor_latitud between -90 and 90),
    doctor_longitud  double precision check (doctor_longitud between -180 and 180),
    ubicacion_en     timestamptz,
    -- {km, minutos, aprox, trazo} desde donde estaba en ruta_en.
    ruta             jsonb,
    ruta_en          timestamptz,
    created_at       timestamptz not null default now()
);

-- ---------------------------------------------------------
-- Tablas: paginas_solicitud y solicitudes_cita (migracion 073)
-- ---------------------------------------------------------
-- Citas a distancia que piden personas que todavia no son pacientes.
-- La pagina de cada clinica. Sin fila, o inactiva, no existe para el publico.
create table if not exists paginas_solicitud (
    empresa_id  uuid primary key references empresas(id) on delete cascade,
    codigo      text not null unique,
    activa      boolean not null default false,
    created_at  timestamptz not null default now()
);

create table if not exists solicitudes_cita (
    id                  uuid primary key default gen_random_uuid(),
    empresa_id          uuid not null references empresas(id) on delete cascade,
    nombre              text not null,
    identificacion      text not null,
    fecha_nacimiento    date not null,
    -- Quien la pide, si es para un menor de edad.
    responsable         text,
    telefono            text not null,
    acepta_whatsapp     boolean not null default false,
    email               text not null,
    especialidad_id     uuid references especialidades(id) on delete set null,
    motivo              text not null,
    fecha_preferida     date not null,
    jornada             text not null check (jornada in ('manana', 'tarde', 'cualquiera')),
    -- Por video o a domicilio (migracion 074); a domicilio, con la direccion o zona.
    modalidad           text not null default 'virtual' constraint chk_solicitudes_cita_modalidad check (modalidad in ('virtual', 'domicilio')),
    direccion           text,
    -- Codigo que se le manda al correo: solo su huella.
    codigo_hash         text,
    codigo_vence        timestamptz,
    codigo_enviado_en   timestamptz,
    envios              integer not null default 1,
    intentos            integer not null default 0,
    verificada_en       timestamptz,
    estado              text not null default 'sin_verificar' check (estado in ('sin_verificar', 'pendiente', 'aceptada', 'rechazada')),
    paciente_id         uuid references pacientes(id) on delete set null,
    cita_id             uuid references citas(id) on delete set null,
    motivo_rechazo      text,
    atendida_por        uuid references usuarios(id) on delete set null,
    atendida_en         timestamptz,
    -- Prueba de que acepto la politica de privacidad.
    privacidad_version  text not null,
    ip                  text,
    navegador           text,
    created_at          timestamptz not null default now()
);
create index if not exists idx_solicitudes_cita_empresa on solicitudes_cita (empresa_id, estado, created_at desc);
create index if not exists idx_solicitudes_cita_email on solicitudes_cita (email, created_at desc);

-- ---------------------------------------------------------
-- Trigger generico para actualizar updated_at
-- ---------------------------------------------------------
create or replace function set_updated_at()
returns trigger as $$
begin
    new.updated_at = now();
    return new;
end;
$$ language plpgsql;

do $$
declare
    t text;
begin
    foreach t in array array['empresas','usuarios','roles','usuarios_empresas_rol','especialidades','pacientes','pacientes_empresas','direcciones_paciente','sucursales','contactos_sucursal','aseguradoras','doctores','doctor_especialidades','doctor_horarios','campanas','campana_doctores','citas','historias_clinicas','signos_vitales','recetas','ordenes_laboratorio','sesiones','parametros_logs','textos_legales']
    loop
        execute format('drop trigger if exists trg_set_updated_at on %I', t);
        execute format('create trigger trg_set_updated_at before update on %I for each row execute function set_updated_at()', t);
    end loop;
end;
$$;

-- ---------------------------------------------------------
-- Usuario super-admin inicial (ajustar el hash de password
-- antes de correr esto -- ver database/README o generarlo con
-- bcrypt: node -e "console.log(require('bcryptjs').hashSync('TU_PASSWORD', 10))")
-- ---------------------------------------------------------
-- insert into usuarios (nombre, email, password_hash, es_super_admin)
-- values ('Super Admin', 'admin@clinica.com', '<hash-bcrypt-aqui>', true);
