import { Component, DestroyRef, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable } from 'rxjs';
import { MapaVisitaComponent } from '../mapa-visita/mapa-visita.component';
import { ConfirmService } from '../../services/confirm.service';
import { ToastService } from '../../services/toast.service';
import { ViajeService } from '../../services/viaje.service';
import { FichaDoctor, Visita, VisitasService } from '../../services/visitas.service';
import { distanciaAlDestino, distanciaLegible, haceCuanto, ubicacionVieja } from '../../utils/visita.util';

// Montado una vez en el layout: el panel de la visita a domicilio y, mientras el
// doctor viaja, la barra que recuerda que su ubicacion se esta compartiendo.
@Component({
  selector: 'app-panel-visita',
  standalone: true,
  imports: [DatePipe, MapaVisitaComponent],
  templateUrl: './panel-visita.component.html',
  styleUrl: './panel-visita.component.css',
})
export class PanelVisitaComponent {
  protected readonly srv = inject(VisitasService);
  protected readonly viaje = inject(ViajeService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  protected readonly visita = signal<Visita | null>(null);
  protected readonly ficha = signal<FichaDoctor | null>(null);
  protected readonly error = signal('');
  protected readonly ocupado = signal(false);
  protected readonly compartiendo = computed(() => !!this.viaje.viaje() && this.viaje.viaje()!.citaId === this.srv.abierta()?.citaId);

  protected readonly distanciaAlDestino = distanciaAlDestino;
  protected readonly distanciaLegible = distanciaLegible;
  protected readonly haceCuanto = haceCuanto;
  protected readonly ubicacionVieja = ubicacionVieja;

  private reloj?: ReturnType<typeof setInterval>;

  constructor() {
    this.viaje.reanudar();
    effect(() => {
      const abierta = this.srv.abierta();
      untracked(() => {
        clearInterval(this.reloj);
        this.visita.set(null);
        this.ficha.set(null);
        this.error.set('');
        if (!abierta) return;
        this.cargar();
        // Sin la ficha el mapa sirve igual: el fallo no se muestra.
        this.srv.doctor(abierta.citaId).subscribe({
          next: (f) => { if (this.srv.abierta()?.citaId === abierta.citaId) this.ficha.set(f); },
          error: () => {},
        });
        this.reloj = setInterval(() => this.cargar(), 10_000);
      });
    }, { allowSignalWrites: true });
    inject(DestroyRef).onDestroy(() => {
      clearInterval(this.reloj);
      this.srv.abierta.set(null);
      this.viaje.pausar();
    });
  }

  private cargar(): void {
    const id = this.srv.abierta()!.citaId;
    this.srv.ver(id).subscribe({
      next: (v) => { if (this.srv.abierta()?.citaId === id && !this.ocupado()) { this.visita.set(v); this.error.set(''); } },
      error: (err) => { if (this.srv.abierta()?.citaId === id) this.error.set(err?.error?.mensaje || 'No se pudo actualizar. Se intentará de nuevo.'); },
    });
  }

  @HostListener('document:keydown.escape')
  cerrar(): void { if (!this.confirm.estado()) this.srv.abierta.set(null); }

  verViaje(): void {
    const v = this.viaje.viaje()!;
    this.srv.abierta.set({ citaId: v.citaId, paciente: v.paciente, propia: true });
  }

  googleMapsUrl(v: Visita): string { return `https://www.google.com/maps/dir/?api=1&destination=${v.destino!.lat},${v.destino!.lng}`; }
  wazeUrl(v: Visita): string { return `https://waze.com/ul?ll=${v.destino!.lat},${v.destino!.lng}&navigate=yes`; }

  async salir(): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: '¿Vas en camino?',
      mensaje: 'El paciente y recepción verán tu ubicación hasta que pulses «Llegué». Solo se guarda la última, y se borra al llegar.',
      aceptar: 'Voy en camino',
    }))) return;
    this.hacer(this.srv.salir(this.srv.abierta()!.citaId), () => this.compartir());
  }

  // Desde otro telefono, o si el viaje quedo a medias.
  compartir(): void {
    const a = this.srv.abierta()!;
    this.viaje.empezar(a.citaId, a.paciente);
  }

  llegar(): void {
    this.hacer(this.srv.llegar(this.srv.abierta()!.citaId), () => {
      this.viaje.terminar();
      this.toast.exito('Llegada registrada. Ya no compartes tu ubicación.');
    });
  }

  async cancelarSalida(): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: '¿Todavía no sales?',
      mensaje: 'Dejarás de compartir tu ubicación. Podrás volver a pulsar «Voy en camino».',
      aceptar: 'Cancelar la salida',
    }))) return;
    this.hacer(this.srv.cancelarSalida(this.srv.abierta()!.citaId), () => this.viaje.terminar());
  }

  private hacer(accion: Observable<Visita>, listo: () => void): void {
    this.ocupado.set(true);
    accion.subscribe({
      next: (v) => { this.ocupado.set(false); this.visita.set(v); listo(); },
      error: (err) => { this.ocupado.set(false); this.toast.errorHttp(err, 'No se pudo completar la acción'); this.cargar(); },
    });
  }
}
