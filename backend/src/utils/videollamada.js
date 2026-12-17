const { RtcTokenBuilder, RtcRole } = require('agora-token');
const { pool } = require('../config/db');
const { formatoAmPm } = require('./formatoFecha');
const { registrarEventoCita } = require('./citaLog');
const { nuevoToken, MAX_INTENTOS } = require('./tokenEnlace');

// Videollamada de una cita virtual (Agora). Cada cita es una sala; para entrar
// hace falta un permiso temporal firmado aqui con el certificado, que nunca
// sale del servidor.

// Cuanto antes del inicio y despues del fin de la cita se puede entrar. A una
// urgencia se entra desde que se crea.
const ANTES_MIN = 15;
const DESPUES_MIN = 60;

// Numero fijo por lado: si el mismo entra desde otro dispositivo, Agora saca
// al anterior, asi que en la sala nunca hay mas de dos.
const UID = { doctor: 1, paciente: 2 };
const NOTA = { doctor: 'El doctor entró a la videollamada', paciente: 'El paciente entró a la videollamada' };

// Finalizada la consulta (atendida) ya no se vuelve a entrar.
const SIN_VIDEO = ['atendida', 'cancelada', 'no_asistio', 'reagendar'];
// Cuanto antes se le recuerda al doctor.
const RECORDAR_MIN = 5;
const AHORA = "(now() at time zone coalesce(s.zona_horaria, 'America/Panama'))";
const CIERRE = `(c.fecha + c.hora_fin + interval '${DESPUES_MIN} minutes')`;

// Para los listados (alias c = citas, s = sucursales): se puede entrar, o se podra.
const ADMITE_VIDEO = `(c.es_virtual and c.estado not in ('${SIN_VIDEO.join("','")}') and ${CIERRE} > ${AHORA})`;
const VIDEO_VIGENTE = `${ADMITE_VIDEO} as video_vigente`;
// Segundos que faltan para poder entrar; 0 o menos: ya se puede.
const FALTAN = `(case when c.es_urgencia then 0 else ceil(extract(epoch from c.fecha + c.hora_inicio - interval '${ANTES_MIN} minutes' - ${AHORA}))::int end)`;

// Enlace del paciente, para los listados (alias ev = enlaces_video, left join).
const ENLACE_VIDEO = `ev.token as enlace_video, ev.abierto_en as enlace_video_abierto, coalesce(ev.intentos >= ${MAX_INTENTOS}, false) as enlace_video_bloqueado`;

// Le crea su enlace a una cita a distancia; si ya tiene, conserva el mismo.
const crearEnlaceVideo = (citaId) => pool.query(
  'insert into enlaces_video (cita_id, token) values ($1, $2) on conflict (cita_id) do nothing', [citaId, nuevoToken()]
);

const credenciales = () => ({
  appId: (process.env.AGORA_APP_ID || '').trim(),
  certificado: (process.env.AGORA_APP_CERTIFICATE || '').trim(),
});

// Por que no se pueden dar citas virtuales; null si todo esta listo. El
// paciente tiene que poder autorizar la consulta a distancia, y para eso el
// texto debe estar publicado.
async function motivoSinVideo() {
  const { appId, certificado } = credenciales();
  if (![appId, certificado].every((v) => /^[0-9a-f]{32}$/i.test(v))) return 'Falta configurar el servicio de video.';
  const { rows } = await pool.query("select 1 from textos_legales where documento = 'telemedicina' and estado = 'publicada' limit 1");
  return rows[0] ? null : 'Falta publicar el texto «Consulta a distancia» en Términos y privacidad.';
}

