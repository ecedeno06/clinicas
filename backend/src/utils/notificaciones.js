const { pool } = require('../config/db');
const { formatoAmPm } = require('./formatoFecha');
const { esFechaHoraPasada } = require('./zonaHoraria');
const { TABLA_INEXISTENTE } = require('./logs');
const { videollamadasPorRecordar } = require('./videollamada');

// Notificaciones dentro de la app (campanita y avisos fijos). Se crean como
// efecto de otra accion y se disparan SIN await: si fallan, la accion no se
// deshace ni se demora, solo se avisa por consola.
//
// Los textos no llevan datos clinicos (motivo, diagnostico, examenes): solo
// que paso, con quien y cuando. El detalle se ve al abrir el enlace, con los
// permisos de siempre.

// Tipos que ademas salen como aviso fijo en pantalla, hasta que el
// usuario los cierre o los abra: lo que cambia la agenda o espera una accion.
const TIPOS_AVISO = [
  'cita_urgente', 'solicitud_nueva', 'videollamada_por_empezar', 'visita_lugar', 'cita_cancelada', 'cita_reprogramada', 'cita_reasignada', 'cita_eliminada',
  'laboratorio_listo', 'campana_por_aprobar', 'campana_invitacion',
];

const recortar = (t, max) => (t.length > max ? `${t.slice(0, max - 3)}...` : t);
const textoFecha = (f) => (f instanceof Date ? f.toISOString().slice(0, 10) : String(f).slice(0, 10));
const fechaCorta = (f) => textoFecha(f).split('-').reverse().join('/');

function fallaNotificacion(tipo, err) {
  if (err.code === TABLA_INEXISTENTE) return; // falta la migracion 062, ya lo avisa logs.js
  console.error(`No se pudo crear la notificacion (${tipo}):`, err.message);
}

