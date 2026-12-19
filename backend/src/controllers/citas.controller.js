const { pool } = require('../config/db');
const { registrarEventosCita, primerEventoLog } = require('../utils/citaLog');
const { resolverSucursal } = require('../utils/sucursales');
const { hayChoqueCampanaParaCita } = require('../utils/choqueCampana');
const { enviarCorreo } = require('../utils/correo');
const { formatearFechaLarga, formatoAmPm } = require('../utils/formatoFecha');
const { esFechaHoraPasada } = require('../utils/zonaHoraria');
const { atiendeEnHorario } = require('../utils/horarioDoctor');
const { VIDEO_VIGENTE, ENLACE_VIDEO, crearEnlaceVideo, motivoSinVideo } = require('../utils/videollamada');
const { DATOS_VISITA, resolverLugar, crearVisita, guardarLugar, quitarVisita, reiniciarViaje, borrarUbicaciones } = require('../utils/visitaDomicilio');
const { marcarAceptada } = require('../utils/solicitudesCita');
const { leerPrecio, tarifaDoctor, formatoPrecio } = require('../utils/tarifas');
const { datosCita, notificarCita, tipoPorCambio } = require('../utils/notificaciones');

// Resuelve el doctor_id vinculado a la cuenta logueada (si es una cuenta de
// doctor con acceso al sistema, ver doctores.usuario_id) -- null si no
// aplica. Mismo criterio que doctorHorarios.controller.js#miDoctorId.
async function miDoctorId(usuarioId) {
  const { rows } = await pool.query('select id from doctores where usuario_id = $1', [usuarioId]);
  return rows[0]?.id || null;
}

// Select con todo lo que necesitan la respuesta de crear() (para que el
// frontend pueda abrir WhatsApp automaticamente con los datos correctos,
// igual que en el listado) y el correo de confirmacion -- una sola
// consulta, sin duplicar el join.
const SELECT_CITA_DETALLE = `
  select c.*, p.nombre as paciente_nombre, p.telefono as paciente_telefono,
         p.acepta_whatsapp as paciente_acepta_whatsapp, p.email as paciente_email,
         d.nombre as doctor_nombre,
         coalesce(
           (select esp.nombre from especialidades esp where esp.id = c.especialidad_id),
           (select string_agg(esp2.nombre, ', ' order by esp2.nombre)
            from doctor_especialidades de2 join especialidades esp2 on esp2.id = de2.especialidad_id
            where de2.doctor_id = d.id)
         ) as especialidad_nombre,
         s.nombre as sucursal_nombre, s.direccion as sucursal_direccion, s.google_maps_url as sucursal_google_maps_url,
         s.telefono as sucursal_telefono, s.acepta_whatsapp as sucursal_acepta_whatsapp,
         s.hora_apertura as sucursal_hora_apertura, s.hora_cierre as sucursal_hora_cierre,
         e.nombre as empresa_nombre, ${ENLACE_VIDEO}, ${DATOS_VISITA}
  from citas c
  join pacientes p on p.id = c.paciente_id
  join doctores d on d.id = c.doctor_id
  join sucursales s on s.id = c.sucursal_id
  join empresas e on e.id = c.empresa_id
  left join enlaces_video ev on ev.cita_id = c.id
  left join visitas_domicilio vd on vd.cita_id = c.id
  where c.id = $1
`;

// El paciente entra a la videollamada con su fecha de nacimiento.
async function motivoPacienteSinVideo(pacienteId) {
  const { rows: [p] } = await pool.query('select fecha_nacimiento from pacientes where id = $1', [pacienteId]);
  return p?.fecha_nacimiento ? null : 'El paciente no tiene fecha de nacimiento registrada, y la necesita para entrar a la videollamada. Agrégala en su ficha.';
}

// Envia el correo de confirmacion de una cita recien creada, si el
// paciente tiene email registrado. Nunca bloquea ni rompe la creacion de
// la cita: se dispara en segundo plano y cualquier error solo se loguea
// (mismo criterio que el correo de recuperacion de contrasena).
// Con `antes` (la fecha y hora anteriores) avisa de que la cita se movio.
async function enviarCorreoConfirmacionCita(info, antes = null) {
  if (!info.paciente_email) return;
  const web = process.env.CORS_ORIGIN || 'http://localhost:4201';

  // antes.doctor_anterior: la cita paso a otro doctor (con o sin otra hora).
  const otroDoctor = antes?.doctor_anterior;
  const otraHora = !!antes && (antes.cambio_horario ?? true);
  const cambio = otroDoctor ? (otraHora ? 'de doctor y de fecha u hora' : 'de doctor') : 'de fecha u hora';
  const lineas = [
    antes
      ? `Hola ${info.paciente_nombre}, tu cita en ${info.empresa_nombre} cambió ${cambio}. Estos son los nuevos datos:`
      : `Hola ${info.paciente_nombre}, te confirmamos los datos de tu cita en ${info.empresa_nombre}:`,
    '',
    `Fecha: ${formatearFechaLarga(info.fecha)}`,
    `Hora: ${formatoAmPm(info.hora_inicio)} - ${formatoAmPm(info.hora_fin)}`,
    `Doctor: ${info.doctor_nombre}${info.especialidad_nombre ? ' (' + info.especialidad_nombre + ')' : ''}`,
    ...(info.precio != null ? [`Tarifa de la consulta: ${formatoPrecio(info.precio)}`] : []),
    info.es_virtual
      ? `Consulta a distancia, por video. Entra aquí, ${info.es_urgencia ? 'ya está abierta,' : 'desde 15 minutos antes,'} con tu fecha de nacimiento: ${web}/v/${info.enlace_video}`
      : info.es_domicilio
      ? `Visita a domicilio: el doctor va a donde estás.${info.enlace_visita ? ` Confirma el lugar y mira ese día por dónde viene, con tu fecha de nacimiento: ${web}/m/${info.enlace_visita}` : ''}`
      : `Sucursal: ${info.sucursal_nombre}${info.sucursal_direccion ? ' - ' + info.sucursal_direccion : ''}`,
  ];
  if (otraHora) lineas.push(`Antes era: ${formatearFechaLarga(antes.fecha)}, ${formatoAmPm(antes.hora_inicio)} (esa hora ya no es válida)`);
  if (otroDoctor) lineas.push(`Antes era con: ${otroDoctor}`);
  if (info.sucursal_telefono) {
    lineas.push(`Telefono: ${info.sucursal_telefono}${info.sucursal_acepta_whatsapp ? ' (WhatsApp)' : ''}`);
  }
  if (info.sucursal_google_maps_url && !info.es_virtual && !info.es_domicilio) {
    lineas.push('', `Ubicacion (Google Maps): ${info.sucursal_google_maps_url}`);
  }
  const texto = lineas.join('\n');
  const html = lineas.map((l) => (l ? `<p>${l}</p>` : '')).join('');

  await enviarCorreo({ destinatario: info.paciente_email, asunto: `${!antes ? 'Confirmacion de tu cita' : otraHora ? 'Nueva fecha de tu cita' : 'Cambio de doctor en tu cita'} - ${info.empresa_nombre}`, texto, html });
}

