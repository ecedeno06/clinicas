const router = require('express').Router();
const ctrl = require('../controllers/campanas.controller');
const { requireAuth, requireEmpresa, requirePermiso } = require('../middleware/auth');

// Gestion de campanas: por ahora solo admin (super-admin con clinica
// seleccionada, o el administrador de esa misma clinica). Una vista de
// solo-lectura para doctores queda para la Fase 2 (UI).
router.use(requireAuth, requireEmpresa);

router.get('/', requirePermiso('campanas.ver', 'reportes.ver'), ctrl.listar);
router.get('/:id', requirePermiso('campanas.ver'), ctrl.obtener);
router.post('/', requirePermiso('campanas.crear'), ctrl.crear);
router.put('/:id', requirePermiso('campanas.editar'), ctrl.actualizar);
router.put('/:id/estado', requirePermiso('campanas.editar'), ctrl.cambiarEstado);

router.get('/:id/doctores', requirePermiso('campanas.ver'), ctrl.listarDoctores);
router.post('/:id/doctores', requirePermiso('campanas.editar'), ctrl.invitarDoctor);
router.put('/:id/doctores/:doctorId', requirePermiso('campanas.editar'), ctrl.actualizarDoctor);
router.delete('/:id/doctores/:doctorId', requirePermiso('campanas.editar'), ctrl.quitarDoctor);

module.exports = router;
