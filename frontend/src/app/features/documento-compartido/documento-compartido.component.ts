import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DocumentoCompartido, DocumentosCompartidosService } from '../../core/services/documentosCompartidos.service';
import { examenesPorCategoria, pdfOrdenLaboratorio, pdfReceta } from '../../core/utils/documentosPdf.util';
import { descargarPdf } from '../../core/utils/pdf.util';
import { hoyISO } from '../../core/utils/fecha.util';

// Publica: la abre el paciente desde el enlace de WhatsApp, sin cuenta.
@Component({
  selector: 'app-documento-compartido',
  standalone: true,
  imports: [DatePipe, FormsModule],
  templateUrl: './documento-compartido.component.html',
})
export class DocumentoCompartidoComponent implements OnInit {
  readonly hoy = hoyISO();
  readonly porCategoria = examenesPorCategoria;

  fechaNacimiento = signal('');
  cargando = signal(false);
  descargando = signal(false);
  error = signal('');
  // El enlace ya no sirve: no tiene sentido seguir pidiendo la fecha.
  sinEnlace = signal(false);
  documento = signal<DocumentoCompartido | null>(null);

  private token = '';
  private readonly ruta = inject(ActivatedRoute);

  constructor(private srv: DocumentosCompartidosService) {}

  ngOnInit(): void {
    this.token = this.ruta.snapshot.paramMap.get('token') || location.hash.slice(1);
    if (!this.token) this.noSirve('El enlace está incompleto. Ábrelo de nuevo desde el mensaje de WhatsApp.');
  }

  abrir(): void {
    if (!this.fechaNacimiento() || this.cargando()) return;
    this.cargando.set(true);
    this.error.set('');
    this.srv.ver(this.token, this.fechaNacimiento()).subscribe({
      next: (d) => { this.documento.set(d); this.cargando.set(false); },
      error: (err) => {
        this.cargando.set(false);
        const mensaje = err?.error?.mensaje || 'No se pudo abrir. Revisa tu internet e inténtalo de nuevo.';
        if (err?.status === 404) this.noSirve(mensaje);
        else this.error.set(mensaje);
      },
    });
  }

  private noSirve(mensaje: string): void {
    this.sinEnlace.set(true);
    this.error.set(mensaje);
  }

  async descargar(): Promise<void> {
    const d = this.documento();
    if (!d || this.descargando()) return;
    this.descargando.set(true);
    try {
      const pdf = d.receta ? pdfReceta(d.receta, d) : pdfOrdenLaboratorio({ ...d.orden!, fecha_cita: d.fecha_cita }, d);
      await descargarPdf(pdf, `${d.receta ? 'Receta' : 'Orden-de-laboratorio'}-${d.fecha_cita.substring(0, 10)}.pdf`);
    } catch {
      this.error.set('No se pudo crear el PDF. Inténtalo de nuevo.');
    } finally {
      this.descargando.set(false);
    }
  }
}
