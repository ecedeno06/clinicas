-- Base para telemedicina: registro de quien consulta una ficha, ficha medica
-- minima (tipo de sangre y medicacion actual) y consentimientos del paciente.
-- Se puede ejecutar mas de una vez: no repone el permiso si se quito.

-- ---------- Ficha medica minima ----------
alter table pacientes add column if not exists tipo_sangre text;
alter table pacientes add column if not exists medicacion_actual text;
alter table pacientes drop constraint if exists pacientes_tipo_sangre_check;
alter table pacientes add constraint pacientes_tipo_sangre_check check (tipo_sangre in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'));

-- ---------- Consultas a fichas ----------
-- Modulo nuevo 'accesos' de utils/permisos.js. Solo la primera vez.
do $$
begin
    if to_regclass('accesos_ficha') is null then
        insert into rol_permisos (rol, modulo, accion) values ('admin', 'accesos', 'ver') on conflict do nothing;
    end if;
end $$;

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

-- ---------- Consentimientos del paciente ----------
alter table textos_legales drop constraint if exists textos_legales_documento_check;
alter table textos_legales add constraint textos_legales_documento_check check (documento in ('privacidad', 'terminos', 'telemedicina', 'grabacion'));

-- Los da y los retira el paciente en su portal. No se borran: son la prueba.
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