// destinos: [{ usuarioId, audiencia, titulo, mensaje, enlace }]. Al staff nunca
// se le avisa de lo que hizo el mismo; un destinatario repetido cuenta una vez.
async function crear({ empresaId, tipo, actorId, citaId, destinos }) {
  const vistos = new Set();
  const validos = destinos.filter((d) => {
    if (!d.usuarioId || (d.audiencia === 'staff' && d.usuarioId === actorId)) return false;
    const clave = `${d.usuarioId}:${d.audiencia}`;
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
  if (!validos.length) return;

  const filas = validos.map((d) => ({
    usuario_id: d.usuarioId,
    audiencia: d.audiencia,
    titulo: recortar(d.titulo, 200),
    mensaje: d.mensaje ? recortar(d.mensaje, 500) : null,
    enlace: d.enlace || null,
  }));
  await pool.query(
    `insert into notificaciones (usuario_id, empresa_id, audiencia, tipo, titulo, mensaje, enlace, cita_id, actor_id)
     select x.usuario_id, $1, x.audiencia, $2, x.titulo, x.mensaje, x.enlace, $3, $4
     from jsonb_to_recordset($5::jsonb) as x(usuario_id uuid, audiencia text, titulo text, mensaje text, enlace text)`,
    [empresaId, tipo, citaId || null, actorId || null, JSON.stringify(filas)]
  );
}

async function usuariosConRol(empresaId, roles) {
  const { rows } = await pool.query(
    `select distinct r.usuario_id from usuarios_empresas_rol r
     join usuarios u on u.id = r.usuario_id
     where r.empresa_id = $1 and r.rol = any($2::text[]) and u.activo = true`,
    [empresaId, roles]
  );
  return rows.map((r) => r.usuario_id);
}

const lugarDe = (c) => (c.es_virtual ? 'A distancia' : c.es_domicilio ? 'A domicilio' : c.sucursal_nombre);
const autorDe = (autor) => autor.nombre || 'Alguien';

// ---------- Citas ----------

async function datosCita(citaId) {
  const { rows } = await pool.query(
    `select c.id, c.empresa_id, c.fecha, c.hora_inicio, c.hora_fin, c.estado, c.es_virtual, c.es_domicilio,
            p.nombre as paciente_nombre, p.usuario_id as paciente_usuario_id,
            d.nombre as doctor_nombre, d.usuario_id as doctor_usuario_id,
            s.nombre as sucursal_nombre, s.zona_horaria, e.nombre as empresa_nombre
     from citas c
     join pacientes p on p.id = c.paciente_id
     join doctores d on d.id = c.doctor_id
     join sucursales s on s.id = c.sucursal_id
     join empresas e on e.id = c.empresa_id
     where c.id = $1`,
    [citaId]
  );
  return rows[0];
}

// Mismos filtros que ya usa el tablero para llegar a una cita puntual.
const enlaceCita = (c) => `/citas?${new URLSearchParams({ fecha: fechaCorta(c.fecha), paciente: c.paciente_nombre })}`;

const EVENTOS_CITA = {
  cita_creada: { alStaff: 'Nueva cita', alPaciente: 'Tienes una nueva cita' },
  cita_urgente: { alStaff: 'Cita de urgencia', alPaciente: 'Tienes una nueva cita' },
  cita_confirmada: { alStaff: 'Cita confirmada', alPaciente: 'Tu cita fue confirmada' },
  cita_reprogramada: { alStaff: 'Cita reprogramada', alPaciente: 'Tu cita cambió de horario' },
  cita_reasignada: { alStaff: 'Cita pasada a otro doctor', alPaciente: 'Tu cita cambió de doctor' },
  cita_por_reagendar: { alStaff: 'Cita por reagendar', alPaciente: 'Tu cita necesita una nueva fecha' },
  cita_cancelada: { alStaff: 'Cita cancelada', alPaciente: 'Tu cita fue cancelada' },
  cita_eliminada: { alStaff: 'Cita eliminada', alPaciente: 'Tu cita fue cancelada' },
};

// Avisa al doctor de la cita y al paciente (si tiene acceso al portal). Si
// quien actua es el propio doctor, a recepcion, que es quien lleva la agenda.
// datos: la cita leida antes, para las que se acaban de borrar.
async function notificarCita(tipo, citaId, autor, datos, otrosStaff = []) {
  try {
    const c = datos || (await datosCita(citaId));
    if (!c) return;
    // Corregir el registro de una cita que ya paso no le avisa a nadie.
    if (esFechaHoraPasada(textoFecha(c.fecha), String(c.hora_fin).slice(0, 5), c.zona_horaria)) return;

    const evento = EVENTOS_CITA[tipo];
    const eliminada = tipo === 'cita_eliminada';
    const cuando = `${fechaCorta(c.fecha)}, ${formatoAmPm(c.hora_inicio)}`;
    const staff = autor.id === c.doctor_usuario_id
      ? await usuariosConRol(c.empresa_id, ['recepcionista'])
      : [c.doctor_usuario_id];
    staff.push(...otrosStaff);

    await crear({
      empresaId: c.empresa_id,
      tipo,
      actorId: autor.id,
      citaId: eliminada ? null : c.id,
      destinos: [
        ...staff.map((usuarioId) => ({
          usuarioId,
          audiencia: 'staff',
          titulo: `${evento.alStaff}: ${c.paciente_nombre}`,
          mensaje: `${autorDe(autor)}: ${cuando} con ${c.doctor_nombre} · ${lugarDe(c)}`,
          enlace: eliminada ? null : enlaceCita(c),
        })),
        {
          usuarioId: c.paciente_usuario_id,
          audiencia: 'paciente',
          titulo: evento.alPaciente,
          mensaje: `${cuando} con ${c.doctor_nombre} · ${c.empresa_nombre} · ${lugarDe(c)}`,
          enlace: eliminada ? null : '/portal/citas',
        },
      ],
    });
  } catch (err) { fallaNotificacion(tipo, err); }
}

// Alguien que no es paciente pidio una cita desde la pagina publica: a quien
// pueda atender las solicitudes.
async function notificarSolicitud(solicitudId) {
  const tipo = 'solicitud_nueva';
  try {
    const { rows: [s] } = await pool.query('select empresa_id, nombre, fecha_preferida, modalidad from solicitudes_cita where id = $1', [solicitudId]);
    const { rows: roles } = await pool.query("select rol from rol_permisos where modulo = 'solicitudes' and accion = 'editar'");
    await crear({
      empresaId: s.empresa_id,
      tipo,
      destinos: (await usuariosConRol(s.empresa_id, roles.map((r) => r.rol))).map((usuarioId) => ({
        usuarioId,
        audiencia: 'staff',
        titulo: `Solicitud de cita: ${s.nombre}`,
        mensaje: `Pide una cita ${s.modalidad === 'domicilio' ? 'a domicilio' : 'por video'} para el ${fechaCorta(s.fecha_preferida)}`,
        enlace: '/solicitudes',
      })),
    });
  } catch (err) { fallaNotificacion(tipo, err); }
}

// Recordatorio de las citas a distancia, 5 minutos antes. Se crea cuando el
// doctor consulta su campanita (cada 30 s): no depende de una tarea programada,
// que no correria con el servidor dormido.
async function recordarVideollamadas(usuarioId, empresaId) {
  const tipo = 'videollamada_por_empezar';
  try {
    for (const id of await videollamadasPorRecordar(usuarioId, empresaId)) {
      const c = await datosCita(id);
      await crear({
        empresaId,
        tipo,
        citaId: id,
        destinos: [{
          usuarioId,
          audiencia: 'staff',
          titulo: `Videollamada a las ${formatoAmPm(c.hora_inicio)}: ${c.paciente_nombre}`,
          mensaje: 'Tu cita a distancia está por empezar. Ya puedes entrar.',
          enlace: enlaceCita(c),
        }],
      });
    }
  } catch (err) { fallaNotificacion(tipo, err); }
}

// Visita a domicilio. El viaje: a recepcion y al paciente. El lugar, cuando lo
// confirma o lo cambia el paciente: al doctor y a recepcion.
const EVENTOS_VISITA = { visita_en_camino: 'va en camino', visita_llegando: 'está llegando' };
async function notificarVisita(tipo, citaId, autor) {
  try {
    const c = await datosCita(citaId);
    const recepcion = await usuariosConRol(c.empresa_id, ['recepcionista']);
    if (tipo === 'visita_lugar') {
      return await crear({
        empresaId: c.empresa_id,
        tipo,
        citaId,
        destinos: [c.doctor_usuario_id, ...recepcion].map((usuarioId) => ({
          usuarioId, audiencia: 'staff', titulo: `${c.paciente_nombre} confirmó dónde es la visita`, mensaje: `A domicilio: ${fechaCorta(c.fecha)}, ${formatoAmPm(c.hora_inicio)} con ${c.doctor_nombre}`, enlace: enlaceCita(c),
        })),
      });
    }
    const titulo = `${c.doctor_nombre} ${EVENTOS_VISITA[tipo]}`;
    await crear({
      empresaId: c.empresa_id,
      tipo,
      actorId: autor.id,
      citaId,
      destinos: [
        ...recepcion.map((usuarioId) => ({ usuarioId, audiencia: 'staff', titulo, mensaje: `Visita a domicilio de ${c.paciente_nombre}`, enlace: enlaceCita(c) })),
        { usuarioId: c.paciente_usuario_id, audiencia: 'paciente', titulo, mensaje: `Tu visita a domicilio · ${c.empresa_nombre}`, enlace: '/portal/citas' },
      ],
    });
  } catch (err) { fallaNotificacion(tipo, err); }
}

// Que aviso corresponde a una edicion: uno solo, el mas importante. Los demas
// cambios (motivo, observaciones, atendida, no asistio) no notifican.
function tipoPorCambio({ cambioHorario, cambioDoctor, estadoAnterior, estadoNuevo }) {
  const cambioEstado = !!estadoNuevo && estadoNuevo !== estadoAnterior;
  if (cambioEstado && estadoNuevo === 'cancelada') return 'cita_cancelada';
  if (cambioDoctor) return 'cita_reasignada';
  if (cambioHorario) return 'cita_reprogramada';
  if (cambioEstado && estadoNuevo === 'confirmada') return 'cita_confirmada';
  if (cambioEstado && estadoNuevo === 'reagendar') return 'cita_por_reagendar';
  return null;
}

// ---------- Laboratorio ----------

// Orden nueva: a los administradores (recepcion no tiene acceso a laboratorio).
// Resultados listos: al doctor que la pidio y al paciente.
async function notificarLaboratorio(tipo, citaId, autor) {
  try {
    const c = await datosCita(citaId);
    if (!c) return;
    const lista = tipo === 'laboratorio_listo';
    const staff = lista ? [c.doctor_usuario_id] : await usuariosConRol(c.empresa_id, ['admin']);
    const destinos = staff.map((usuarioId) => ({
      usuarioId,
      audiencia: 'staff',
      titulo: `${lista ? 'Resultados de laboratorio listos' : 'Nueva orden de laboratorio'}: ${c.paciente_nombre}`,
      mensaje: `${autorDe(autor)}: cita del ${fechaCorta(c.fecha)} con ${c.doctor_nombre}`,
      enlace: enlaceCita(c),
    }));
    if (lista) {
      destinos.push({
        usuarioId: c.paciente_usuario_id,
        audiencia: 'paciente',
        titulo: 'Tus resultados de laboratorio están listos',
        mensaje: `Cita del ${fechaCorta(c.fecha)} con ${c.doctor_nombre} · ${c.empresa_nombre}`,
        enlace: '/portal/citas',
      });
    }
    await crear({ empresaId: c.empresa_id, tipo, actorId: autor.id, citaId: c.id, destinos });
  } catch (err) { fallaNotificacion(tipo, err); }
}

// ---------- Campanas ----------

const ENLACE_CAMPANAS = '/campanas'; // solo administradores: al doctor se le informa sin enlace
const aStaff = (usuarioId, titulo, mensaje, enlace) => ({ usuarioId, audiencia: 'staff', titulo, mensaje, enlace });

function periodo(c) {
  const [ini, fin] = [fechaCorta(c.fecha_inicio), fechaCorta(c.fecha_fin)];
  return ini === fin ? ini : `${ini} al ${fin}`;
}

async function doctoresDeCampana(campanaId) {
  const { rows } = await pool.query(
    `select d.usuario_id from campana_doctores cd join doctores d on d.id = cd.doctor_id
     where cd.campana_id = $1 and cd.estado <> 'rechazado' and d.usuario_id is not null`,
    [campanaId]
  );
  return rows.map((r) => r.usuario_id);
}

const TIPO_POR_ESTADO_CAMPANA = {
  pendiente_aprobacion: 'campana_por_aprobar',
  aprobada: 'campana_aprobada',
  rechazada: 'campana_rechazada',
  cancelada: 'campana_cancelada',
};

// campana: la fila ya actualizada.
async function notificarEstadoCampana(campana, autor) {
  const { estado, nombre } = campana;
  const tipo = TIPO_POR_ESTADO_CAMPANA[estado];
  if (!tipo) return;
  try {
    const detalle = `${autorDe(autor)}: ${periodo(campana)} · ${campana.lugar}`;
    let destinos;
    if (estado === 'pendiente_aprobacion') {
      destinos = (await usuariosConRol(campana.empresa_id, ['admin']))
        .map((id) => aStaff(id, `Campaña por aprobar: ${nombre}`, detalle, ENLACE_CAMPANAS));
    } else if (estado === 'rechazada') {
      destinos = [aStaff(campana.creado_por, `Campaña rechazada: ${nombre}`, `${autorDe(autor)}: ${campana.motivo_rechazo}`, ENLACE_CAMPANAS)];
    } else {
      const titulo = `Campaña ${estado}: ${nombre}`;
      destinos = [
        aStaff(campana.creado_por, titulo, detalle, ENLACE_CAMPANAS),
        ...(await doctoresDeCampana(campana.id)).map((id) => aStaff(id, titulo, detalle, null)),
      ];
    }
    await crear({ empresaId: campana.empresa_id, tipo, actorId: autor.id, destinos });
  } catch (err) { fallaNotificacion(tipo, err); }
}

async function notificarInvitacionCampana(campanaId, doctorId, autor) {
  try {
    const { rows } = await pool.query(
      `select c.empresa_id, c.nombre, c.lugar, c.fecha_inicio, c.fecha_fin, d.usuario_id
       from campanas c, doctores d where c.id = $1 and d.id = $2`,
      [campanaId, doctorId]
    );
    const c = rows[0];
    if (!c) return;
    await crear({
      empresaId: c.empresa_id,
      tipo: 'campana_invitacion',
      actorId: autor.id,
      destinos: [aStaff(c.usuario_id, `Te invitaron a la campaña ${c.nombre}`, `${autorDe(autor)}: ${periodo(c)} · ${c.lugar}`, null)],
    });
  } catch (err) { fallaNotificacion('campana_invitacion', err); }
}

// Respuesta del doctor (la registra un administrador): a quien creo la campana.
async function notificarRespuestaDoctor(campanaId, doctorNombre, estado, autor) {
  if (!['confirmado', 'rechazado'].includes(estado)) return;
  try {
    const { rows } = await pool.query('select empresa_id, nombre, creado_por from campanas where id = $1', [campanaId]);
    if (!rows[0]) return;
    const respuesta = estado === 'confirmado' ? 'participación confirmada' : 'no va a participar';
    await crear({
      empresaId: rows[0].empresa_id,
      tipo: 'campana_doctor',
      actorId: autor.id,
      destinos: [aStaff(rows[0].creado_por, `Campaña ${rows[0].nombre}`, `${doctorNombre}: ${respuesta}`, ENLACE_CAMPANAS)],
    });
  } catch (err) { fallaNotificacion('campana_doctor', err); }
}

// ---------- Consentimiento ----------

// El paciente respondio si comparte su historial: a la clinica.
async function notificarConsentimiento(registro, respuesta) {
  try {
    const acepto = respuesta === 'aceptado';
    const usuarios = await usuariosConRol(registro.empresa_id, ['admin', 'recepcionista']);
    const titulo = `Consentimiento ${acepto ? 'aceptado' : 'rechazado'}: ${registro.paciente_nombre}`;
    const mensaje = `El paciente ${acepto ? 'aceptó' : 'no acepta'} compartir su información entre clínicas`;
    await crear({
      empresaId: registro.empresa_id,
      tipo: 'consentimiento_respuesta',
      destinos: usuarios.map((id) => aStaff(id, titulo, mensaje, '/pacientes')),
    });
  } catch (err) { fallaNotificacion('consentimiento_respuesta', err); }
}

module.exports = {
  TIPOS_AVISO, datosCita, notificarCita, notificarSolicitud, recordarVideollamadas, notificarVisita, tipoPorCambio, notificarLaboratorio,
  notificarEstadoCampana, notificarInvitacionCampana, notificarRespuestaDoctor, notificarConsentimiento,
};
