const { registrarLog } = require('../utils/logs');

function notFound(req, res, next) {
  res.status(404).json({ mensaje: `Ruta no encontrada: ${req.originalUrl}` });
}

// Responde y deja el error en Logs con su stack: 'error' si es una falla
// nuestra, 'advertencia' si es un dato que el sistema rechazo.
function errorHandler(err, req, res, next) {
  console.error(err);

  const responder = (status, cuerpo) => {
    req.logRegistrado = true; // ya no lo repite registroActividad
    registrarLog(req, { nivel: status >= 500 ? 'error' : 'advertencia', mensaje: cuerpo.mensaje, status, err });
    return res.status(status).json(cuerpo);
  };

  if (err.code === '23505') {
    return responder(409, { mensaje: 'El registro ya existe (violacion de unicidad).', detalle: err.detail });
  }
  if (err.code === '23503') {
    return responder(409, { mensaje: 'Operacion invalida: referencia a un registro relacionado.', detalle: err.detail });
  }
  if (err.code === '23514') {
    return responder(400, { mensaje: 'Dato invalido: no cumple una restriccion de la tabla.', detalle: err.detail });
  }

  responder(err.status || 500, { mensaje: err.mensaje || err.message || 'Error interno del servidor' });
}

module.exports = { notFound, errorHandler };
