import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MiPaciente } from '../../../core/models/models';
import { AuthService } from '../../../core/services/auth.service';
import { DoctoresService } from '../../../core/services/doctores.service';
import { formatoAmPm } from '../../../core/utils/hora12.util';
import { MiHistorialComponent } from './mi-historial.component';
import { iniciales } from '../../citas/calendario/calendario.util';

const sinTildes = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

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
      aqui: p.clinicas.some((c) => c.empresa_id === this.clinicaActiva()),
    }];
  }));
  total = computed(() => this.enClinica().length);
  conProxima = computed(() => this.enClinica().filter((p) => p.proxima).length);

  visibles = computed(() => {
    const texto = sinTildes(this.buscar().trim());
    const digitos = texto.replace(/\D/g, '');
    return this.enClinica().filter((p) =>
      (!this.soloProxima() || p.proxima)
      && (!texto || sinTildes(p.nombre).includes(texto) || (p.identificacion ?? '').toLowerCase().includes(texto)
        || (digitos.length > 2 && (p.telefono ?? '').replace(/\D/g, '').includes(digitos))));
  });
  hayFiltros = computed(() => !!(this.buscar().trim() || this.clinica() || this.soloProxima()));

  limpiar(): void { this.buscar.set(''); this.clinica.set(''); this.soloProxima.set(false); }

  fecha(cuando: string): string { return cuando.substring(0, 10).split('-').reverse().join('/'); }
  hora(cuando: string): string { return formatoAmPm(cuando.substring(11)); }
  whatsapp(p: MiPaciente): string { return 'https://wa.me/' + (p.telefono ?? '').replace(/\D/g, ''); }
}
