import { Component, ElementRef, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { IAgoraRTC, IAgoraRTCClient, ICameraVideoTrack, IMicrophoneAudioTrack } from 'agora-rtc-sdk-ng';
import { SessionService } from '../../services/session.service';
import { EstadoVideollamada, SalaVideollamada } from '../../models/models';

type Estado = 'conectando' | 'esperando' | 'en_llamada' | 'salio' | 'error';

// Videollamada de una cita virtual. La usan el doctor (flotante, encima de la
// consulta, para seguir escribiendo) y el paciente (pantalla completa). Se
// conecta al aparecer y sale de la sala al desaparecer.
@Component({
  selector: 'app-videollamada',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './videollamada.component.html',
  styleUrl: './videollamada.component.css',
})
export class VideollamadaComponent implements OnInit, OnDestroy {
  @Input({ required: true }) sala!: SalaVideollamada;
  @Input() flotante = false;
  @Output() cerrar = new EventEmitter<void>();
  // La consulta se finalizo (o cancelo, o paso la hora): ya no se puede volver.
  @Output() terminada = new EventEmitter<EstadoVideollamada>();

  @ViewChild('otro', { static: true }) private otro!: ElementRef<HTMLElement>;
  @ViewChild('yo', { static: true }) private yo!: ElementRef<HTMLElement>;

  estado = signal<Estado>('conectando');
  error = signal('');
  faltaAutorizacion = signal(false);
  con = signal('');
  reconectando = signal(false);
  otroConVideo = signal(false);
  microfono = signal(true);
  camara = signal(false);
  abriendoCamara = signal(false);
  // Por que no se pudo abrir la camara; '' si no hubo problema.
  avisoCamara = signal('');
  sinSonido = signal(false);
  ampliada = signal(false);

  private agora?: IAgoraRTC;
  private cliente?: IAgoraRTCClient;
  private mic?: IMicrophoneAudioTrack;
  private cam?: ICameraVideoTrack;
  // Cada intento tiene su numero: si se sale o se reintenta a medio conectar,
  // el anterior se entera y suelta lo que haya abierto.
  private intento = 0;

  private actividad?: ReturnType<typeof setInterval>;
  private vigilancia?: ReturnType<typeof setInterval>;

  constructor(private sesion: SessionService) {}

  ngOnInit(): void {
    this.conectar();
    // Conversar sin tocar el raton tambien es estar activo: sin esto la sesion
    // se cerraria por inactividad a media consulta.
    this.actividad = setInterval(() => {
      if (this.estado() === 'en_llamada' || this.estado() === 'esperando') this.sesion.extenderSesion();
    }, 30_000);
    this.vigilancia = setInterval(() => this.comprobar(), 10_000);
  }

  ngOnDestroy(): void {
    clearInterval(this.actividad);
    clearInterval(this.vigilancia);
    this.soltar();
  }

  // Cada 10 segundos y en cuanto el otro sale: quien finaliza la consulta sale
  // despues de guardarla, asi que al otro se le cierra al momento.
  private async comprobar(): Promise<void> {
    const n = this.intento;
    if (this.estado() === 'error') return;
    try {
      const e = await firstValueFrom(this.sala.estado);
      if (n !== this.intento || e.activa) return;
      this.soltar();
      this.terminada.emit(e);
    } catch { /* sin internet por un momento: se vuelve a intentar */ }
  }

  async conectar(): Promise<void> {
    await this.soltar();
    const n = this.intento;
    const vigente = () => n === this.intento;
    this.estado.set('conectando');
    this.faltaAutorizacion.set(false);
    this.otroConVideo.set(false);
    this.reconectando.set(false);
    try {
      const acceso = await firstValueFrom(this.sala.entrar);
      this.con.set(acceso.con);
      // Pesa mucho: se descarga solo al entrar a una videollamada.
      const Agora = (await import('agora-rtc-sdk-ng')).default;
      if (!vigente()) return;
      this.agora = Agora;
      Agora.setLogLevel(3);
      Agora.onAutoplayFailed = () => this.sinSonido.set(true);

      const mic = await Agora.createMicrophoneAudioTrack();
      if (!vigente()) return mic.close();
      this.mic = mic;
      this.microfono.set(true);
      // Sin camara se puede seguir, solo con voz.
      const cam = await this.abrirCamara();
      if (!vigente()) return;

      const cliente = this.crearCliente(Agora, vigente);
      this.cliente = cliente;
      await cliente.join(acceso.app_id, acceso.canal, acceso.token, acceso.uid);
      if (!vigente()) return void cliente.leave();
      if (this.estado() === 'conectando') this.estado.set('esperando');
      await cliente.publish(cam ? [mic, cam] : [mic]);
    } catch (err) {
      if (vigente()) this.fallar(err);
    }
  }

  private crearCliente(Agora: IAgoraRTC, vigente: () => boolean): IAgoraRTCClient {
    const cliente = Agora.createClient({ mode: 'rtc', codec: 'vp8' });
    cliente.on('user-joined', () => { if (vigente()) this.estado.set('en_llamada'); });
    cliente.on('user-left', () => {
      if (!vigente()) return;
      this.otroConVideo.set(false);
      this.estado.set('salio');
      this.comprobar();
    });
    cliente.on('user-published', async (usuario, tipo) => {
      try {
        await cliente.subscribe(usuario, tipo);
      } catch { return; } // salio justo en ese momento
      if (!vigente()) return;
      if (tipo === 'audio') usuario.audioTrack?.play();
      if (tipo === 'video') {
        usuario.videoTrack?.play(this.otro.nativeElement);
        this.otroConVideo.set(true);
      }
    });
    cliente.on('user-unpublished', (_, tipo) => { if (vigente() && tipo === 'video') this.otroConVideo.set(false); });
    cliente.on('connection-state-change', (actual, _, razon) => {
      if (!vigente()) return;
      this.reconectando.set(actual === 'RECONNECTING');
      if (actual === 'DISCONNECTED' && razon !== 'LEAVE' && this.estado() !== 'conectando') {
        this.fallar({ code: razon });
      }
    });
    return cliente;
  }

  private fallar(err: any): void {
    this.soltar();
    this.faltaAutorizacion.set(err?.error?.codigo === 'falta_autorizacion');
    const porCodigo: Record<string, string> = {
      PERMISSION_DENIED: 'No hay permiso para usar el micrófono. Actívalo en el candado junto a la dirección de la página y reintenta.',
      DEVICE_NOT_FOUND: 'No se encontró un micrófono. Conecta uno y reintenta.',
      NOT_READABLE: 'Otra aplicación está usando el micrófono. Ciérrala y reintenta.',
      NOT_SUPPORTED: 'Este navegador no permite videollamadas. Prueba con Chrome, Edge o Safari actualizados.',
      UID_BANNED: 'Entraste a esta videollamada desde otro dispositivo o pestaña.',
      UID_CONFLICT: 'Entraste a esta videollamada desde otro dispositivo o pestaña.',
      TOKEN_EXPIRE: 'Terminó el tiempo de esta cita.',
    };
    this.error.set(err?.error?.mensaje || porCodigo[err?.code] || 'No se pudo conectar la videollamada. Revisa tu internet y reintenta.');
    this.estado.set('error');
  }

  private async soltar(): Promise<void> {
    this.intento++;
    this.mic?.close();
    this.cam?.close();
    const cliente = this.cliente;
    this.mic = this.cam = this.cliente = undefined;
    this.camara.set(false);
    this.avisoCamara.set('');
    await cliente?.leave().catch(() => {});
  }

  async alternarMicrofono(): Promise<void> {
    const encender = !this.microfono();
    await this.mic?.setMuted(!encender);
    this.microfono.set(encender);
  }

  // Abre la camara y la muestra en la esquina. Si no se puede, lo explica y
  // devuelve undefined: la llamada sigue con voz y se puede reintentar.
  private async abrirCamara(): Promise<ICameraVideoTrack | undefined> {
    const n = this.intento;
    this.avisoCamara.set('');
    try {
      const cam = await this.agora!.createCameraVideoTrack();
      if (n !== this.intento) { cam.close(); return undefined; }
      // Otro programa se la quedo, o la desconectaron, a media llamada.
      cam.on('track-ended', () => { if (this.cam === cam) this.perderCamara({ code: 'NOT_READABLE' }); });
      this.cam = cam;
      this.camara.set(true);
      cam.play(this.yo.nativeElement);
      return cam;
    } catch (err) {
      if (n === this.intento) this.perderCamara(err);
      return undefined;
    }
  }

  private perderCamara(err: any): void {
    const cam = this.cam;
    this.cam = undefined;
    this.camara.set(false);
    if (cam) {
      this.cliente?.unpublish(cam).catch(() => {});
      cam.close();
    }
    const porCodigo: Record<string, string> = {
      PERMISSION_DENIED: 'Tu cámara no tiene permiso. Actívalo en el candado junto a la dirección de la página.',
      DEVICE_NOT_FOUND: 'No se encontró una cámara. Sigues solo con voz.',
      NOT_READABLE: 'Tu cámara la está usando otra ventana o programa.',
    };
    console.warn('[Videollamada] Camara:', err?.code, err?.message);
    this.avisoCamara.set(porCodigo[err?.code] ?? 'No se pudo abrir tu cámara.');
  }

  // setEnabled (y no setMuted) apaga de verdad la camara, con su luz.
  async alternarCamara(): Promise<void> {
    if (this.abriendoCamara()) return;
    this.abriendoCamara.set(true);
    try {
      if (this.cam) {
        const encender = !this.camara();
        await this.cam.setEnabled(encender);
        this.camara.set(encender);
      } else {
        const cam = await this.abrirCamara();
        if (cam) await this.cliente?.publish(cam);
      }
    } catch (err) {
      this.perderCamara(err);
    } finally {
      this.abriendoCamara.set(false);
    }
  }

  // El navegador bloqueo el sonido: con un clic ya lo permite.
  activarSonido(): void {
    this.cliente?.remoteUsers.forEach((u) => u.audioTrack?.play());
    this.sinSonido.set(false);
  }
}
