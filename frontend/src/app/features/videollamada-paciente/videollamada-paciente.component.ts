import { Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { VideollamadaComponent } from '../../core/components/videollamada/videollamada.component';
import { SalaVideollamada } from '../../core/models/models';
import { CitaPorVideo, VideollamadaPacienteService } from '../../core/services/videollamadaPaciente.service';
import { hoyISO } from '../../core/utils/fecha.util';
import { formatoAmPm } from '../../core/utils/hora12.util';

// Publica: el paciente entra a su videollamada desde el enlace que recibio,
// solo con su fecha de nacimiento. No muestra nada mas de su ficha.
@Component({
  selector: 'app-videollamada-paciente',
  standalone: true,
  imports: [DatePipe, FormsModule, VideollamadaComponent],
  templateUrl: './videollamada-paciente.component.html',
  styleUrl: './videollamada-paciente.component.css',
})
export class VideollamadaPacienteComponent implements OnDestroy {
  private readonly srv = inject(VideollamadaPacienteService);
  private readonly token = inject(ActivatedRoute).snapshot.paramMap.get('token') || '';
  private readonly vista = viewChild<ElementRef<HTMLVideoElement>>('vista');

  readonly hoy = hoyISO();
  readonly formatoAmPm = formatoAmPm;

  fechaNacimiento = signal('');
  cargando = signal(false);
  error = signal('');
  // El enlace ya no sirve, o la consulta termino: no hay nada mas que hacer.
  fin = signal('');
  cita = signal<CitaPorVideo | null>(null);
  sala = signal<SalaVideollamada | null>(null);

  // ---------- Cuenta regresiva ----------
  private ahora = signal(Date.now());
  private entraDesde = signal(0);
  private readonly reloj = setInterval(() => this.ahora.set(Date.now()), 1000);
  faltan = computed(() => Math.max(0, Math.ceil((this.entraDesde() - this.ahora()) / 1000)));
  cuenta = computed(() => {
    const s = this.faltan();
    const dias = Math.floor(s / 86400);
    const dos = (n: number) => String(n).padStart(2, '0');
    const horas = `${dos(Math.floor(s / 3600) % 24)}:${dos(Math.floor(s / 60) % 60)}:${dos(s % 60)}`;
    return dias ? `${dias} ${dias === 1 ? 'día' : 'días'} y ${horas}` : horas;
  });

  // ---------- Prueba de camara y microfono ----------
  probando = signal(false);
  errorPrueba = signal('');
  nivel = signal(0);
  private medios?: MediaStream;
  private audio?: AudioContext;
  private medidor?: ReturnType<typeof setInterval>;

  ngOnDestroy(): void {
    clearInterval(this.reloj);
    this.terminarPrueba();
  }

  continuar(): void {
    if (!this.fechaNacimiento() || this.cargando()) return;
    this.cargando.set(true);
    this.error.set('');
    this.srv.ver(this.token, this.fechaNacimiento()).subscribe({
      next: (c) => {
        this.entraDesde.set(Date.now() + c.faltan_segundos * 1000);
        this.ahora.set(Date.now());
        this.cita.set(c);
        this.cargando.set(false);
      },
      error: (err) => this.fallar(err),
    });
  }

  autorizar(version: string): void {
    this.cargando.set(true);
    this.error.set('');
    this.srv.autorizar(this.token, this.fechaNacimiento(), version).subscribe({
      next: () => { this.cargando.set(false); this.continuar(); },
      error: (err) => this.fallar(err),
    });
  }

  private fallar(err: any): void {
    this.cargando.set(false);
    const mensaje = err?.error?.mensaje || 'No se pudo conectar. Revisa tu internet e inténtalo de nuevo.';
    if (err?.status === 404) this.fin.set(mensaje);
    else this.error.set(mensaje);
  }

  entrar(): void {
    this.terminarPrueba(); // la llamada necesita la camara libre
    this.sala.set(this.srv.sala(this.token, this.fechaNacimiento()));
  }

  // Salio de la llamada: puede volver mientras la consulta siga. Se vuelve a
  // pedir la cita por si cambio la hora.
  alSalir(): void {
    this.sala.set(null);
    this.continuar();
  }

  alTerminar(): void {
    this.sala.set(null);
    this.fin.set('La consulta terminó. Ya puedes cerrar esta página.');
  }

  async probar(): Promise<void> {
    this.errorPrueba.set('');
    this.probando.set(true);
    try {
      const medios = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (!this.probando()) return medios.getTracks().forEach((t) => t.stop());
      this.medios = medios;
      this.vista()!.nativeElement.srcObject = medios;
      this.audio = new AudioContext();
      const analizador = this.audio.createAnalyser();
      this.audio.createMediaStreamSource(medios).connect(analizador);
      const datos = new Uint8Array(analizador.fftSize);
      this.medidor = setInterval(() => {
        analizador.getByteTimeDomainData(datos);
        this.nivel.set(Math.min(100, Math.max(...datos.map((d) => Math.abs(d - 128))) * 2));
      }, 120);
    } catch (err: any) {
      this.terminarPrueba();
      this.errorPrueba.set(err?.name === 'NotAllowedError'
        ? 'No hay permiso para usar la cámara y el micrófono. Actívalos en el candado junto a la dirección de la página y prueba otra vez.'
        : 'No se pudo abrir la cámara o el micrófono. Cierra otras aplicaciones que los usen y prueba otra vez.');
    }
  }

  terminarPrueba(): void {
    clearInterval(this.medidor);
    this.medios?.getTracks().forEach((t) => t.stop());
    this.audio?.close();
    this.medios = this.audio = undefined;
    this.nivel.set(0);
    this.probando.set(false);
  }
}
