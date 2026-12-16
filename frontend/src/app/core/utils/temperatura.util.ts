// Clasificacion de temperatura corporal (°C, adultos, toma oral/axilar):
// fiebre desde 38.0; entre 37.3 y 37.9, febricula.
export function clasificarTemperatura(t: number): { etiqueta: string; clase: string } {
  if (t < 35) return { etiqueta: 'Hipotermia', clase: 'badge-red' };
  if (t < 36) return { etiqueta: 'Baja', clase: 'badge-amber' };
  if (t < 37.3) return { etiqueta: 'Normal', clase: 'badge-green' };
  if (t < 38) return { etiqueta: 'Febrícula', clase: 'badge-amber' };
  return { etiqueta: 'Fiebre', clase: 'badge-red' };
}
