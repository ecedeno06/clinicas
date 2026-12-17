import { Visita } from '../services/visitas.service';

// Pasado este tiempo la ubicacion ya no es de fiar: se dice de cuando es.
const VIEJA_SEG = 90;

export const ubicacionVieja = (v: Visita): boolean => (v.hace_segundos ?? 0) > VIEJA_SEG;

export function haceCuanto(segundos: number): string {
  if (segundos < 60) return 'hace un momento';
  const min = Math.floor(segundos / 60);
  return min < 60 ? `hace ${min} min` : 'hace más de una hora';
}

// En la etiqueta del doctor: "A 4.2 km del destino". Vacia si aun no se sabe.
export function distanciaAlDestino(v: Visita): string {
  if (!v.doctor || v.km === null) return '';
  if (v.cerca) return 'Está llegando';
  return `A ${v.aprox ? 'unos ' : ''}${v.km} km del destino`;
}

// "A 4.2 km, unos 12 min".
export function distanciaLegible(v: Visita): string {
  if (!v.doctor) return 'Esperando su ubicación...';
  if (v.cerca) return 'Está llegando';
  if (v.km === null || v.minutos === null) return 'Calculando la ruta...';
  return v.aprox ? `A unos ${v.km} km, ${v.minutos} min aprox.` : `A ${v.km} km, unos ${v.minutos} min`;
}