// Datos para entrar a la sala. quien: 'doctor' o 'paciente'; quien llama ya
// comprobo que la cita es suya. Devuelve { estado, cuerpo } para la respuesta.
async function permisoParaEntrar(citaId, quien, usuario) {
  const { rows: [c] } = await pool.query(
    `select c.id, c.es_virtual, c.estado, c.log, c.hora_inicio, c.fecha, d.nombre as doctor_nombre, p.nombre as paciente_nombre,
            to_char(c.fecha, 'DD/MM/YYYY') as fecha_texto,
            ${FALTAN} > 0 as temprano,
            ceil(extract(epoch from ${CIERRE} - ${AHORA}))::int as segundos
     from citas c
     join doctores d on d.id = c.doctor_id
     join pacientes p on p.id = c.paciente_id
     join sucursales s on s.id = c.sucursal_id
     where c.id = $1`,
    [citaId]
  );
  const no = (estado, mensaje) => ({ estado, cuerpo: { mensaje } });
  if (!c.es_virtual) return no(400, 'Esta cita no es a distancia.');
  if (c.estado === 'atendida') return no(409, 'Esta consulta ya finalizó.');
  if (SIN_VIDEO.includes(c.estado)) return no(409, 'Esta cita ya no está activa.');
  if (c.temprano) return no(409, `Podrás entrar ${ANTES_MIN} minutos antes de la cita: ${c.fecha_texto}, ${formatoAmPm(c.hora_inicio)}`);
  if (c.segundos <= 0) return no(409, 'La hora de esta cita ya pasó.');
  const motivo = await motivoSinVideo();
  if (motivo) return no(503, quien === 'doctor' ? motivo : 'La consulta a distancia todavía no está disponible. Comunícate con tu clínica.');

  // Volver a entrar (se corto, recargo la pagina) no llena el historial de la cita.
  const ultimo = c.log?.[c.log.length - 1];
  if (ultimo?.nota !== NOTA[quien]) await registrarEventoCita(pool, c.id, usuario.nombre, NOTA[quien]);

  const { appId, certificado } = credenciales();
  const canal = `cita-${c.id}`;
  return {
    estado: 200,
    cuerpo: {
      app_id: appId,
      canal,
      uid: UID[quien],
      token: RtcTokenBuilder.buildTokenWithUid(appId, certificado, canal, UID[quien], RtcRole.PUBLISHER, c.segundos, c.segundos),
      con: quien === 'doctor' ? c.paciente_nombre : c.doctor_nombre,
    },
  };
}

// Lo consulta cada lado durante la llamada: cuando deja de estar activa (el
// doctor finalizo la consulta, se cancelo, paso la hora) su ventana se cierra.
async function estadoSala(citaId) {
  const { rows: [c] } = await pool.query(
    `select c.estado, ${VIDEO_VIGENTE} from citas c join sucursales s on s.id = c.sucursal_id where c.id = $1`,
    [citaId]
  );
  return { activa: c.video_vigente, estado: c.estado };
}

// Citas a distancia de este doctor que estan por empezar (o ya empezaron) y de
// las que no se le ha avisado; las deja marcadas. Las urgencias ya avisan al
// crearse, y si ya entro a la llamada no hace falta.
async function videollamadasPorRecordar(usuarioId, empresaId) {
  const { rows } = await pool.query(
    `update enlaces_video ev set recordado_para = c.fecha + c.hora_inicio
     from citas c
     join doctores d on d.id = c.doctor_id
     join sucursales s on s.id = c.sucursal_id
     where ev.cita_id = c.id and d.usuario_id = $1 and c.empresa_id = $2
       and c.es_virtual and not c.es_urgencia and c.estado in ('pendiente', 'confirmada')
       and ${AHORA} >= c.fecha + c.hora_inicio - interval '${RECORDAR_MIN} minutes' and ${AHORA} < c.fecha + c.hora_fin
       and ev.recordado_para is distinct from c.fecha + c.hora_inicio
       and not c.log @> $3::jsonb
     returning c.id`,
    [usuarioId, empresaId, JSON.stringify([{ nota: NOTA.doctor }])]
  );
  return rows.map((r) => r.id);
}

module.exports = {
  videollamadasPorRecordar,
  ADMITE_VIDEO, VIDEO_VIGENTE, FALTAN, ENLACE_VIDEO, crearEnlaceVideo, motivoSinVideo, permisoParaEntrar, estadoSala,
};
