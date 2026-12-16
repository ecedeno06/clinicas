-- Limite de intentos fallidos al iniciar sesion: parametros editables y conteo
-- en la base, para que un bloqueo no se pierda al reiniciar el servidor.
-- Aplicar ANTES de subir el codigo: el login consulta estas tablas.

-- Una sola fila. Los edita el super-admin en Intentos de ingreso.
create table if not exists parametros_login (
    id                     smallint primary key default 1 check (id = 1),
    -- Fallos con una cuenta desde una misma conexion.
    intentos_cuenta        integer not null default 5 check (intentos_cuenta between 3 and 20),
    -- Fallos con una cuenta sumando todas las conexiones (ataque repartido).
    intentos_cuenta_total  integer not null default 20 check (intentos_cuenta_total between 5 and 200),
    -- Fallos desde una conexion con cualquier cuenta (una clinica comparte la suya).
    intentos_conexion      integer not null default 30 check (intentos_conexion between 10 and 500),
    espera_minutos         integer not null default 15 check (espera_minutos between 1 and 1440),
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
