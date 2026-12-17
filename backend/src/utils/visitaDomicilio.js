const { pool } = require('../config/db');
const { nuevoToken, MAX_INTENTOS } = require('./tokenEnlace');
const { metrosEntre, rutaEntre } = require('./rutaMapa');

// Visita a domicilio: a donde va el doctor y, mientras viaja, por donde viene.
// Comparte su ubicacion desde «Voy en camino» hasta «Llegué»; se guarda solo la
// ultima y se borra al llegar.

// Cuanto antes de la cita puede salir (una urgencia, en cualquier momento) y
// hasta cuando sigue viva la visita despues de su hora de fin.
const ANTES_HORAS = 4;
const DESPUES_HORAS = 3;
const CERCA_METROS = 200;
// Cada cuanto se vuelve a pedir la ruta: cada consulta cuenta en la cuota de Google.
const RUTA_CADA_SEG = 120;

const AHORA = "(now() at time zone coalesce(s.zona_horaria, 'America/Panama'))";
// alias c = citas, s = sucursales, vd = visitas_domicilio
const ADMITE_VISITA = `(c.es_domicilio and c.estado in ('pendiente', 'confirmada') and c.fecha + c.hora_fin + interval '${DESPUES_HORAS} hours' > ${AHORA})`;
const PUEDE_SALIR = `(c.es_urgencia or ${AHORA} >= c.fecha + c.hora_inicio - interval '${ANTES_HORAS} hours')`;
const FASE = "(case when vd.llegada_en is not null then 'llego' when vd.salida_en is not null then 'en_camino' when vd.cita_id is not null then 'programada' end)";

// Para los listados (ademas p = pacientes; vd con left join). Sin direccion ni
// ubicacion: esas solo en el detalle de la visita. Sin fecha de nacimiento no hay
// enlace, porque el paciente no podria abrirlo.
const DATOS_VISITA = `${ADMITE_VISITA} as visita_vigente, ${FASE} as visita_fase,
  (case when vd.confirmada_en is not null then 'confirmado' when vd.latitud is not null then 'aproximado' end) as visita_lugar,
  (case when p.fecha_nacimiento is not null then vd.token end) as enlace_visita,
  vd.abierto_en as enlace_visita_abierto, coalesce(vd.intentos >= ${MAX_INTENTOS}, false) as enlace_visita_bloqueado`;

function puntoValido(lat, lng) {
  const ok = typeof lat === 'number' && typeof lng === 'number' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  return ok ? { lat, lng } : null; // NaN no pasa la comparacion
}

// Los dos formatos que entiende el selector de mapa (mapa-selector.component.ts).
function coordenadasDeEnlace(url) {
  const m = /[?&]q=(-?\d+\.?\d*),(-?\d+\.?\d*)/.exec(url || '') || /@(-?\d+\.?\d*),(-?\d+\.?\d*)/.exec(url || '');
  return m ? puntoValido(Number(m[1]), Number(m[2])) : null;
}

// A donde es la visita: { direccion_id } de una direccion del paciente, u otro
// lugar { direccion, lat, lng, autoriza }. Devuelve { error } o { direccion, lat, lng }.
async function resolverLugar(pacienteId, visita) {
  if (visita.direccion_id) {
    const { rows: [d] } = await pool.query(
      'select * from direcciones_paciente where id::text = $1 and paciente_id = $2', [String(visita.direccion_id), pacienteId]
    );
    if (!d) return { error: 'La dirección elegida ya no existe. Vuelve a elegirla.' };
    if (!d.comparte_ubicacion) return { error: 'El paciente no ha autorizado compartir esa dirección con el doctor.' };
    const punto = coordenadasDeEnlace(d.google_maps_url);
    if (!punto) return { error: 'Esa dirección no tiene un punto en el mapa.' };
    return { ...punto, direccion: [d.direccion, d.corregimiento, d.distrito].filter(Boolean).join(', ') || null };
  }
  const punto = puntoValido(visita.lat, visita.lng);
  if (!punto) return { error: 'Elige en el mapa el lugar de la visita.' };
  if (visita.autoriza !== true) return { error: 'Confirma que el paciente autoriza compartir ese lugar con el doctor.' };
  return { ...punto, direccion: String(visita.direccion || '').trim().slice(0, 300) || null };
}

