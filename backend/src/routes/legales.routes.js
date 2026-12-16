const router = require('express').Router();
const ctrl = require('../controllers/legales.controller');
const { requireAuth, requireSuperAdmin, requirePassword } = require('../middleware/auth');

router.get('/publico/:documento', ctrl.publico);

// Cualquier rol: cada quien acepta por si mismo.
router.use(requireAuth);
router.get('/estado', ctrl.estado);
router.post('/aceptar', ctrl.aceptar);

router.use(requireSuperAdmin);
router.get('/aceptaciones', ctrl.listarAceptaciones);
router.post('/aceptaciones/pendiente', requirePassword, ctrl.ponerPendiente);
router.get('/versiones/:id', ctrl.verVersion);
router.get('/textos/:documento', ctrl.verTextos);
router.put('/textos/:documento', ctrl.guardarBorrador);
router.delete('/textos/:documento', ctrl.descartarBorrador);
router.post('/textos/:documento/publicar', requirePassword, ctrl.publicar);

module.exports = router;
