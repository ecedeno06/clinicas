const router = require('express').Router();
const ctrl = require('../controllers/videollamadaPaciente.controller');

// Publicas: las usa el paciente desde su enlace, sin sesion.
router.post('/ver', ctrl.validar, ctrl.ver);
router.post('/autorizar', ctrl.validar, ctrl.autorizarConsulta);
router.post('/entrar', ctrl.validar, ctrl.entrar);
router.post('/estado', ctrl.estado);

module.exports = router;
