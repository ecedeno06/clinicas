-- Terminos y condiciones + politica de privacidad (Ley 81 de 2019 de Panama):
-- texto editable con versiones y aceptacion de cada usuario. Logica portada
-- del proyecto ise (alla solo existe la politica). Ver src/utils/textosLegales.js.

-- Un borrador por documento y una fila por version publicada. Mientras no se
-- publique ninguna rige el texto inicial de src/legales/*.html.
create table if not exists textos_legales (
    id             uuid primary key default gen_random_uuid(),
    documento      text not null check (documento in ('privacidad', 'terminos')),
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

drop trigger if exists trg_set_updated_at on textos_legales;
create trigger trg_set_updated_at before update on textos_legales for each row execute function set_updated_at();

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
