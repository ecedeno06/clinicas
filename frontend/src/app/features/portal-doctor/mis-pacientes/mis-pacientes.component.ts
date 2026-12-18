import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MiPaciente } from '../../../core/models/models';
import { AuthService } from '../../../core/services/auth.service';
import { DoctoresService } from '../../../core/services/doctores.service';
import { formatoAmPm } from '../../../core/utils/hora12.util';
import { haceDiasISO, hoyISO } from '../../../core/utils/fecha.util';
import { MiHistorialComponent } from './mi-historial.component';
import { iniciales } from '../../citas/calendario/calendario.util';

const sinTildes = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

type Grupo = { id: string; nombre: string };
const EDADES: (Grupo & { hasta: number })[] = [
  { id: '0-17', nombre: '0 a 17', hasta: 17 },
  { id: '18-39', nombre: '18 a 39', hasta: 39 },
  { id: '40-59', nombre: '40 a 59', hasta: 59 },
  { id: '60+', nombre: '60 o más', hasta: Infinity },
];
const SEXOS: Grupo[] = [{ id: 'F', nombre: 'Mujeres' }, { id: 'M', nombre: 'Hombres' }, { id: 'Otro', nombre: 'Otro' }];
const ATENCIONES: Grupo[] = [
  { id: '30', nombre: 'Últimos 30 días' },
  { id: '6m', nombre: '1 a 6 meses' },
  { id: 'mas', nombre: 'Más de 6 meses' },
  { id: 'nunca', nombre: 'Sin consultas' },
];
const SIN_DATO: Grupo = { id: 'sin', nombre: 'Sin dato' };

export type FiltroCumple = '' | 'hoy' | 'mes';
type Filtro = 'edad' | 'sexo' | 'atencion' | 'cumple';

// Pacientes del doctor en todas las clinicas donde atiende, no solo la activa.
@Component({
  selector: 'app-mis-pacientes',
  standalone: true,
  imports: [FormsModule, RouterLink, MiHistorialComponent],
  templateUrl: './mis-pacientes.component.html',
  styleUrl: './mis-pacientes.component.css',
})
export class MisPacientesComponent {
  private readonly srv = inject(DoctoresService);
  private readonly auth = inject(AuthService);

  readonly iniciales = iniciales;
  readonly clinicaActiva = computed(() => this.auth.empresaActiva()?.empresa_id ?? null);

  readonly verHistorial = computed(() => this.auth.puede('historial.ver'));

  historialDe = signal<MiPaciente | null>(null);
  pacientes = signal<MiPaciente[] | null>(null);
  error = signal('');
  buscar = signal('');
  clinica = signal('');
  soloProxima = signal(false);
  soloReagendar = signal(false);
  edad = signal('');
  sexo = signal('');
  atencion = signal('');
  cumple = signal<FiltroCumple>('');

  constructor() { this.cargar(); }

  cargar(): void {
    this.error.set('');
    this.srv.misPacientes().subscribe({
      next: (data) => this.pacientes.set(data),
      error: (err) => this.error.set(err?.error?.mensaje || 'No se pudieron cargar tus pacientes.'),
    });
  }

