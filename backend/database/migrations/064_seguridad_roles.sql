-- Modulo de seguridad: roles configurables, matriz de permisos por modulo,
-- bloqueo de usuarios y verificacion en dos pasos obligatoria.
-- Los permisos iniciales reproducen lo que cada rol ya podia hacer.
-- Se puede ejecutar mas de una vez: no repone permisos que se hayan quitado.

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
    ('recepcionista', 'dashboard', 'ver'),
    ('recepcionista', 'citas', 'ver,crear,editar'),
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

-- El rol ya no es una lista fija: lo valida la tabla roles. En sesiones queda
-- como texto, porque es historial y un rol se puede borrar.
alter table usuarios_empresas_rol drop constraint if exists usuarios_empresas_rol_rol_check;
alter table sesiones drop constraint if exists sesiones_rol_check;
do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'fk_usuarios_empresas_rol_rol') then
        alter table usuarios_empresas_rol add constraint fk_usuarios_empresas_rol_rol foreign key (rol) references roles(codigo);
    end if;
end $$;

-- Bloqueo: bloqueado_en con bloqueado_hasta nulo = hasta que se desbloquee.
alter table usuarios add column if not exists bloqueado_en timestamptz;
alter table usuarios add column if not exists bloqueado_hasta timestamptz;
alter table usuarios add column if not exists exige_2fa boolean not null default false;

create or replace trigger trg_set_updated_at before update on roles for each row execute function set_updated_at();
