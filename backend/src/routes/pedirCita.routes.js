const router = require('express').Router();
const ctrl = require('../controllers/pedirCita.controller');
const { crearRateLimit } = require('../middleware/rateLimit');
const { ipDe } = require('../utils/intentosLogin');

// Publicas: pedir una cita sin ser paciente. Cada solicitud manda un correo, de
// ahi el tope por conexion (ademas del diario por correo y por clinica).
const porConexion = (limite) => crearRateLimit({ limite, ventanaMs: 60 * 60 * 1000, obtenerClave: ipDe });

router.get('/:codigo', ctrl.pagina, ctrl.ver);
router.post('/:codigo', porConexion(20), ctrl.pagina, ctrl.crear);
router.post('/:codigo/reenviar', porConexion(20), ctrl.pagina, ctrl.reenviar);
router.post('/:codigo/confirmar', porConexion(60), ctrl.pagina, ctrl.confirmar);

module.exports = router;
