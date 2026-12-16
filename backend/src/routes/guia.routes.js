const router = require('express').Router();
const ctrl = require('../controllers/guia.controller');
const { requireAuth } = require('../middleware/auth');

router.use(requireAuth);
router.get('/progreso', ctrl.progreso);

module.exports = router;
