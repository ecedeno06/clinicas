const { pool } = require('../config/db');
const { nuevoToken } = require('../utils/tokenEnlace');
const { motivoSinVideo, permisoParaEntrar, estadoSala } = require('../utils/videollamada');

// GET /api/citas/videollamada/disponible
async function disponible(req, res, next) {
  try {
    const motivo = await motivoSinVideo();
    res.json({ disponible: !motivo, motivo });
  } catch (err) { next(err); }
}

// POST /api/citas/:citaId/videollamada
// Solo el doctor de la cita: ni otro doctor ni un administrador entran a la
// consulta de un paciente.
async function entrar(req, res, next) {
  try {
    const { rows } = await pool.query(
      `select d.usuario_id from citas c join doctores d on d.id = c.doctor_id
       where c.id = $1 and c.empresa_id = $2`,
      [req.params.citaId, req.empresaId]
    );
    if (!rows[0]) return res.status(404).json({ mensaje: 'Cita no encontrada' });
    if (rows[0].usuario_id !== req.usuario.id) {
      return res.status(403).json({ mensaje: 'Solo el doctor de la cita puede entrar a la videollamada.' });
    }
    const { estado, cuerpo } = await permisoParaEntrar(req.params.citaId, 'doctor', req.usuario);
    res.status(estado).json(cuerpo);
  } catch (err) { next(err); }
}

// GET /api/citas/:citaId/videollamada
async function estado(req, res, next) {
  try {
    const { rows } = await pool.query('select 1 from citas where id = $1 and empresa_id = $2', [req.params.citaId, req.empresaId]);
    if (!rows[0]) return res.status(404).json({ mensaje: 'Cita no encontrada' });
    res.json(await estadoSala(req.params.citaId));
  } catch (err) { next(err); }
}

// POST /api/citas/:citaId/videollamada/enlace
// Enlace nuevo para el paciente; el anterior deja de servir. Hace falta cuando
// se bloqueo por fechas equivocadas.
async function renovarEnlace(req, res, next) {
  try {
    const { rows: [c] } = await pool.query('select es_virtual from citas where id = $1 and empresa_id = $2', [req.params.citaId, req.empresaId]);
    if (!c) return res.status(404).json({ mensaje: 'Cita no encontrada' });
    if (!c.es_virtual) return res.status(400).json({ mensaje: 'Esta cita no es a distancia.' });
    await pool.query(
      `insert into enlaces_video (cita_id, token) values ($1, $2)
       on conflict (cita_id) do update set token = excluded.token, intentos = 0, abierto_en = null, created_at = now()`,
      [req.params.citaId, nuevoToken()]
    );
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = { disponible, entrar, estado, renovarEnlace };
