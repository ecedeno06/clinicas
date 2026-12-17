const crypto = require('crypto');

// Para los enlaces que se mandan por WhatsApp: corto y solo con letras y
// numeros, para que lo marque entero (80 bits al azar; ademas cada enlace pide
// la fecha de nacimiento y admite MAX_INTENTOS).
const LETRAS = 'abcdefghijkmnpqrstuvwxyz23456789';
const nuevoToken = () => Array.from(crypto.randomBytes(16), (b) => LETRAS[b % 32]).join('');

const MAX_INTENTOS = 5;
const avisoIntentos = (usados) => {
  const quedan = MAX_INTENTOS - usados;
  return `La fecha no coincide. Te ${quedan === 1 ? 'queda 1 intento' : `quedan ${quedan} intentos`}.`;
};

module.exports = { nuevoToken, MAX_INTENTOS, avisoIntentos };
