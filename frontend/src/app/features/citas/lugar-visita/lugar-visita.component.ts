import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MapaSelectorComponent, UbicacionSeleccionada, extraerLatLng } from '../../../core/components/mapa-selector/mapa-selector.component';
import { DireccionPaciente, Paciente } from '../../../core/models/models';
import { LugarVisita, Visita, VisitasService } from '../../../core/services/visitas.service';
import { direccionPrincipal } from '../../../core/utils/direccion.util';

// visita sin definir: no se toca (lo pondra el paciente, o ya estaba puesto).
export interface LugarElegido { visita?: LugarVisita; error?: string; }

// A donde va el doctor en una cita a domicilio. Se propone la direccion principal
// del paciente, pero puede ser otro lugar, o dejarse para que el lo indique
// desde su enlace. Siempre es el paciente quien lo confirma.
@Component({
  selector: 'app-lugar-visita',
  standalone: true,
  imports: [FormsModule, MapaSelectorComponent],
  templateUrl: './lugar-visita.component.html',
})
export class LugarVisitaComponent {
  private readonly srv = inject(VisitasService);

  readonly paciente = input.required<Paciente | null>();
  // La cita que se edita, si ya era a domicilio.
  readonly citaId = input<string | null>(null);
  readonly cambio = output<LugarElegido>();

  // 'actual' (no cambiarlo) | 'paciente' (lo indica el) | 'otro' | id de una direccion
  opcion = signal('paciente');
  actual = signal<Visita | null>(null);
  punto = signal<UbicacionSeleccionada | null>(null);
  descripcion = signal('');
  autoriza = signal(false);

  constructor() {
    effect(() => {
      const [p, citaId] = [this.paciente(), this.citaId()];
      untracked(() => this.empezar(p, citaId));
    }, { allowSignalWrites: true });
    effect(() => this.cambio.emit(this.elegido()), { allowSignalWrites: true });
  }

  private empezar(p: Paciente | null, citaId: string | null): void {
    this.actual.set(null);
    this.punto.set(null);
    this.descripcion.set('');
    this.autoriza.set(false);
    const principal = direccionPrincipal(p);
    this.opcion.set(!citaId && principal && !this.motivoNoSirve(principal) ? principal.id! : 'paciente');
    if (!citaId) return;
    this.srv.ver(citaId).subscribe({
      next: (v) => {
        if (this.citaId() !== citaId || !v.destino) return;
        this.actual.set(v);
        this.opcion.set('actual');
      },
      error: () => {}, // se queda en «lo indica el paciente», que no cambia nada
    });
  }

  motivoNoSirve(d: DireccionPaciente): string {
    if (!extraerLatLng(d.google_maps_url)) return 'sin punto en el mapa';
    return d.comparte_ubicacion ? '' : 'sin permiso para compartirla';
  }

  nombre(d: DireccionPaciente): string {
    return [d.direccion || 'Dirección sin nombre', d.corregimiento, d.distrito].filter(Boolean).join(', ');
  }

  private elegido(): LugarElegido {
    const o = this.opcion();
    if (o === 'actual' || o === 'paciente') return {};
    if (o !== 'otro') return { visita: { direccion_id: o } };
    const p = this.punto();
    if (!p) return { error: 'Elige en el mapa el lugar de la visita.' };
    if (!this.autoriza()) return { error: 'Confirma que el paciente autoriza compartir ese lugar con el doctor.' };
    return { visita: { lat: p.lat, lng: p.lng, direccion: this.descripcion(), autoriza: true } };
  }
}
