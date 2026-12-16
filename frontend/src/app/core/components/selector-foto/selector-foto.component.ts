import { Component, ElementRef, EventEmitter, Input, OnDestroy, Output, ViewChild, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { redimensionarImagen } from '../../utils/imagen.util';
import { ToastService } from '../../services/toast.service';
import { ConfirmService } from '../../services/confirm.service';

// Boton de avatar (foto o iniciales) que al hacer clic abre un selector con
// 3 formas de conseguir una imagen: camara, archivo del equipo, o pegar
// (Ctrl+V). Solo entrega el resultado via (fotoCambiada) -- no llama a
// ningun servicio ni decide cuando se persiste; eso lo resuelve quien lo
// use (guardar de inmediato, o solo al enviar un formulario mas grande).
@Component({
  selector: 'app-selector-foto',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './selector-foto.component.html',
  styleUrl: './selector-foto.component.css',
})
export class SelectorFotoComponent implements OnDestroy {
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  @Input() foto: string | null | undefined = null;
  @Input() nombre = '';
  @Input() titulo = 'Cambiar foto';
  // Cuando es true, solo se muestra la foto/iniciales: no se puede hacer
  // clic para cambiarla (ej. la ficha de la cita, donde la foto solo se
  // edita desde el registro del paciente).
  @Input() soloLectura = false;
  // Cuando es true, no se muestra el boton/avatar disparador (solo el
  // modal) -- para cuando otro elemento de la pantalla (ej. un item de
  // menu) es quien debe abrir el selector via abrirSelector().
  @Input() ocultarDisparador = false;
  // Cuando es true, muestra el avatar de iniciales (sin foto) con esquinas
  // redondeadas (8px) en vez de circular -- para logos/marcas, donde un
  // circulo no encaja con la forma final que tendra la foto real (ver
  // .selector-foto-img, que ya usa esquinas redondeadas para cualquier
  // foto real independientemente de este input).
  @Input() cuadrado = false;
  // Tamano en px del avatar/foto (boton cuadrado que lo contiene) --
  // 100 por defecto (el usado en todos los formularios existentes); una
  // ficha compacta como el encabezado de un drawer necesita algo mas
  // chico.
  @Input() tamano = 100;
  @Output() fotoCambiada = new EventEmitter<string>();
  @Output() fotoEliminada = new EventEmitter<void>();

  mostrarSelector = signal(false);
  capturandoCamara = signal(false);
  hayVariasCamaras = signal(false);
  private camaraStream: MediaStream | null = null;
  private facingMode: 'user' | 'environment' = 'user';

  @ViewChild('videoFoto') videoFotoRef?: ElementRef<HTMLVideoElement>;
  @ViewChild('fileInputFoto') fileInputFotoRef?: ElementRef<HTMLInputElement>;

  iniciales(): string {
    return (this.nombre || '')
      .split(' ')
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('');
  }

  abrirSelector(): void {
    if (this.soloLectura) return;
    this.mostrarSelector.set(true);
    this.capturandoCamara.set(false);
  }

  cerrarSelector(): void {
    this.detenerCamara();
    this.mostrarSelector.set(false);
  }

  elegirArchivo(): void {
    this.fileInputFotoRef?.nativeElement.click();
  }

  onArchivoSeleccionado(event: Event): void {
    const input = event.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = '';
    if (!archivo) return;
    if (!archivo.type.startsWith('image/')) { this.toast.advertencia('Selecciona un archivo de imagen valido.'); return; }
    redimensionarImagen(archivo, 300).then((base64) => this.emitirFoto(base64));
  }

  async iniciarCamara(): Promise<void> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: this.facingMode } });
      this.camaraStream = stream;
      this.capturandoCamara.set(true);
      setTimeout(() => {
        if (this.videoFotoRef) this.videoFotoRef.nativeElement.srcObject = stream;
      });
      // Labels/cantidad exacta de camaras solo son confiables una vez
      // concedido el permiso -- por eso se revisa despues de iniciar,
      // no antes, para decidir si mostrar el boton de cambiar camara.
      navigator.mediaDevices.enumerateDevices()
        .then((dispositivos) => this.hayVariasCamaras.set(dispositivos.filter((d) => d.kind === 'videoinput').length > 1))
        .catch(() => this.hayVariasCamaras.set(false));
    } catch {
      this.toast.error('No se pudo acceder a la camara. Revisa los permisos del navegador.');
    }
  }

  // Alterna frontal/trasera reiniciando el stream con el nuevo
  // facingMode -- funciona en moviles (donde tiene sentido); en equipos
  // con una sola camara el boton no se muestra (hayVariasCamaras).
  async cambiarCamara(): Promise<void> {
    this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    this.camaraStream?.getTracks().forEach((t) => t.stop());
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: this.facingMode } });
      this.camaraStream = stream;
      if (this.videoFotoRef) this.videoFotoRef.nativeElement.srcObject = stream;
    } catch {
      this.toast.error('No se pudo cambiar de camara.');
    }
  }

  capturarFoto(): void {
    const video = this.videoFotoRef?.nativeElement;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
    const base64 = canvas.toDataURL('image/jpeg', 0.85);
    this.detenerCamara();
    this.emitirFoto(base64);
  }

  detenerCamara(): void {
    this.camaraStream?.getTracks().forEach((t) => t.stop());
    this.camaraStream = null;
    this.capturandoCamara.set(false);
    this.facingMode = 'user';
  }

  onPasteFoto(event: ClipboardEvent): void {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const archivo = items[i].getAsFile();
        if (archivo) redimensionarImagen(archivo, 300).then((base64) => this.emitirFoto(base64));
        return;
      }
    }
    this.toast.advertencia('No se encontro ninguna imagen en el portapapeles.');
  }

  async eliminarFoto(): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: '¿Eliminar esta foto?',
      aceptar: 'Eliminar',
      peligroso: true,
    }))) return;
    this.fotoEliminada.emit();
    this.cerrarSelector();
  }

  ngOnDestroy(): void {
    this.detenerCamara();
  }

  private emitirFoto(base64: string): void {
    this.fotoCambiada.emit(base64);
    this.cerrarSelector();
  }
}
