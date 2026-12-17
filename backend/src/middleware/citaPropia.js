const { pool } = require('../config/db');

// Un doctor lee la ficha completa del paciente, pero solo escribe en sus
// propias citas. Los demas roles los limita requirePermiso. Va despues de el.
const CITA_DE = {
  cita: 'c.id = $1',
  receta: 'c.id = (select cita_id from recetas where id = $1)',
  orden: 'c.id = (select cita_id from ordenes_laboratorio where id = $1)',
  enlace: `c.id = (select coalesce(r.cita_id, o.cita_id) from documentos_compartidos dc
                   left join recetas r on r.id = dc.receta_id
                   left join ordenes_laboratorio o on o.id = dc.orden_id
                   where dc.id = $1)`,
};

// tipo: clave de CITA_DE. id: (req) => id de ese registro.
// Si no existe, sigue: el 404 (o el 400) lo da cada controller.
async function comprobar(tipo, id, req, res, next) {
  try {
    if (req.usuario.rol !== 'doctor' || !Object.hasOwn(CITA_DE, tipo)) return next();
    const { rows: [c] } = await pool.query(
      `select d.usuario_id from citas c join doctores d on d.id = c.doctor_id
       where ${CITA_DE[tipo]} and c.empresa_id = $2`,
      [id, req.empresaId]
    );
    if (c && c.usuario_id !== req.usuario.id) {
      return res.status(403).json({ mensaje: 'Esta cita es de otro doctor: puedes consultarla, pero no modificarla.' });
    }
    next();
  } catch (err) { next(err); }
}

const soloCitaPropia = (tipo, param) => (req, res, next) => comprobar(tipo, req.params[param], req, res, next);

// Para compartir: el tipo ('receta' u 'orden') y el id vienen en el body.
const soloDocumentoPropio = (req, res, next) => {
  const { tipo, documento_id } = req.body;
  return comprobar(['receta', 'orden'].includes(tipo) ? tipo : '', documento_id, req, res, next);
};

module.exports = { soloCitaPropia, soloDocumentoPropio };
