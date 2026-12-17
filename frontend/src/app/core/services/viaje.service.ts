import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';
import { ToastService } from './toast.service';
import { Punto, VisitasService } from './visitas.service';

const CLAVE = 'clinica_viaje';
const CADA_MS = 10_000;

interface Viaje { citaId: string; paciente: string; usuario: string; }

// El doctor comparte su ubicacion mientras va a una visita a domicilio, desde
// «Voy en camino» hasta «Llegué». Sigue aunque cambie de pantalla dentro del
// sistema, pero el navegador la detiene con la pantalla apagada o en otra
// aplicacion: por eso se pide mantenerla encendida. Si el telefono cierra la
// pagina, al volver a abrirla continua.
@Injectable({ providedIn: 'root' })
export class ViajeService {
  private readonly srv = inject(VisitasService);
  private readonly auth = inject(AuthService);
  private readonly sesion = inject(SessionService);
  private readonly toast = inject(ToastService);

  readonly viaje = signal<Viaje | null>(null);
  readonly error = signal('');

  private vigilancia?: number;
  private reloj?: ReturnType<typeof setInterval>;
  private ultima?: { punto: Punto; cuando: number };
  private enviando = false;
  private pantalla?: WakeLockSentinel;
  private readonly alVolver = () => { if (document.visibilityState === 'visible') this.mantenerPantalla(); };

  empezar(citaId: string, paciente: string): void {
    this.pausar();
    const viaje = { citaId, paciente, usuario: this.auth.usuario()!.id };
    localStorage.setItem(CLAVE, JSON.stringify(viaje));
    this.vigilar(viaje);
  }

  // Al abrir el sistema: si quedo un viaje a medias de este mismo usuario.
  reanudar(): void {
    try {
      const v: Viaje | null = JSON.parse(localStorage.getItem(CLAVE) || 'null');
      if (v?.citaId && v.usuario === this.auth.usuario()?.id) this.vigilar(v);
    } catch { localStorage.removeItem(CLAVE); }
  }

  terminar(): void {
    localStorage.removeItem(CLAVE);
    this.pausar();
  }

  // Deja de enviar sin dar el viaje por terminado (al cerrar la sesion).
  pausar(): void {
    if (this.vigilancia !== undefined) navigator.geolocation.clearWatch(this.vigilancia);
    clearInterval(this.reloj);
    document.removeEventListener('visibilitychange', this.alVolver);
    this.pantalla?.release().catch(() => {});
    this.vigilancia = this.ultima = this.pantalla = undefined;
    this.error.set('');
    this.viaje.set(null);
  }

  private vigilar(viaje: Viaje): void {
    this.viaje.set(viaje);
    if (!('geolocation' in navigator)) return this.error.set('Este dispositivo no puede compartir su ubicación.');
    this.vigilancia = navigator.geolocation.watchPosition(
      (p) => this.recibir(p),
      (e) => {
        if (e.code === e.PERMISSION_DENIED) this.error.set('No hay permiso para usar tu ubicación. Actívalo en el candado junto a la dirección de la página.');
        else if (!this.ultima) this.error.set('No se encuentra tu ubicación. Revisa que el GPS esté encendido.');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
    );
    this.reloj = setInterval(() => {
      // Conducir sin tocar la pantalla tambien es estar activo.
      this.sesion.extenderSesion();
      // Parado en un semaforo el GPS no avisa: se le pregunta, para no mandar
      // como reciente una posicion vieja.
      if (this.ultima && Date.now() - this.ultima.cuando > 2 * CADA_MS) {
        navigator.geolocation.getCurrentPosition((p) => this.recibir(p), () => {}, { enableHighAccuracy: true, timeout: 8000 });
      } else this.enviar();
    }, CADA_MS);
    document.addEventListener('visibilitychange', this.alVolver);
    this.mantenerPantalla();
  }

  private recibir(p: GeolocationPosition): void {
    if (!this.viaje()) return;
    const primera = !this.ultima || Date.now() - this.ultima.cuando > 2 * CADA_MS;
    this.ultima = { punto: { lat: p.coords.latitude, lng: p.coords.longitude }, cuando: Date.now() };
    if (primera) this.enviar();
  }

  private enviar(): void {
    const v = this.viaje();
    if (!v || !this.ultima || this.enviando) return;
    this.enviando = true;
    this.srv.enviarUbicacion(v.citaId, this.ultima.punto).subscribe({
      next: ({ activa }) => {
        this.enviando = false;
        if (this.viaje() !== v) return;
        this.error.set('');
        if (activa) return;
        this.terminar();
        this.srv.cambios.next();
        this.toast.advertencia('La visita ya no está en curso: dejaste de compartir tu ubicación.');
      },
      error: (err) => {
        this.enviando = false;
        if (this.viaje() !== v) return;
        if (err?.status === 403 || err?.status === 404) return this.terminar();
        this.error.set('Sin conexión: tu ubicación no se está actualizando.');
      },
    });
  }

  private async mantenerPantalla(): Promise<void> {
    try { this.pantalla = await navigator.wakeLock.request('screen'); } catch { return; } // sin soporte: sigue igual
    if (!this.viaje()) this.pantalla?.release().catch(() => {});
  }
}
