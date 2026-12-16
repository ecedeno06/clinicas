const router = require('express').Router();
const ctrl = require('../controllers/laboratorio.controller');
const { requireAuth, requireEmpresa, requirePermiso } = require('../middleware/auth');

// Router de gestion clinica (staff): el rol 'paciente' no accede aqui.
router.use(requireAuth, requireEmpresa);

// Ordenes pendientes de toda la clinica (card del tablero). Debe ir antes
// de '/:ordenId' para que Express no la confunda con un id.
router.get('/pendientes', requirePermiso('historia_clinica.ver'), ctrl.listarPendientes);

// Una orden de laboratorio puntual (no ligada a la ruta de la cita, porque
// una cita puede tener varias): confidencial, solo admin y doctor.
router.put('/:ordenId', requirePermiso('historia_clinica.editar'), ctrl.actualizar);
router.delete('/:ordenId', requirePermiso('historia_clinica.eliminar'), ctrl.eliminar);

module.exports = router;