// GET /api/citas?doctor_id=&paciente_id=&estado=&desde=&hasta=&sucursal_id=&campana_id=
async function listar(req, res, next) {
  try {
    const { paciente_id, estado, desde, hasta, sucursal_id, campana_id } = req.query;
    let { doctor_id } = req.query;
    // Un doctor solo recibe sus citas, pida lo que pida. Sin ficha enlazada a su
    // cuenta no se sabe cuales son: ninguna.
    if (req.usuario.rol === 'doctor') {
      doctor_id = await miDoctorId(req.usuario.id);
      if (!doctor_id) return res.json([]);
    }
    const condiciones = ['c.empresa_id = $1'];
    const valores = [req.empresaId];

    if (doctor_id) { valores.push(doctor_id); condiciones.push(`c.doctor_id = $${valores.length}`); }
    if (paciente_id) { valores.push(paciente_id); condiciones.push(`c.paciente_id = $${valores.length}`); }
    if (estado) { valores.push(estado); condiciones.push(`c.estado = $${valores.length}`); }
    if (desde) { valores.push(desde); condiciones.push(`c.fecha >= $${valores.length}`); }
    if (hasta) { valores.push(hasta); condiciones.push(`c.fecha <= $${valores.length}`); }
    if (sucursal_id) { valores.push(sucursal_id); condiciones.push(`c.sucursal_id = $${valores.length}`); }
    if (campana_id) { valores.push(campana_id); condiciones.push(`c.campana_id = $${valores.length}`); }

    const where = `where ${condiciones.join(' and ')}`;

    const { rows } = await pool.query(
      `select c.*, p.nombre as paciente_nombre, p.telefono as paciente_telefono, p.acepta_whatsapp as paciente_acepta_whatsapp,
              p.foto as paciente_foto, p.identificacion as paciente_identificacion,
              d.nombre as doctor_nombre,
              coalesce(
                (select esp.nombre from especialidades esp where esp.id = c.especialidad_id),
                (select string_agg(esp2.nombre, ', ' order by esp2.nombre)
                 from doctor_especialidades de2 join especialidades esp2 on esp2.id = de2.especialidad_id
                 where de2.doctor_id = d.id)
              ) as especialidad_nombre,
              s.nombre as sucursal_nombre, s.direccion as sucursal_direccion, s.google_maps_url as sucursal_google_maps_url,
              s.telefono as sucursal_telefono, s.acepta_whatsapp as sucursal_acepta_whatsapp,
              s.hora_apertura as sucursal_hora_apertura, s.hora_cierre as sucursal_hora_cierre,
              camp.nombre as campana_nombre,
              (hc.id is not null) as tiene_historia,
              (sv.id is not null) as tiene_signos_vitales,
              exists(select 1 from recetas r where r.cita_id = c.id) as tiene_receta,
              exists(select 1 from ordenes_laboratorio ol where ol.cita_id = c.id) as tiene_laboratorio,
              (case
                when exists(select 1 from ordenes_laboratorio ol where ol.cita_id = c.id and ol.estado = 'pendiente') then 'pendiente'
                when exists(select 1 from ordenes_laboratorio ol where ol.cita_id = c.id and ol.estado = 'completada') then 'completada'
                when exists(select 1 from ordenes_laboratorio ol where ol.cita_id = c.id and ol.estado = 'cancelada') then 'cancelada'
              end) as estado_laboratorio,
              (case when p.fecha_nacimiento is not null then date_part('year', age(c.fecha, p.fecha_nacimiento))::int end) as paciente_edad,
              to_char(p.fecha_nacimiento, 'MM-DD') as paciente_cumple,
              ${VIDEO_VIGENTE}, ${ENLACE_VIDEO}, ${DATOS_VISITA},
              (c.estado = 'pendiente' and (c.fecha + c.hora_fin) < (now() at time zone coalesce(s.zona_horaria, 'America/Panama'))) as vencida
       from citas c
       join pacientes p on p.id = c.paciente_id
       join doctores d on d.id = c.doctor_id
       join sucursales s on s.id = c.sucursal_id
       left join campanas camp on camp.id = c.campana_id
       left join historias_clinicas hc on hc.cita_id = c.id
       left join signos_vitales sv on sv.cita_id = c.id
       left join enlaces_video ev on ev.cita_id = c.id
       left join visitas_domicilio vd on vd.cita_id = c.id
       ${where}
       order by c.fecha desc, c.hora_inicio desc`,
      valores
    );
    res.json(rows);
  } catch (err) { next(err); }
}

