import { Component, OnDestroy, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { MapaVisitaComponent } from '../../core/components/mapa-visita/mapa-visita.component';
import { FichaDoctor, Punto, VisitaDelPaciente, VisitasService } from '../../core/services/visitas.service';
import { hoyISO } from '../../core/utils/fecha.util';
import { formatoAmPm } from '../../core/utils/hora12.util';
import { distanciaAlDestino, distanciaLegible, haceCuanto, ubicacionVieja } from '../../core/utils/visita.util';

// Por encima de este margen el GPS puede senalar otra cuadra.
const PRECISION_MALA_M = 60;

// Publica: desde el enlace que recibio y con su fecha de nacimiento, el paciente
// dice donde lo visitan y ve por donde viene el doctor.
@Component({
  selector: 'app-visita-paciente',
  standalone: true,
  imports: [DatePipe, FormsModule, MapaVisitaComponent],
  templateUrl: './visita-paciente.component.html',
  styleUrl: './visita-paciente.component.css',
})
export class VisitaPacienteComponent implements OnDestroy {
  private readonly srv = inject(VisitasService);
  private readonly token = inject(ActivatedRoute).snapshot.paramMap.get('token') || '';

  readonly hoy = hoyISO();
  readonly formatoAmPm = formatoAmPm;
  readonly distanciaAlDestino = distanciaAlDestino;
  readonly distanciaLegible = distanciaLegible;
  readonly haceCuanto = haceCuanto;
  readonly ubicacionVieja = ubicacionVieja;

  fechaNacimiento = signal('');
  cargando = signal(false);
  error = signal('');
  fin = signal(''); // el enlace ya no sirve
  cita = signal<VisitaDelPaciente | null>(null);
  ficha = signal<FichaDoctor | null>(null);

  // ---------- Donde es la visita ----------
  eligiendo = signal(false);
  punto = signal<Punto | null>(null);
  referencias = signal('');
  buscando = signal(false);
  avisoPunto = signal('');

  private ultima = 0;
  private readonly reloj = setInterval(() => this.actualizar(), 5000);

  ngOnDestroy(): void { clearInterval(this.reloj); }

  continuar(): void {
    if (!this.fechaNacimiento() || this.cargando()) return;
    this.cargando.set(true);
    this.error.set('');
    this.srv.verComoPaciente(this.token, this.fechaNacimiento()).subscribe({
      next: (c) => {
        this.recibir(c);
        // Sin la ficha el mapa sirve igual: el fallo no se muestra.
        this.srv.doctorComoPaciente(this.token, this.fechaNacimiento()).subscribe({ next: (f) => this.ficha.set(f), error: () => {} });
        if (c.visita.fase === 'programada' && !c.visita.confirmada) this.elegirLugar();
      },
      error: (err) => this.fallar(err),
    });
  }

  private recibir(c: VisitaDelPaciente): void {
    this.cargando.set(false);
    this.ultima = Date.now();
    if (c.visita.fase === 'llego') this.eligiendo.set(false);
    this.cita.set(c);
  }

  private fallar(err: any): void {
    this.cargando.set(false);
    const mensaje = err?.error?.mensaje || 'No se pudo conectar. Revisa tu internet e inténtalo de nuevo.';
    if (err?.status === 404) this.fin.set(mensaje);
    else this.error.set(mensaje);
  }

  // Cada 10 segundos si el doctor viene en camino; si no, cada 30. Con la pagina
  // oculta no se pregunta.
  private actualizar(): void {
    const c = this.cita();
    if (!c || this.fin() || this.cargando() || document.hidden || c.visita.fase === 'llego') return;
    if (Date.now() - this.ultima < (c.visita.fase === 'en_camino' ? 9_000 : 29_000)) return;
    this.ultima = Date.now();
    this.srv.verComoPaciente(this.token, this.fechaNacimiento()).subscribe({
      next: (n) => { if (!this.cargando()) this.recibir(n); },
      error: (err) => { if (err?.status === 404) this.fallar(err); }, // sin internet: se reintenta
    });
  }

  elegirLugar(): void {
    const v = this.cita()!.visita;
    this.punto.set(v.destino);
    this.referencias.set(v.referencias || '');
    this.avisoPunto.set('');
    this.error.set('');
    this.eligiendo.set(true);
  }

  usarMiUbicacion(): void {
    this.avisoPunto.set('');
    if (!('geolocation' in navigator)) return this.avisoPunto.set('Este dispositivo no puede dar su ubicación. Toca el lugar en el mapa.');
    this.buscando.set(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        this.buscando.set(false);
        this.punto.set({ lat: p.coords.latitude, lng: p.coords.longitude });
        if (p.coords.accuracy > PRECISION_MALA_M) {
          this.avisoPunto.set(`Tu ubicación no es exacta: puede fallar por unos ${Math.round(p.coords.accuracy)} metros. Arrastra el punto hasta tu puerta.`);
        }
      },
      (e) => {
        this.buscando.set(false);
        this.avisoPunto.set(e.code === e.PERMISSION_DENIED
          ? 'No hay permiso para usar tu ubicación. Actívalo en el candado junto a la dirección de la página, o toca el lugar en el mapa.'
          : 'No se encontró tu ubicación. Enciende el GPS, o toca el lugar en el mapa.');
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  confirmarLugar(): void {
    this.cargando.set(true);
    this.error.set('');
    this.srv.confirmarLugar(this.token, this.fechaNacimiento(), this.punto()!, this.referencias()).subscribe({
      next: (c) => { this.eligiendo.set(false); this.recibir(c); },
      error: (err) => this.fallar(err),
    });
  }
}