  clinicas = computed(() => {
    const m = new Map((this.pacientes() ?? []).flatMap((p) => p.clinicas).map((c) => [c.empresa_id, c.empresa_nombre]));
    return [...m].map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre));
  });

  // Con una clinica elegida, la ultima y la proxima cita son las de esa clinica.
  private enClinica = computed(() => (this.pacientes() ?? []).flatMap((p) => {
    const suyas = p.clinicas.filter((c) => !this.clinica() || c.empresa_id === this.clinica());
    if (!suyas.length) return [];
    const ultima = suyas.filter((c) => c.ultima).sort((a, b) => b.ultima!.localeCompare(a.ultima!))[0];
    const proxima = suyas.filter((c) => c.proxima).sort((a, b) => a.proxima!.localeCompare(b.proxima!))[0];
    return [{
      ...p,
      ultima: ultima ? { cuando: ultima.ultima!, clinica: ultima.empresa_nombre } : null,
      proxima: proxima ? { cuando: proxima.proxima!, clinica: proxima.empresa_nombre } : null,
      reagendar: suyas.reduce((n, c) => n + (c.reagendar ?? 0), 0),
      aqui: p.clinicas.some((c) => c.empresa_id === this.clinicaActiva()),
    }];
  }));
  total = computed(() => this.enClinica().length);
  conProxima = computed(() => this.enClinica().filter((p) => p.proxima).length);
  porReagendar = computed(() => this.enClinica().filter((p) => p.reagendar).length);

  // Grupo de cada paciente en cada grafico.
  edadDe(p: MiPaciente): string { return p.edad === null ? 'sin' : EDADES.find((e) => p.edad! <= e.hasta)!.id; }
  sexoDe(p: MiPaciente): string { return p.sexo ?? 'sin'; }
  atencionDe(p: { ultima: { cuando: string } | null }): string {
    if (!p.ultima) return 'nunca';
    const dia = p.ultima.cuando.substring(0, 10);
    return dia >= haceDiasISO(30) ? '30' : dia >= haceDiasISO(182) ? '6m' : 'mas';
  }
  cumpleHoy(p: MiPaciente): boolean { return p.cumple === hoyISO().substring(5, 10); }
  cumpleEsteMes(p: MiPaciente): boolean { return !!p.cumple && p.cumple.substring(0, 2) === hoyISO().substring(5, 7); }
  readonly mes = computed(() => MESES[Number(hoyISO().substring(5, 7)) - 1]);

  private filtroTexto = computed(() => {
    const texto = sinTildes(this.buscar().trim());
    return { texto, digitos: texto.replace(/\D/g, '') };
  });

  // Cada grafico cuenta con todos los filtros menos el suyo, para que se pueda cambiar de barra.
  private pasa(p: ReturnType<typeof this.enClinica>[number], excepto?: Filtro): boolean {
    const { texto, digitos } = this.filtroTexto();
    return (!this.soloProxima() || !!p.proxima)
      && (!this.soloReagendar() || p.reagendar > 0)
      && (!texto || sinTildes(p.nombre).includes(texto) || (p.identificacion ?? '').toLowerCase().includes(texto)
        || (digitos.length > 2 && (p.telefono ?? '').replace(/\D/g, '').includes(digitos)))
      && (excepto === 'edad' || !this.edad() || this.edadDe(p) === this.edad())
      && (excepto === 'sexo' || !this.sexo() || this.sexoDe(p) === this.sexo())
      && (excepto === 'atencion' || !this.atencion() || this.atencionDe(p) === this.atencion())
      && (excepto === 'cumple' || !this.cumple() || (this.cumple() === 'hoy' ? this.cumpleHoy(p) : this.cumpleEsteMes(p)));
  }

  visibles = computed(() => this.enClinica().filter((p) => this.pasa(p)));

  // Los grupos de 'fijos' salen aunque esten en cero; el resto (Otro, Sin dato) solo si tienen pacientes.
  private barras(filtro: Filtro, grupos: Grupo[], fijos: string[], de: (p: any) => string, elegido: string) {
    const base = this.enClinica().filter((p) => this.pasa(p, filtro));
    const filas = [...grupos, SIN_DATO].map((g) => {
      const n = base.filter((p) => de(p) === g.id).length;
      return { ...g, n, detalle: g.nombre + ': ' + n + (n === 1 ? ' paciente' : ' pacientes') };
    }).filter((f) => f.n || f.id === elegido || fijos.includes(f.id));
    const max = Math.max(1, ...filas.map((f) => f.n));
    return filas.map((f) => ({ ...f, pct: Math.round((f.n / max) * 100) }));
  }
  porEdad = computed(() => this.barras('edad', EDADES, EDADES.map((e) => e.id), (p) => this.edadDe(p), this.edad()));
  porSexo = computed(() => this.barras('sexo', SEXOS, ['F', 'M'], (p) => this.sexoDe(p), this.sexo()));
  porAtencion = computed(() => this.barras('atencion', ATENCIONES, ATENCIONES.map((a) => a.id), (p) => this.atencionDe(p), this.atencion()));

  cumpleaneros = computed(() => this.enClinica().filter((p) => this.pasa(p, 'cumple') && this.cumpleEsteMes(p))
    .sort((a, b) => a.cumple!.localeCompare(b.cumple!) || a.nombre.localeCompare(b.nombre))
    .map((p) => ({ id: p.id, nombre: p.nombre, dia: Number(p.cumple!.substring(3)), hoy: this.cumpleHoy(p) })));
  cumplenHoy = computed(() => this.cumpleaneros().filter((p) => p.hoy).length);

  alternar(s: { (): string; set(v: any): void }, valor: string): void { s.set(s() === valor ? '' : valor); }
  verCumple(p: MiPaciente): void { this.alternar(this.cumple, this.cumpleHoy(p) ? 'hoy' : 'mes'); }

  hayFiltros = computed(() => !!(this.buscar().trim() || this.clinica() || this.soloProxima() || this.soloReagendar()
    || this.edad() || this.sexo() || this.atencion() || this.cumple()));

  limpiar(): void {
    this.buscar.set(''); this.clinica.set(''); this.soloProxima.set(false); this.soloReagendar.set(false);
    this.edad.set(''); this.sexo.set(''); this.atencion.set(''); this.cumple.set('');
  }

  fecha(cuando: string): string { return cuando.substring(0, 10).split('-').reverse().join('/'); }
  hora(cuando: string): string { return formatoAmPm(cuando.substring(11)); }
  whatsapp(p: MiPaciente): string { return 'https://wa.me/' + (p.telefono ?? '').replace(/\D/g, ''); }
}
