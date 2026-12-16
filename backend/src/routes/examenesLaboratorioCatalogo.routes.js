const router = require('express').Router();
const ctrl = require('../controllers/examenesLaboratorioCatalogo.controller');
const { requireAuth, requireEmpresa, requirePersonal, requirePermiso } = require('../middleware/auth');

// Mismo criterio que categoriasExamenesLaboratorio.routes.js (el rol
// 'paciente' no accede aqui).
router.use(requireAuth, requireEmpresa, requirePersonal);

router.get('/', ctrl.listar);
router.post('/', requirePermiso('examenes.crear'), ctrl.crear);
router.put('/:id', requirePermiso('examenes.editar'), ctrl.actualizar);
router.delete('/:id', requirePermiso('examenes.eliminar'), ctrl.eliminar);

module.exports = router;