async function obtener(req, res, next) {
  try {
    const { rows } = await pool.query(
      `select c.*, p.nombre as paciente_nombre, p.telefono as paciente_telefono, p.acepta_whatsapp as paciente_acepta_whatsapp,
              d.nombre as doctor_nombre,
              coalesce(
                (select esp.nombre from especialidades esp where esp.id = c.especialidad_id),
                (select string_agg(esp2.nombre, ', ' order by esp2.nombre)
                 from doctor_especialidades de2 join especialidades esp2 on esp2.id = de2.especialidad_id
                 where de2.doctor_id = d.id)
              ) as especialidad_nombre,
              s.nombre as sucursal_nombre, s.direccion as sucursal_direccion, s.google_maps_url as sucursal_google_maps_url,
              s.telefono as sucursal_telefono, s.acepta_whatsapp as sucursal_acepta_whatsapp,
              s.hora_apertura as sucursal_hora_apertura, s.hora_cierre as sucursal_hora_cierre,
              camp.nombre as campana_nombre,
              (c.estado = 'pendiente' and (c.fecha + c.hora_fin) < (now() at time zone coalesce(s.zona_horaria, 'America/Panama'))) as vencida
       from citas c
       join pacientes p on p.id = c.paciente_id
       join doctores d on d.id = c.doctor_id
       join sucursales s on s.id = c.sucursal_id
       left join campanas camp on camp.id = c.campana_id
       where c.id = $1 and c.empresa_id = $2`,
      [req.params.id, req.empresaId]
    );
    const ajena = req.usuario.rol === 'doctor' && rows[0] && rows[0].doctor_id !== await miDoctorId(req.usuario.id);
    if (!rows[0] || ajena) return res.status(404).json({ mensaje: 'Cita no encontrada' });
    res.json(rows[0]);
  } catch (err) { next(err); }
}

// Confirma que el doctor no tenga otra cita (no cancelada) que se cruce
// con el horario indicado, en esa misma fecha. excluirCitaId se usa al
// editar una cita para no chocar contra si misma.
// El doctor es una entidad global (puede atender en varias clinicas de
// la red): el choque se revisa sin importar la clinica, para que no
// quede doblemente agendado a la misma hora en dos clinicas distintas
// -- mismo criterio que ya usa disponibilidad() en
// doctorHorarios.controller.js.
async function hayChoqueDeHorario({ doctorId, fecha, horaInicio, horaFin, excluirCitaId }) {
  const valores = [doctorId, fecha, horaInicio, horaFin];
  let exclusion = '';
  if (excluirCitaId) {
    valores.push(excluirCitaId);
    exclusion = `and id <> $${valores.length}`;
  }
  const { rows } = await pool.query(
    `select 1 from citas
     where doctor_id = $1 and fecha = $2
       and estado <> 'cancelada'
       and hora_inicio < $4 and hora_fin > $3
       ${exclusion}
     limit 1`,
    valores
  );
  return !!rows[0];
}

const MENSAJE_FUERA_DE_HORARIO = 'El doctor no atiende a esa hora en esa sucursal, según su horario.';
const MENSAJE_YA_PASO = 'No se puede agendar una cita en una fecha u hora que ya pasó.';

// Contra la hora de la SUCURSAL, no la del servidor (en produccion, UTC). Una
// urgencia empieza «ahora» y se guarda minutos despues: vale hasta que termina.
async function yaPaso({ sucursalId, fecha, horaInicio, horaFin, urgencia }) {
  const { rows } = await pool.query('select zona_horaria from sucursales where id = $1', [sucursalId]);
  return esFechaHoraPasada(fecha.substring(0, 10), (urgencia ? horaFin : horaInicio).substring(0, 5), rows[0]?.zona_horaria);
}

// Con estos estados el paciente ya quedo libre, aunque la hora no haya pasado:
// tras una consulta que termino antes le puede surgir una urgencia.
const CITA_TERMINADA = ['cancelada', 'atendida', 'no_asistio'];

// Confirma que el paciente no tenga otra cita sin terminar que se cruce
// con el horario indicado, sin importar la sucursal ni el doctor -- un
// paciente no puede estar en dos citas al mismo tiempo, aunque sean con
// doctores distintos en sucursales distintas. El chequeo es por
// superposicion de horario, no por "mismo dia": el mismo paciente si puede
// tener citas distintas el mismo dia en sucursales distintas, siempre que
// no se crucen en el tiempo. Ver DISENO-ZONA-HORARIA-SUCURSALES.md 4.1.a.
async function hayChoqueDePaciente({ empresaId, pacienteId, fecha, horaInicio, horaFin, excluirCitaId }) {
  const valores = [pacienteId, fecha, horaInicio, horaFin, empresaId];
  let exclusion = '';
  if (excluirCitaId) {
    valores.push(excluirCitaId);
    exclusion = `and id <> $${valores.length}`;
  }
  const { rows } = await pool.query(
    `select 1 from citas
     where paciente_id = $1 and fecha = $2 and empresa_id = $5
       and estado not in ('${CITA_TERMINADA.join("','")}')
       and hora_inicio < $4 and hora_fin > $3
       ${exclusion}
     limit 1`,
    valores
  );
  return !!rows[0];
}

