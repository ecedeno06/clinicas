const router = require('express').Router();
const ctrl = require('../controllers/documentosCompartidos.controller');
const { requireAuth, requireEmpresa, requirePermiso } = require('../middleware/auth');
const { soloCitaPropia, soloDocumentoPropio } = require('../middleware/citaPropia');

// Publica: la abre el paciente desde su telefono, sin sesion.
router.post('/ver', ctrl.ver);

router.use(requireAuth, requireEmpresa);
router.get('/', requirePermiso('historia_clinica.ver'), ctrl.listar);
router.post('/', requirePermiso('historia_clinica.crear'), soloDocumentoPropio, ctrl.crear);
router.delete('/:id', requirePermiso('historia_clinica.crear'), soloCitaPropia('enlace', 'id'), ctrl.anular);

module.exports = router;