// Toda cita a domicilio tiene su fila, aunque falte el lugar: con el enlace lo
// pone el paciente. Si ya la tiene, conserva el mismo enlace.
const crearVisita = (citaId) => pool.query(
  'insert into visitas_domicilio (cita_id, token) values ($1, $2) on conflict (cita_id) do nothing', [citaId, nuevoToken()]
);

// El punto que pone el personal: el paciente tendra que confirmarlo.
const guardarLugar = (citaId, l) => pool.query(
  `update visitas_domicilio set direccion = $2, latitud = $3, longitud = $4, confirmada_en = null,
     ruta = null, ruta_en = null, cerca_en = null
   where cita_id = $1`,
  [citaId, l.direccion, l.lat, l.lng]
);

// El paciente dice donde esta, o confirma el punto que ya habia. Si lo mueve, la
// direccion escrita ya no describe el punto.
async function confirmarLugar(citaId, punto, referencias) {
  const { rowCount } = await pool.query(
    `update visitas_domicilio set
       direccion = case when latitud = $2::float8 and longitud = $3::float8 then direccion end,
       latitud = $2::float8, longitud = $3::float8, referencias = $4, confirmada_en = now(),
       ruta = null, ruta_en = null, cerca_en = null
     where cita_id = $1 and llegada_en is null`,
    [citaId, punto.lat, punto.lng, String(referencias || '').trim().slice(0, 300) || null]
  );
  return rowCount > 0;
}
const quitarVisita = (citaId) => pool.query('delete from visitas_domicilio where cita_id = $1', [citaId]);

const SIN_UBICACION = 'doctor_latitud = null, doctor_longitud = null, ubicacion_en = null, ruta = null, ruta_en = null';

// Otra fecha es otro viaje. Tambien deshace un «Voy en camino» por error.
const reiniciarViaje = (citaId) => pool.query(
  `update visitas_domicilio set salida_en = null, llegada_en = null, cerca_en = null, ${SIN_UBICACION} where cita_id = $1`, [citaId]
);

// Borra la ubicacion del doctor de los viajes que acabaron sin «Llegué»: la cita
// se finalizo, se cancelo, o hace horas que no se mueve.
const borrarUbicaciones = () => pool.query(
  `update visitas_domicilio vd set ${SIN_UBICACION}
   from citas c
   where c.id = vd.cita_id and vd.ubicacion_en is not null
     and (c.estado not in ('pendiente', 'confirmada') or vd.ubicacion_en < now() - interval '3 hours')`
);

// Lo que se ve en el mapa; null si la cita no es a domicilio.
async function datosVisita(citaId) {
  const { rows: [v] } = await pool.query(
    `select vd.*, ${FASE} as fase, ${ADMITE_VISITA} as vigente, ${PUEDE_SALIR} as puede_salir,
            extract(epoch from now() - vd.ubicacion_en)::int as hace_segundos,
            extract(epoch from now() - vd.ruta_en)::int as ruta_hace
     from visitas_domicilio vd
     join citas c on c.id = vd.cita_id
     join sucursales s on s.id = c.sucursal_id
     where vd.cita_id = $1`,
    [citaId]
  );
  if (!v) return null;
  const viajando = v.vigente && v.fase === 'en_camino' && v.ubicacion_en !== null;
  const ruta = viajando ? v.ruta : null;
  return {
    fase: v.fase,
    vigente: v.vigente,
    puede_salir: v.puede_salir,
    direccion: v.direccion,
    destino: v.latitud === null ? null : { lat: v.latitud, lng: v.longitud },
    referencias: v.referencias,
    confirmada: v.confirmada_en !== null,
    salida_en: v.salida_en,
    llegada_en: v.llegada_en,
    doctor: viajando ? { lat: v.doctor_latitud, lng: v.doctor_longitud } : null,
    hace_segundos: viajando ? v.hace_segundos : null,
    cerca: viajando && v.cerca_en !== null,
    km: ruta?.km ?? null,
    // La ruta se recalcula cada dos minutos: mientras, se descuenta lo que paso.
    minutos: ruta ? Math.max(1, ruta.minutos - Math.floor(v.ruta_hace / 60)) : null,
    aprox: ruta?.aprox ?? false,
    trazo: ruta?.trazo ?? null,
  };
}