// POST /api/citas
async function crear(req, res, next) {
  try {
    const { paciente_id, fecha, hora_inicio, hora_fin, motivo, observaciones, estado, sucursal_id, campana_id, especialidad_id, es_domicilio, es_urgencia, es_virtual, visita, solicitud_id } = req.body;
    let { doctor_id } = req.body;

    // Un doctor solo puede crear citas para SI MISMO -- se ignora
    // cualquier doctor_id que venga en el body y se fuerza al propio,
    // igual que ya hace actualizar() al editar (ver miDoctorId()).
    if (req.usuario.rol === 'doctor') {
      const propioId = await miDoctorId(req.usuario.id);
      if (!propioId) return res.status(403).json({ mensaje: 'Tu cuenta no esta vinculada a un doctor.' });
      doctor_id = propioId;
    }

    if (!paciente_id || !doctor_id || !fecha || !hora_inicio || !hora_fin) {
      return res.status(400).json({ mensaje: 'paciente, doctor, fecha y horario son requeridos' });
    }
    if (hora_fin <= hora_inicio) {
      return res.status(400).json({ mensaje: 'La hora de fin debe ser posterior a la hora de inicio.' });
    }

    if (es_virtual) {
      if (es_domicilio) return res.status(400).json({ mensaje: 'Una cita a distancia no puede ser también a domicilio.' });
      const motivoVideo = await motivoSinVideo();
      if (motivoVideo) return res.status(400).json({ mensaje: `No se pueden dar citas a distancia. ${motivoVideo}` });
    }

    const paciente = await pool.query('select 1 from pacientes_empresas where paciente_id = $1 and empresa_id = $2', [paciente_id, req.empresaId]);
    if (!paciente.rows[0]) return res.status(400).json({ mensaje: 'El paciente indicado no pertenece a esta clinica' });
    const sinVideo = es_virtual && await motivoPacienteSinVideo(paciente_id);
    if (sinVideo) return res.status(400).json({ mensaje: sinVideo });

    // Viene de una solicitud de la pagina publica, ya con su ficha.
    if (solicitud_id) {
      const { rows } = await pool.query("select 1 from solicitudes_cita where id::text = $1 and empresa_id = $2 and paciente_id = $3 and estado = 'pendiente'", [String(solicitud_id), req.empresaId, paciente_id]);
      if (!rows[0]) return res.status(409).json({ mensaje: 'Esta solicitud ya fue atendida, o la cita es para otro paciente.' });
    }

    // Sin tarifa escrita se usa la del doctor para esa modalidad (las campanas no la toman).
    const { valor: precioPedido, error: errorPrecio } = leerPrecio(req.body.precio);
    if (errorPrecio) return res.status(400).json({ mensaje: errorPrecio });
    const precio = precioPedido !== undefined ? precioPedido : campana_id ? null : await tarifaDoctor(req.empresaId, doctor_id, { es_virtual, es_domicilio });
    if (solicitud_id && precio == null) return res.status(400).json({ mensaje: 'Escribe la tarifa de la consulta: la persona debe conocerla antes de la cita.' });

    const lugar = es_domicilio && visita ? await resolverLugar(paciente_id, visita) : null;
    if (lugar?.error) return res.status(400).json({ mensaje: lugar.error });

    const doctor = await pool.query('select 1 from doctores_empresas where doctor_id = $1 and empresa_id = $2', [doctor_id, req.empresaId]);
    if (!doctor.rows[0]) return res.status(400).json({ mensaje: 'El doctor indicado no pertenece a esta clinica' });

    // La especialidad elegida al agendar debe ser una que el doctor
    // realmente ejerza (el frontend ya filtra el selector por esto, pero
    // se valida tambien en el servidor -- ver doctor_especialidades,
    // ahora un listado global del doctor sin importar la clinica).
    if (especialidad_id) {
      const tieneEspecialidad = await pool.query(
        'select 1 from doctor_especialidades where doctor_id = $1 and especialidad_id = $2',
        [doctor_id, especialidad_id]
      );
      if (!tieneEspecialidad.rows[0]) {
        return res.status(400).json({ mensaje: 'El doctor indicado no tiene esa especialidad.' });
      }
    }

    // Una urgencia puede asignar cualquier doctor sin que sus compromisos
    // de horario lo bloqueen -- solo se salta lo que depende del horario
    // DEL DOCTOR (otra cita suya, un compromiso de campana confirmado);
    // el choque contra otra cita del PACIENTE se sigue validando siempre.
    if (!es_urgencia) {
      const choqueDoctor = await hayChoqueDeHorario({ doctorId: doctor_id, fecha, horaInicio: hora_inicio, horaFin: hora_fin });
      if (choqueDoctor) {
        return res.status(409).json({ mensaje: 'El doctor ya tiene una cita agendada que se cruza con ese horario.' });
      }

      // El doctor no puede tener un compromiso de campana confirmado que se
      // cruce con este horario (si esta cita es en si de una campana, no
      // choca contra el compromiso de esa misma campana). Ver
      // DISENO-CAMPANAS-MEDICAS.md seccion 9.
      const choqueCampana = await hayChoqueCampanaParaCita({ doctorId: doctor_id, fecha, horaInicio: hora_inicio, horaFin: hora_fin, excluirCampanaId: campana_id || null });
      if (choqueCampana) {
        return res.status(409).json({ mensaje: 'El doctor tiene un compromiso de campana confirmado que se cruza con ese horario.' });
      }
    }

    const choquePaciente = await hayChoqueDePaciente({ empresaId: req.empresaId, pacienteId: paciente_id, fecha, horaInicio: hora_inicio, horaFin: hora_fin });
    if (choquePaciente) {
      return res.status(409).json({ mensaje: 'El paciente ya tiene otra cita agendada que se cruza con ese horario.' });
    }

    const sucursalId = await resolverSucursal(sucursal_id, req.empresaId);
    if (!sucursalId) return res.status(400).json({ mensaje: 'La sucursal indicada no existe o no pertenece a esta clinica.' });

    if (await yaPaso({ sucursalId, fecha, horaInicio: hora_inicio, horaFin: hora_fin, urgencia: es_urgencia })) {
      return res.status(400).json({ mensaje: MENSAJE_YA_PASO });
    }
    // Ni la urgencia ni la campana dependen del horario semanal del doctor.
    if (!es_urgencia && !campana_id
      && !(await atiendeEnHorario({ doctorId: doctor_id, sucursalId, fecha, horaInicio: hora_inicio, horaFin: hora_fin }))) {
      return res.status(400).json({ mensaje: MENSAJE_FUERA_DE_HORARIO });
    }

    // Una cita de campana sigue siendo una cita normal (mismo insert de
    // siempre) -- solo se valida que la campana este aprobada o en_curso
    // (permite pre-agendar antes del dia del evento, una vez aprobada) y
    // que el doctor este invitado a ella (invitado o confirmado, no
    // rechazado), para no dejar agendar a nombre de una campana a un
    // doctor que nunca fue convocado. Ver DISENO-CAMPANAS-MEDICAS.md
    // secciones 6 y 9.
    if (campana_id) {
      const campana = await pool.query(
        'select estado, hora_inicio, hora_fin from campanas where id = $1 and empresa_id = $2',
        [campana_id, req.empresaId]
      );
      if (!campana.rows[0]) return res.status(400).json({ mensaje: 'La campana indicada no existe o no pertenece a esta clinica.' });
      if (!['aprobada', 'en_curso'].includes(campana.rows[0].estado)) {
        return res.status(400).json({ mensaje: 'Solo se pueden crear citas para una campana aprobada o en curso.' });
      }

      // El horario de la cita no puede salirse del horario declarado de la
      // campana (si no declaro horario, no hay restriccion -- ver
      // campanas.controller.js, hora_inicio/hora_fin son opcionales).
      const { hora_inicio: campanaHoraInicio, hora_fin: campanaHoraFin } = campana.rows[0];
      if (campanaHoraInicio && campanaHoraFin) {
        if (hora_inicio < campanaHoraInicio.substring(0, 5) || hora_fin > campanaHoraFin.substring(0, 5)) {
          return res.status(400).json({
            mensaje: `El horario de la cita debe estar dentro del horario de la campana (${campanaHoraInicio.substring(0, 5)} - ${campanaHoraFin.substring(0, 5)}).`,
          });
        }
      }

      const invitado = await pool.query(
        `select 1 from campana_doctores where campana_id = $1 and doctor_id = $2 and estado <> 'rechazado'`,
        [campana_id, doctor_id]
      );
      if (!invitado.rows[0]) {
        return res.status(400).json({ mensaje: 'El doctor no esta invitado a esta campana.' });
      }
    }

    const log = primerEventoLog(req.usuario?.nombre, 'Cita creada');
    const { rows } = await pool.query(
      `insert into citas (empresa_id, sucursal_id, paciente_id, doctor_id, campana_id, especialidad_id, es_domicilio, es_urgencia, fecha, hora_inicio, hora_fin, motivo, observaciones, estado, log, es_virtual, precio)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, coalesce($14, 'pendiente'), $15::jsonb, $16, $17) returning *`,
      [req.empresaId, sucursalId, paciente_id, doctor_id, campana_id || null, especialidad_id || null, !!es_domicilio, !!es_urgencia, fecha, hora_inicio, hora_fin, motivo, observaciones, estado, log, !!es_virtual, precio]
    );

    if (es_virtual) await crearEnlaceVideo(rows[0].id);
    if (es_domicilio) await crearVisita(rows[0].id);
    if (lugar) await guardarLugar(rows[0].id, lugar);
    if (solicitud_id) await marcarAceptada(solicitud_id, rows[0].id, req.usuario.id);

    const { rows: detalle } = await pool.query(SELECT_CITA_DETALLE, [rows[0].id]);
    const citaCreada = detalle[0];
    enviarCorreoConfirmacionCita(citaCreada).catch((err) => console.error('Error enviando correo de confirmacion de cita:', err.message));
    notificarCita(citaCreada.es_urgencia ? 'cita_urgente' : 'cita_creada', citaCreada.id, req.usuario);

    res.status(201).json(citaCreada);
  } catch (err) { next(err); }
}

