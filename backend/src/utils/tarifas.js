const { pool } = require('../config/db');

// Tarifas de consulta (migracion 074): cada doctor tiene en cada clinica un
// precio presencial, por video y a domicilio. null = sin definir.
const CAMPOS_PRECIO = ['precio_presencial', 'precio_virtual', 'precio_domicilio'];

// undefined: no vino (no se cambia). '' o null: se borra. Si no, un numero >= 0.
function leerPrecio(v) {
  if (v === undefined) return { valor: undefined };
  if (v === null || v === '') return { valor: null };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 999999) return { error: 'Revisa la tarifa: debe ser un número de 0 en adelante' };
  return { valor: Math.round(n * 100) / 100 };
}

// Los precios de un body, solo los que vinieron, o { error }.
function leerPrecios(body) {
  const precios = {};
  for (const campo of CAMPOS_PRECIO) {
    const { valor, error } = leerPrecio(body?.[campo]);
    if (error) return { error };
    if (valor !== undefined) precios[campo] = valor;
  }
  return { precios };
}

async function guardarPrecios(ejecutor, doctorId, empresaId, precios) {
  const campos = Object.keys(precios);
  if (!campos.length) return;
  await ejecutor.query(
    `update doctores_empresas set ${campos.map((c, i) => `${c} = $${i + 3}`).join(', ')} where doctor_id = $1 and empresa_id = $2`,
    [doctorId, empresaId, ...Object.values(precios)]
  );
}

const campoPorModalidad = ({ es_virtual, es_domicilio }) => (es_virtual ? 'precio_virtual' : es_domicilio ? 'precio_domicilio' : 'precio_presencial');

// La tarifa del doctor en la clinica para esa modalidad, o null.
async function tarifaDoctor(empresaId, doctorId, modalidad) {
  const { rows: [r] } = await pool.query(
    `select ${campoPorModalidad(modalidad)} as precio from doctores_empresas where doctor_id = $1 and empresa_id = $2`,
    [doctorId, empresaId]
  );
  return r?.precio == null ? null : Number(r.precio);
}

const formatoPrecio = (p) => `$${Number(p).toFixed(2)}`;

module.exports = { CAMPOS_PRECIO, leerPrecio, leerPrecios, guardarPrecios, tarifaDoctor, formatoPrecio };
