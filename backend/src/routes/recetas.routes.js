const router = require('express').Router();
const ctrl = require('../controllers/recetas.controller');
const { requireAuth, requireEmpresa, requirePermiso } = require('../middleware/auth');

// Router de gestion clinica (staff): el rol 'paciente' no accede aqui.
router.use(requireAuth, requireEmpresa);

// Una receta puntual (no ligada a la ruta de la cita, porque una cita puede
// tener varias): confidencial, solo admin y doctor.
router.put('/:recetaId', requirePermiso('historia_clinica.editar'), ctrl.actualizar);
router.delete('/:recetaId', requirePermiso('historia_clinica.eliminar'), ctrl.eliminar);

module.exports = router;