// PUT /api/citas/:id
async function actualizar(req, res, next) {
  try {
    const { fecha, hora_inicio, hora_fin, estado, motivo, observaciones, sucursal_id, es_domicilio, es_urgencia, es_virtual, visita, doctor_id } = req.body;
    const { valor: precioNuevo, error: errorPrecio } = leerPrecio(req.body.precio);
    if (errorPrecio) return res.status(400).json({ mensaje: errorPrecio });

    const actual = await pool.query('select * from citas where id = $1 and empresa_id = $2', [req.params.id, req.empresaId]);
    if (!actual.rows[0]) return res.status(404).json({ mensaje: 'Cita no encontrada' });
    const cita = actual.rows[0];

    // Un doctor solo puede editar/actualizar SUS PROPIAS citas -- nunca
    // las de otro doctor de la misma clinica.
    if (req.usuario.rol === 'doctor') {
      const propioId = await miDoctorId(req.usuario.id);
      if (propioId !== cita.doctor_id) {
        return res.status(403).json({ mensaje: 'Solo puedes editar tus propias citas.' });
      }
    }

    // Pasar la cita a otro doctor: solo recepcion/administracion, y solo una cita que
    // todavia no se atiende. Lo que ya se registro en ella (historia, receta,
    // laboratorio) es del doctor que la tenia.
    let doctorNuevo = null;
    if (doctor_id && doctor_id !== cita.doctor_id) {
      if (req.usuario.rol === 'doctor') {
        return res.status(403).json({ mensaje: 'Un doctor no puede pasar sus citas a otro doctor.' });
      }
      if (!['pendiente', 'reagendar'].includes(cita.estado) || cita.campana_id) {
        return res.status(409).json({ mensaje: 'Solo se puede pasar a otro doctor una cita pendiente o por reagendar, que no sea de una campaña.' });
      }
      const { rowCount: suyo } = await pool.query('select 1 from doctores_empresas where doctor_id = $1 and empresa_id = $2', [doctor_id, req.empresaId]);
      if (!suyo) return res.status(400).json({ mensaje: 'El doctor indicado no pertenece a esta clinica.' });
      const { rows: [reg] } = await pool.query(
        `select exists(select 1 from historias_clinicas where cita_id = $1)
              or exists(select 1 from recetas where cita_id = $1)
              or exists(select 1 from ordenes_laboratorio where cita_id = $1) as tiene`, [cita.id]);
      if (reg.tiene) {
        return res.status(409).json({ mensaje: 'Esta cita ya tiene historia clínica, receta o laboratorio: no se puede pasar a otro doctor.' });
      }
      doctorNuevo = doctor_id;
    }
    const doctorEfectivo = doctorNuevo || cita.doctor_id;

    const nuevaFecha = fecha || cita.fecha;
    const nuevaHoraInicio = hora_inicio || cita.hora_inicio;
    const nuevaHoraFin = hora_fin || cita.hora_fin;
    if (nuevaHoraFin <= nuevaHoraInicio) {
      return res.status(400).json({ mensaje: 'La hora de fin debe ser posterior a la hora de inicio.' });
    }

    // Urgencia efectiva para esta edicion: el valor nuevo si se esta
    // corrigiendo ahora mismo (y la cita sigue pendiente), si no el que ya
    // tenia guardado. Igual que en crear(), una urgencia salta los choques
    // que dependen del horario DEL DOCTOR, pero no el del paciente.
    const urgenciaEfectiva = es_urgencia !== undefined && cita.estado === 'pendiente' ? es_urgencia : cita.es_urgencia;

    // El formulario siempre reenvia la hora: corregir una cita ya terminada no
    // debe chocar con la que se agendo despues en ese mismo horario.
    if ((fecha || hora_inicio || hora_fin || doctorNuevo) && !CITA_TERMINADA.includes(estado || cita.estado)) {
      if (!urgenciaEfectiva) {
        const choqueDoctor = await hayChoqueDeHorario({
          doctorId: doctorEfectivo, fecha: nuevaFecha,
          horaInicio: nuevaHoraInicio, horaFin: nuevaHoraFin, excluirCitaId: cita.id,
        });
        if (choqueDoctor) {
          return res.status(409).json({ mensaje: 'El doctor ya tiene una cita agendada que se cruza con ese horario.' });
        }

        const choqueCampana = await hayChoqueCampanaParaCita({
          doctorId: doctorEfectivo, fecha: nuevaFecha, horaInicio: nuevaHoraInicio, horaFin: nuevaHoraFin,
          excluirCampanaId: cita.campana_id,
        });
        if (choqueCampana) {
          return res.status(409).json({ mensaje: 'El doctor tiene un compromiso de campana confirmado que se cruza con ese horario.' });
        }
      }

      const choquePaciente = await hayChoqueDePaciente({
        empresaId: req.empresaId, pacienteId: cita.paciente_id, fecha: nuevaFecha,
        horaInicio: nuevaHoraInicio, horaFin: nuevaHoraFin, excluirCitaId: cita.id,
      });
      if (choquePaciente) {
        return res.status(409).json({ mensaje: 'El paciente ya tiene otra cita agendada que se cruza con ese horario.' });
      }
    }

    // Un doctor no puede cambiar la sucursal de su cita (el formulario ya
    // la deja bloqueada, esto es la validacion real en el servidor), salvo
    // al reagendarla: si su bloque paso a otra sucursal, es la unica salida.
    // La regla del horario de abajo comprueba que atienda alli a esa hora.
    let sucursalId = null;
    if (sucursal_id && (req.usuario.rol !== 'doctor' || cita.estado === 'reagendar')) {
      sucursalId = await resolverSucursal(sucursal_id, req.empresaId);
      if (!sucursalId) return res.status(400).json({ mensaje: 'La sucursal indicada no existe o no pertenece a esta clinica.' });
    }

    // El formulario de edicion siempre reenvia el estado con el que cargo
    // (incluyendo 'reagendar'), aunque el usuario solo haya venido a
    // cambiarle la fecha/hora. Si de verdad le da una fecha u horario
    // nuevo y no eligio explicitamente otro estado, se considera
    // reagendada y vuelve sola a 'pendiente' -- si el usuario si eligio
    // otro estado (confirmada, cancelada, etc.) se respeta tal cual.
    let nuevoEstado = estado;
    const fechaCambio = fecha && fecha !== fechaComoTexto(cita.fecha);
    const horaCambio =
      (hora_inicio && hora_inicio.substring(0, 5) !== cita.hora_inicio.substring(0, 5)) ||
      (hora_fin && hora_fin.substring(0, 5) !== cita.hora_fin.substring(0, 5));
    if (cita.estado === 'reagendar' && estado === 'reagendar' && (fechaCambio || horaCambio)) {
      nuevoEstado = 'pendiente';
    }

    // Mover una cita tampoco puede dejarla en el pasado. Si no se mueve (solo se
    // cambia el estado o el motivo), o ya termino y se corrige el registro, si.
    const terminada = CITA_TERMINADA.includes(nuevoEstado || cita.estado);
    const inicioCambio = fechaCambio || (hora_inicio && hora_inicio.substring(0, 5) !== cita.hora_inicio.substring(0, 5));
    if ((inicioCambio || doctorNuevo) && !terminada
      && await yaPaso({
        sucursalId: sucursalId || cita.sucursal_id, fecha: fecha || fechaComoTexto(cita.fecha),
        horaInicio: nuevaHoraInicio, horaFin: nuevaHoraFin, urgencia: urgenciaEfectiva,
      })) {
      return res.status(400).json({ mensaje: MENSAJE_YA_PASO });
    }
    const sucursalCambio = sucursalId && sucursalId !== cita.sucursal_id;
    if ((fechaCambio || horaCambio || sucursalCambio || doctorNuevo) && !terminada && !urgenciaEfectiva && !cita.campana_id
      && !(await atiendeEnHorario({
        doctorId: doctorEfectivo, sucursalId: sucursalId || cita.sucursal_id,
        fecha: fecha || fechaComoTexto(cita.fecha), horaInicio: nuevaHoraInicio, horaFin: nuevaHoraFin,
      }))) {
      return res.status(400).json({ mensaje: MENSAJE_FUERA_DE_HORARIO });
    }

    // Visita a domicilio, urgencia y a distancia solo se pueden corregir mientras la
    // cita sigue pendiente -- una vez confirmada/atendida/cancelada/etc.
    // quedan fijas (evita cambiar retroactivamente algo que ya paso).
    const esDomicilioNuevo = es_domicilio !== undefined && cita.estado === 'pendiente' ? es_domicilio : null;
    const esUrgenciaNuevo = es_urgencia !== undefined && cita.estado === 'pendiente' ? es_urgencia : null;
    const esVirtualNuevo = es_virtual !== undefined && cita.estado === 'pendiente' ? es_virtual : null;
    if ((esVirtualNuevo ?? cita.es_virtual) && (esDomicilioNuevo ?? cita.es_domicilio)) {
      return res.status(400).json({ mensaje: 'Una cita a distancia no puede ser también a domicilio.' });
    }
    if (esVirtualNuevo && !cita.es_virtual) {
      const motivoVideo = await motivoSinVideo();
      if (motivoVideo) return res.status(400).json({ mensaje: `No se pueden dar citas a distancia. ${motivoVideo}` });
      const sinVideo = await motivoPacienteSinVideo(cita.paciente_id);
      if (sinVideo) return res.status(400).json({ mensaje: sinVideo });
    }

    // El lugar se puede corregir aunque la cita ya este confirmada.
    const esDomicilio = esDomicilioNuevo ?? cita.es_domicilio;
    const lugar = esDomicilio && visita && !CITA_TERMINADA.includes(cita.estado) ? await resolverLugar(cita.paciente_id, visita) : null;
    if (lugar?.error) return res.status(400).json({ mensaje: lugar.error });

    // La especialidad de la cita se pierde si el nuevo doctor no la tiene.
    let sinEspecialidad = false;
    if (doctorNuevo && cita.especialidad_id) {
      const { rowCount } = await pool.query('select 1 from doctor_especialidades where doctor_id = $1 and especialidad_id = $2', [doctorNuevo, cita.especialidad_id]);
      sinEspecialidad = !rowCount;
    }

    await pool.query(
      `update citas set
         fecha = coalesce($1, fecha),
         hora_inicio = coalesce($2, hora_inicio),
         hora_fin = coalesce($3, hora_fin),
         estado = coalesce($4, estado),
         motivo = coalesce($5, motivo),
         observaciones = coalesce($6, observaciones),
         sucursal_id = coalesce($7, sucursal_id),
         es_domicilio = coalesce($8, es_domicilio),
         es_urgencia = coalesce($9, es_urgencia),
         es_virtual = coalesce($12, es_virtual),
         doctor_id = coalesce($13, doctor_id),
         especialidad_id = case when $14 then null else especialidad_id end,
         precio = case when $15 then $16::numeric else precio end
       where id = $10 and empresa_id = $11`,
      [fecha, hora_inicio, hora_fin, nuevoEstado, motivo, observaciones, sucursalId, esDomicilioNuevo, esUrgenciaNuevo, req.params.id, req.empresaId, esVirtualNuevo, doctorNuevo, sinEspecialidad, precioNuevo !== undefined, precioNuevo ?? null]
    );

    if (esVirtualNuevo) await crearEnlaceVideo(cita.id);
    if (esDomicilioNuevo) await crearVisita(cita.id);
    if (lugar) await guardarLugar(cita.id, lugar);
    if (!esDomicilio && cita.es_domicilio) await quitarVisita(cita.id);
    if (esDomicilio && (fechaCambio || doctorNuevo || cita.estado === 'reagendar')) await reiniciarViaje(cita.id);
    if (nuevoEstado && nuevoEstado !== cita.estado) await borrarUbicaciones();

    const eventos = [];
    const verPrecio = (p) => (p == null ? '(sin tarifa)' : formatoPrecio(p));
    if (precioNuevo !== undefined && (cita.precio == null ? null : Number(cita.precio)) !== precioNuevo) {
      eventos.push({ nota: 'Tarifa', anterior: verPrecio(cita.precio), nuevo: verPrecio(precioNuevo) });
    }
    let doctorAnterior = null;
    if (doctorNuevo) {
      const { rows } = await pool.query('select id, nombre, usuario_id from doctores where id = any($1::uuid[])', [[cita.doctor_id, doctorNuevo]]);
      doctorAnterior = rows.find((r) => r.id === cita.doctor_id);
      eventos.push({ nota: 'Doctor', anterior: doctorAnterior?.nombre, nuevo: rows.find((r) => r.id === doctorNuevo)?.nombre });
      if (sinEspecialidad) eventos.push({ nota: 'Especialidad', anterior: 'La del doctor anterior', nuevo: '(sin especialidad)' });
    }
    if (fechaCambio || horaCambio) {
      eventos.push({
        nota: 'Horario',
        anterior: `${fechaComoTexto(cita.fecha)} ${cita.hora_inicio.substring(0, 5)}-${cita.hora_fin.substring(0, 5)}`,
        nuevo: `${fecha || fechaComoTexto(cita.fecha)} ${nuevaHoraInicio.substring(0, 5)}-${nuevaHoraFin.substring(0, 5)}`,
      });
    }
    if (sucursalId && sucursalId !== cita.sucursal_id) {
      const nombres = await pool.query(
        'select id, nombre from sucursales where id = any($1::uuid[])',
        [[cita.sucursal_id, sucursalId]]
      );
      const nombrePorId = Object.fromEntries(nombres.rows.map((r) => [r.id, r.nombre]));
      eventos.push({
        nota: 'Sucursal',
        anterior: nombrePorId[cita.sucursal_id] || cita.sucursal_id,
        nuevo: nombrePorId[sucursalId] || sucursalId,
      });
    }
    if (nuevoEstado && nuevoEstado !== cita.estado) {
      eventos.push({ nota: 'Estado', anterior: cita.estado, nuevo: nuevoEstado });
    }
    if (esDomicilioNuevo !== null && esDomicilioNuevo !== cita.es_domicilio) {
      eventos.push({ nota: 'Visita a domicilio', anterior: cita.es_domicilio ? 'Si' : 'No', nuevo: esDomicilioNuevo ? 'Si' : 'No' });
    }
    if (lugar) eventos.push({ nota: 'Lugar de la visita', nuevo: lugar.direccion || 'Punto en el mapa' });
    if (esUrgenciaNuevo !== null && esUrgenciaNuevo !== cita.es_urgencia) {
      eventos.push({ nota: 'Urgencia', anterior: cita.es_urgencia ? 'Si' : 'No', nuevo: esUrgenciaNuevo ? 'Si' : 'No' });
    }
    if (esVirtualNuevo !== null && esVirtualNuevo !== cita.es_virtual) {
      eventos.push({ nota: 'A distancia', anterior: cita.es_virtual ? 'Si' : 'No', nuevo: esVirtualNuevo ? 'Si' : 'No' });
    }
    // (motivo || '') !== (cita.motivo || ''): el formulario reenvia '' para
    // "sin motivo" pero en la base puede estar guardado como null -- sin
    // normalizar, '' !== null se veia como un cambio real y generaba una
    // entrada falsa "(vacio) -> (vacio)" en el log.
    if (motivo !== undefined && (motivo || '') !== (cita.motivo || '')) {
      eventos.push({ nota: 'Motivo', anterior: cita.motivo || '(vacio)', nuevo: motivo || '(vacio)' });
    }
    if (observaciones !== undefined && (observaciones || '') !== (cita.observaciones || '')) {
      eventos.push({ nota: 'Observaciones', anterior: cita.observaciones || '(vacio)', nuevo: observaciones || '(vacio)' });
    }
    if (!eventos.length) eventos.push({ nota: 'Cita actualizada' });
    await registrarEventosCita(pool, req.params.id, req.usuario?.nombre, eventos);

    const tipoAviso = tipoPorCambio({ cambioHorario: fechaCambio || horaCambio, cambioDoctor: !!doctorNuevo, estadoAnterior: cita.estado, estadoNuevo: nuevoEstado });
    // Al pasarla a otro doctor, se entera tambien el que la tenia.
    if (tipoAviso) notificarCita(tipoAviso, cita.id, req.usuario, null, doctorAnterior ? [doctorAnterior.usuario_id] : []);

    // Una cita por venir que cambia de dia u hora: correo al paciente, y la respuesta
    // dice si salio (y trae sus datos, para ofrecer tambien el aviso por WhatsApp).
    if ((inicioCambio || doctorNuevo) && ['pendiente', 'confirmada'].includes(nuevoEstado || cita.estado)) {
      const { rows: [detalle] } = await pool.query(SELECT_CITA_DETALLE, [cita.id]);
      let avisoCorreo = 'sin_correo';
      if (detalle.paciente_email) {
        const antes = doctorNuevo ? { ...cita, doctor_anterior: doctorAnterior?.nombre, cambio_horario: !!(inicioCambio || horaCambio) } : cita;
        avisoCorreo = await enviarCorreoConfirmacionCita(detalle, antes).then(() => 'enviado', (err) => {
          console.error('Error enviando correo de cita reprogramada:', err.message);
          return 'fallo';
        });
      }
      return res.json({ ...detalle, aviso_correo: avisoCorreo });
    }

    const final = await pool.query('select * from citas where id = $1', [req.params.id]);
    res.json(final.rows[0]);
  } catch (err) { next(err); }
}

function fechaComoTexto(fecha) {
  if (typeof fecha === 'string') return fecha.substring(0, 10);
  return fecha.toISOString().substring(0, 10);
}

async function eliminar(req, res, next) {
  try {
    // Se lee antes de borrar: despues ya no hay a quien avisar.
    const datos = await datosCita(req.params.id);
    const { rowCount } = await pool.query(
      'delete from citas where id = $1 and empresa_id = $2',
      [req.params.id, req.empresaId]
    );
    if (!rowCount) return res.status(404).json({ mensaje: 'Cita no encontrada' });
    // Una ya cancelada o atendida no le cambia la agenda a nadie.
    if (datos && ['pendiente', 'confirmada', 'reagendar'].includes(datos.estado)) {
      notificarCita('cita_eliminada', null, req.usuario, datos);
    }
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = { listar, obtener, crear, actualizar, eliminar };
