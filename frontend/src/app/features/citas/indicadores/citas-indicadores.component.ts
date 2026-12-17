import { Component, computed, input, output } from '@angular/core';
import { Cita, EstadoCitaMostrado } from '../../../core/models/models';
import { hoyISO } from '../../../core/utils/fecha.util';
import { colorEstadoCita, estadoEfectivo } from '../calendario/calendario.util';

export interface PacienteElegido { id: string; nombre: string; }
export type FiltroCumple = '' | 'hoy' | 'mes';

const ESTADOS: { estado: EstadoCitaMostrado; nombre: string }[] = [
  { estado: 'atendida', nombre: 'Atendidas' },
  { estado: 'confirmada', nombre: 'Confirmadas' },
  { estado: 'pendiente', nombre: 'Pendientes' },
  { estado: 'vencida', nombre: 'Vencidas' },
  { estado: 'reagendar', nombre: 'Reagendar' },
  { estado: 'cancelada', nombre: 'Canceladas' },
  { estado: 'no_asistio', nombre: 'No asistió' },
];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const plural = (n: number) => `${n} ${n === 1 ? 'cita' : 'citas'}`;

export const cumpleEn = (c: Cita, cuando: FiltroCumple): boolean =>
  cuando === 'hoy' ? c.paciente_cumple === hoyISO().substring(5, 10)
    : !!c.paciente_cumple && c.paciente_cumple.substring(0, 2) === hoyISO().substring(5, 7);

// Graficos de la Lista de citas. Pulsar un elemento filtra la tabla; pulsarlo
// otra vez quita el filtro. Cada grafico recibe las citas sin SU propio filtro,
// para que al elegir una barra no desaparezcan las demas.
@Component({
  selector: 'app-citas-indicadores',
  standalone: true,
  templateUrl: './citas-indicadores.component.html',
  styleUrl: './citas-indicadores.component.css',
})
export class CitasIndicadoresComponent {
  citasEstado = input.required<Cita[]>();
  citasPacientes = input.required<Cita[]>();
  citasCumple = input.required<Cita[]>();
  estado = input('');
  pacienteId = input<string | null>(null);
  cumple = input<FiltroCumple>('');

  estadoElegido = output<EstadoCitaMostrado | ''>();
  pacienteElegido = output<PacienteElegido | null>();
  cumpleElegido = output<FiltroCumple>();

  porEstado = computed(() => {
    const cuenta = new Map<EstadoCitaMostrado, number>();
    for (const c of this.citasEstado()) { const e = estadoEfectivo(c); cuenta.set(e, (cuenta.get(e) ?? 0) + 1); }
    const total = this.citasEstado().length;
    const max = Math.max(1, ...cuenta.values());
    return ESTADOS.map(({ estado, nombre }) => {
      const n = cuenta.get(estado) ?? 0;
      return { estado, nombre, n, color: colorEstadoCita(estado), pct: (n / max) * 100, detalle: `${nombre}: ${plural(n)}, ${total ? Math.round((n / total) * 100) : 0}% del total` };
    });
  });

  // Por id: dos pacientes pueden llamarse igual.
  top = computed(() => {
    const grupos = new Map<string, { id: string; nombre: string; n: number; atendidas: number }>();
    for (const c of this.citasPacientes()) {
      const g = grupos.get(c.paciente_id) ?? { id: c.paciente_id, nombre: c.paciente_nombre ?? '', n: 0, atendidas: 0 };
      g.n++;
      if (c.estado === 'atendida') g.atendidas++;
      grupos.set(c.paciente_id, g);
    }
    const filas = [...grupos.values()].sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre)).slice(0, 10);
    return filas.map((g) => ({ ...g, pct: (g.n / filas[0].n) * 100, detalle: `${g.nombre}: ${plural(g.n)}, ${g.atendidas} ${g.atendidas === 1 ? 'atendida' : 'atendidas'}` }));
  });

  mes = computed(() => MESES[Number(hoyISO().substring(5, 7)) - 1]);
  cumpleaneros = computed(() => {
    const hoy = hoyISO().substring(5, 10);
    const unicos = new Map(this.citasCumple().filter((c) => cumpleEn(c, 'mes')).map((c) => [c.paciente_id, c]));
    return [...unicos.values()]
      .sort((a, b) => a.paciente_cumple!.localeCompare(b.paciente_cumple!) || (a.paciente_nombre ?? '').localeCompare(b.paciente_nombre ?? ''))
      .map((c) => ({ id: c.paciente_id, nombre: c.paciente_nombre ?? '', dia: Number(c.paciente_cumple!.substring(3)), hoy: c.paciente_cumple === hoy }));
  });
  cumplenHoy = computed(() => this.cumpleaneros().filter((p) => p.hoy).length);

  elegirPaciente(p: PacienteElegido): void {
    this.pacienteElegido.emit(this.pacienteId() === p.id ? null : { id: p.id, nombre: p.nombre });
  }
}
