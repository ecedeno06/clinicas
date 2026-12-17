const { pool } = require('../config/db');
const { ADMITE_VIDEO, FALTAN, permisoParaEntrar, estadoSala } = require('../utils/videollamada');
const { estadoConsentimientos, autorizar } = require('../utils/consentimientosPaciente');
const { validarEnlace } = require('../utils/enlacePaciente');

// El paciente entra a su videollamada desde el enlace que recibio, sin cuenta.
// Todo es publico: cada paso vuelve a comprobar el enlace y la fecha de
// nacimiento.

const NO_SIRVE = 'Este enlace ya no está disponible: la consulta terminó, se canceló o el enlace cambió. Si lo necesitas, comunícate con tu clínica.';
const validar = validarEnlace({ tabla: 'enlaces_video', admite: ADMITE_VIDEO, noSirve: NO_SIRVE });

// Lo que le falta autorizar, con su texto; null si ya esta.
async function porAutorizar(pacienteId) {
  const t = (await estadoConsentimientos(pacienteId, true)).find((x) => x.documento === 'telemedicina');
  return t && t.estado !== 'autorizado' ? { version: t.version, contenido: t.contenido } : null;
}

// POST /api/videollamada-paciente/ver  { token, fecha_nacimiento }
async function ver(req, res, next) {
  try {
    const { rows: [d] } = await pool.query(
      `select c.fecha, c.hora_inicio, d.nombre as doctor_nombre, e.nombre as empresa_nombre, e.logo as empresa_logo, ${FALTAN} as faltan_segundos
       from citas c
       join doctores d on d.id = c.doctor_id
       join empresas e on e.id = c.empresa_id
       join sucursales s on s.id = c.sucursal_id
       where c.id = $1`,
      [req.cita.id]
    );
    res.json({ ...d, paciente_nombre: req.cita.paciente_nombre, autorizacion: await porAutorizar(req.cita.paciente_id) });
  } catch (err) { next(err); }
}

// POST /api/videollamada-paciente/autorizar  { token, fecha_nacimiento, version }
async function autorizarConsulta(req, res, next) {
  try {
    const rechazo = await autorizar(req, req.cita.paciente_id, null, 'telemedicina', req.body.version);
    if (rechazo) return res.status(rechazo.estado).json({ mensaje: rechazo.mensaje });
    res.status(204).send();
  } catch (err) { next(err); }
}

// POST /api/videollamada-paciente/entrar  { token, fecha_nacimiento }
async function entrar(req, res, next) {
  try {
    if (await porAutorizar(req.cita.paciente_id)) {
      return res.status(403).json({ mensaje: 'Antes de entrar, autoriza la consulta a distancia.' });
    }
    const { estado, cuerpo } = await permisoParaEntrar(req.cita.id, 'paciente', { nombre: req.cita.paciente_nombre });
    res.status(estado).json(cuerpo);
  } catch (err) { next(err); }
}

// POST /api/videollamada-paciente/estado  { token }
// Se consulta durante la llamada; solo dice si la cita sigue activa.
async function estado(req, res, next) {
  try {
    const { rows: [ev] } = await pool.query('select cita_id from enlaces_video where token = $1', [String(req.body?.token)]);
    res.json(ev ? await estadoSala(ev.cita_id) : { activa: false, estado: null });
  } catch (err) { next(err); }
}

module.exports = { validar, ver, autorizarConsulta, entrar, estado };
