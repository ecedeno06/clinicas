const TIPOS_SANGRE = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

// '' borra el dato; null o ausente no lo toca.
const tipoSangreInvalido = (v) => v !== undefined && v !== null && v !== '' && !TIPOS_SANGRE.includes(v);

module.exports = { TIPOS_SANGRE, tipoSangreInvalido };
