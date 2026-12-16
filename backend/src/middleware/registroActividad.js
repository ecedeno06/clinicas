const { registrarLog } = require('../utils/logs');

// Deja en Logs lo que el sistema rechazo ('advertencia', con el mismo mensaje
// que vio el usuario) y las fallas que un controller responde por su cuenta
// ('error'). Los errores que pasan por errorHandler los registra el mismo,
// con su stack, y marca req.logRegistrado para no duplicar. Los exitos los
// registra el frontend al mostrarlos (ToastService).

// Trafico automatico, sin valor de diagnostico.
const IGNORAR = /^\/api\/(notificaciones|logs|auth\/refresh)(\/|$)/;
const ES_LOGIN = /^\/api\/auth\/(login|2fa\/verify-login)$/;

function registroActividad(req, res, next) {
  const camino = req.originalUrl.split('?')[0];
  if (IGNORAR.test(camino)) return next();

  let mensaje;
  const jsonOriginal = res.json.bind(res);
  res.json = (cuerpo) => {
    if (res.statusCode >= 400) mensaje = cuerpo?.mensaje;
    return jsonOriginal(cuerpo);
  };

  res.on('finish', () => {
    const status = res.statusCode;
    if (req.logRegistrado || status < 400) return;
    if (status >= 500) return registrarLog(req, { nivel: 'error', mensaje, status });
    // Un 404 o 403 al consultar es navegacion normal; lo que interesa es lo
    // que alguien intento guardar y no pudo.
    if (req.method === 'GET') return;
    // Un 401 fuera del login es solo un token vencido: el frontend lo renueva.
    if (status === 401 && !ES_LOGIN.test(camino)) return;
    registrarLog(req, { nivel: 'advertencia', mensaje: mensaje || `Operacion rechazada (${status})`, status });
  });

  next();
}

module.exports = { registroActividad };
