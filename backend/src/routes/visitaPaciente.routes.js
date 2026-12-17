const router = require('express').Router();
const ctrl = require('../controllers/visitaPaciente.controller');

// Publicas: las usa el paciente desde su enlace, sin sesion.
router.post('/ver', ctrl.validar, ctrl.ver);
router.post('/doctor', ctrl.validar, ctrl.doctor);
router.post('/lugar', ctrl.validar, ctrl.lugar);

module.exports = router;
