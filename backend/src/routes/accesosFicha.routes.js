const router = require('express').Router();
const ctrl = require('../controllers/accesosFicha.controller');
const { requireAuth, requireEmpresa, requirePermiso } = require('../middleware/auth');

router.get('/', requireAuth, requireEmpresa, requirePermiso('accesos.ver'), ctrl.listar);

module.exports = router;