// Quien viene, para su etiqueta en el mapa. Aparte de datosVisita porque la foto
// pesa y el mapa pregunta cada pocos segundos: esto se pide una vez.
async function fichaDoctor(citaId) {
  const { rows: [d] } = await pool.query(
    `select d.nombre, nullif(trim(d.telefono), '') as telefono,
            coalesce(nullif(u.avatar, ''), nullif(d.foto, '')) as foto,
            coalesce(
              (select e.nombre from especialidades e where e.id = c.especialidad_id),
              (select string_agg(e.nombre, ', ' order by e.nombre)
               from doctor_especialidades de join especialidades e on e.id = de.especialidad_id
               where de.doctor_id = d.id)
            ) as especialidad
     from visitas_domicilio vd
     join citas c on c.id = vd.cita_id
     join doctores d on d.id = c.doctor_id
     left join usuarios u on u.id = d.usuario_id
     where vd.cita_id = $1`,
    [citaId]
  );
  return d || null;
}

// false si no se puede: aun no es hora, falta el lugar, se cancelo, paso la hora o ya salio.
async function marcarSalida(citaId) {
  const { rowCount } = await pool.query(
    `update visitas_domicilio vd set salida_en = now()
     from citas c join sucursales s on s.id = c.sucursal_id
     where vd.cita_id = $1 and c.id = vd.cita_id and ${ADMITE_VISITA} and ${PUEDE_SALIR} and vd.latitud is not null and vd.salida_en is null`,
    [citaId]
  );
  return rowCount > 0;
}

async function marcarLlegada(citaId) {
  const { rowCount } = await pool.query(
    `update visitas_domicilio set llegada_en = now(), ${SIN_UBICACION}
     where cita_id = $1 and salida_en is not null and llegada_en is null`,
    [citaId]
  );
  return rowCount > 0;
}

// { activa, llegando }: con activa false el telefono deja de enviar; llegando es
// true una sola vez, al entrar en los ultimos metros.
async function guardarUbicacion(citaId, punto) {
  const { rows: [v] } = await pool.query(
    `update visitas_domicilio vd set doctor_latitud = $2, doctor_longitud = $3, ubicacion_en = now()
     from citas c join sucursales s on s.id = c.sucursal_id
     where vd.cita_id = $1 and c.id = vd.cita_id and ${ADMITE_VISITA} and vd.salida_en is not null and vd.llegada_en is null
     returning vd.latitud, vd.longitud`,
    [citaId, punto.lat, punto.lng]
  );
  if (!v) return { activa: false, llegando: false };
  const destino = { lat: v.latitud, lng: v.longitud };

  let llegando = false;
  if (metrosEntre(punto, destino) <= CERCA_METROS) {
    const { rowCount } = await pool.query('update visitas_domicilio set cerca_en = now() where cita_id = $1 and cerca_en is null', [citaId]);
    llegando = rowCount > 0;
  }

  // Se aparta el turno antes de preguntar: dos envios a la vez no gastan dos consultas.
  const { rows: [turno] } = await pool.query(
    `update visitas_domicilio set ruta_en = now()
     where cita_id = $1 and (ruta_en is null or ruta_en < now() - interval '${RUTA_CADA_SEG} seconds')
     returning ruta_en::text as marca`,
    [citaId]
  );
  if (turno) {
    const ruta = await rutaEntre(punto, destino);
    // Si entretanto llego o cambio el lugar, esta ruta ya no vale.
    await pool.query('update visitas_domicilio set ruta = $2 where cita_id = $1 and ruta_en = $3::timestamptz', [citaId, JSON.stringify(ruta), turno.marca]);
  }
  return { activa: true, llegando };
}

module.exports = {
  ADMITE_VISITA, DATOS_VISITA, ANTES_HORAS, puntoValido, resolverLugar, crearVisita, guardarLugar, confirmarLugar, quitarVisita, reiniciarViaje, borrarUbicaciones,
  datosVisita, fichaDoctor, marcarSalida, marcarLlegada, guardarUbicacion,
};
