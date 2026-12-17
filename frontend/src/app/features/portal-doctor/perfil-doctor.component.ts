import { Component, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, finalize } from 'rxjs';
import { DoctoresService } from '../../core/services/doctores.service';
import { SucursalesService } from '../../core/services/sucursales.service';
import { AuthService } from '../../core/services/auth.service';
import { DoctorHorario, PerfilDoctor, Sucursal } from '../../core/models/models';
import { combinar12, combinarHoraFin12, formatoAmPm, HORAS_12, MINUTOS_60, partes12 } from '../../core/utils/hora12.util';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { TarjetaGuiaComponent } from '../../core/guia/tarjeta-guia.component';
import { iniciales } from '../citas/calendario/calendario.util';

// Lo que muestra el editor: un bloque nuevo (bloque null) o uno existente.
// Horas en minutos desde medianoche.
interface Borrador { bloque: DoctorHorario | null; sucursal: string; dia: number; inicio: number | null; fin: number | null; }
interface Rango { dia: number; inicio: number; fin: number; }
// 'rango': un extremo fijo (marcar uno nuevo o ajustar un borde). 'mover': el bloque entero.
type Arrastre =
  | { tipo: 'rango'; dia: number; ancla: number }
  | { tipo: 'mover'; bloque: DoctorHorario; desfase: number; x: number; y: number; movido: boolean };

const DIA = 24 * 60;
const PASO = 15;
const aMinutos = (hora: string): number => { const [h, m] = hora.split(':').map(Number); return h * 60 + (m || 0); };
const aHora = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const entre = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), max);

// Portal del doctor: sus datos, sus clinicas y su horario en todas ellas. Edita
// cualquiera de sus bloques (puedeGestionarHorario en el backend); los nuevos, y el
// cambio de sucursal, solo en la clinica activa de la sesion.
@Component({
  selector: 'app-perfil-doctor',
  standalone: true,
  imports: [FormsModule, TarjetaGuiaComponent],
  templateUrl: './perfil-doctor.component.html',
  styleUrl: './perfil-doctor.component.css',
})
export class PerfilDoctorComponent implements OnInit {
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly srv = inject(DoctoresService);
  private readonly sucursalesSrv = inject(SucursalesService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly auth = inject(AuthService);

  readonly dias = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  readonly horas12 = HORAS_12;
  readonly minutos60 = MINUTOS_60;
  readonly iniciales = iniciales;

  perfil = signal<PerfilDoctor | null>(null);
  horarios = signal<DoctorHorario[]>([]);
  sucursales = signal<Sucursal[]>([]);
  error = signal('');
  guardando = signal(false);

  readonly puedeCrear = computed(() => this.auth.puede('horarios.crear'));
  readonly puedeEditar = computed(() => this.auth.puede('horarios.editar'));
  readonly puedeEliminar = computed(() => this.auth.puede('horarios.eliminar'));

  borrador = signal<Borrador>({ bloque: null, sucursal: '', dia: 1, inicio: null, fin: null });
  valido = computed(() => {
    const b = this.borrador();
    return b.inicio !== null && b.fin !== null && b.fin > b.inicio && (!!b.sucursal || this.deOtraClinica(b.bloque));
  });

  // Horas a la vista: de 7 a 19, o mas si algun bloque se sale. Asi la semana cabe
  // entera en la ventana, sin desplazarse.
  rango = computed(() => {
    const b = this.borrador();
    const inicios = this.horarios().map((h) => aMinutos(h.hora_inicio));
    const fines = this.horarios().map((h) => aMinutos(h.hora_fin));
    if (b.inicio !== null && b.fin !== null) { inicios.push(b.inicio); fines.push(b.fin); }
    return { desde: Math.floor(Math.min(7 * 60, ...inicios) / 60) * 60, hasta: Math.ceil(Math.max(19 * 60, ...fines) / 60) * 60 };
  });
  horas = computed(() => {
    const { desde, hasta } = this.rango();
    const total = (hasta - desde) / 60;
    const cada = total > 16 ? 2 : 1;
    return Array.from({ length: total }, (_, i) => ({ min: desde + i * 60, rotulo: i % cada === 0 }));
  });

  porDia = computed(() => this.dias.map((_, dia) => this.horarios().filter((h) => h.dia_semana === dia).map((h) => {
    const inicio = aMinutos(h.hora_inicio), fin = aMinutos(h.hora_fin);
    return { h, inicio, fin, texto: this.texto(inicio, fin), otra: this.deOtraClinica(h) };
  })));

  // El rango del editor, dibujado sobre su dia mientras no se guarda.
  previa = computed<Rango | null>(() => {
    const b = this.borrador();
    return b.inicio !== null && b.fin !== null && b.fin > b.inicio ? { dia: b.dia, inicio: b.inicio, fin: b.fin } : null;
  });

  // Horas por semana en cada clinica, sin los bloques deshabilitados.
  clinicas = computed(() => (this.perfil()?.empresas ?? []).map((e) => {
    const min = this.horarios().filter((h) => h.activo && h.sucursal_empresa_id === e.empresa_id)
      .reduce((t, h) => t + aMinutos(h.hora_fin) - aMinutos(h.hora_inicio), 0);
    return { ...e, horas: Math.round((min / 60) * 10) / 10, actual: e.empresa_id === this.auth.empresaActiva()?.empresa_id };
  }));
  totalHoras = computed(() => Math.round(this.clinicas().reduce((t, c) => t + c.horas, 0) * 10) / 10);

  ngOnInit(): void {
    this.sucursalesSrv.listar().subscribe((data) => { this.sucursales.set(data.filter((s) => s.activo)); this.nuevo(); });
    this.srv.miPerfil().subscribe({
      next: (p) => { this.perfil.set(p); this.cargarHorarios(); },
      error: (err) => this.error.set(err?.error?.mensaje || 'No se pudo cargar tu perfil de doctor'),
    });
  }

  private cargarHorarios(): void {
    this.srv.listarHorarios(this.perfil()!.doctor.id).subscribe({
      next: (h) => this.horarios.set(h),
      error: (err) => this.toast.errorHttp(err, 'No se pudo cargar tu horario'),
    });
  }

  deOtraClinica(h: DoctorHorario | null): boolean {
    return !!h && h.sucursal_empresa_id !== this.auth.empresaActiva()?.empresa_id;
  }

  // ---------- Posicion en el tablero ----------
  pct(min: number): number { const { desde, hasta } = this.rango(); return ((min - desde) / (hasta - desde)) * 100; }
  altoPct(inicio: number, fin: number): number { return this.pct(fin) - this.pct(inicio); }
  texto(inicio: number, fin: number): string { return `${formatoAmPm(aHora(inicio))} – ${formatoAmPm(aHora(fin))}`; }
  etiquetaHora(min: number): string { const h = min / 60; return `${h % 12 || 12} ${h % 24 >= 12 ? 'p.m.' : 'a.m.'}`; }

  // ---------- Editor ----------
  nuevo(): void {
    const s = this.sucursales();
    this.borrador.update((b) => ({ bloque: null, sucursal: s.length === 1 ? s[0].id : '', dia: b.dia, inicio: null, fin: null }));
  }

  editar(h: DoctorHorario): void {
    if (!this.puedeEditar() || this.borrador().bloque?.id === h.id) return;
    this.borrador.set({ bloque: h, sucursal: h.sucursal_id, dia: h.dia_semana, inicio: aMinutos(h.hora_inicio), fin: aMinutos(h.hora_fin) });
    // En el telefono el editor queda mas arriba que el horario.
    this.host.nativeElement.querySelector('.editor')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  cambiar(parte: Partial<Borrador>): void { this.borrador.update((b) => ({ ...b, ...parte })); }

  partes(campo: 'inicio' | 'fin'): { h: number | null; m: string | null; periodo: 'a.m.' | 'p.m.' | null } {
    const v = this.borrador()[campo];
    return v === null ? { h: null, m: null, periodo: null } : partes12(aHora(v));
  }

  cambiarHora(campo: 'inicio' | 'fin', parte: { h?: number; m?: string; periodo?: 'a.m.' | 'p.m.' }): void {
    const actual = this.partes(campo);
    const h = parte.h ?? actual.h ?? 12, m = parte.m ?? actual.m ?? '00', periodo = parte.periodo ?? actual.periodo ?? (campo === 'fin' ? 'p.m.' : 'a.m.');
    this.cambiar({ [campo]: aMinutos(campo === 'fin' ? combinarHoraFin12(h, m, periodo) : combinar12(h, m, periodo)) });
  }

  guardar(): void {
    const b = this.borrador();
    if (!this.valido() || this.guardando()) return;
    const datos = { dia_semana: b.dia, hora_inicio: aHora(b.inicio!), hora_fin: aHora(b.fin!) };
    // La sucursal de un bloque de otra clinica no se puede cambiar desde esta.
    const sucursal_id = this.deOtraClinica(b.bloque) ? undefined : b.sucursal;
    const peticion = b.bloque
      ? this.srv.actualizarHorario(b.bloque.id, { ...datos, sucursal_id })
      : this.srv.crearHorario(this.perfil()!.doctor.id, { ...datos, sucursal_id });
    this.enviar(peticion, b.bloque ? 'Bloque actualizado.' : 'Bloque agregado.');
  }

  alternarActivo(h: DoctorHorario): void {
    this.enviar(this.srv.actualizarHorario(h.id, { activo: !h.activo }), h.activo ? 'Bloque deshabilitado: no cuenta para dar citas.' : 'Bloque habilitado.');
  }

  private enviar(peticion: Observable<DoctorHorario & { citas_afectadas?: number }>, mensaje: string): void {
    this.guardando.set(true);
    // finalize: si se cancela el aviso de citas fuera, la peticion acaba sin respuesta.
    peticion.pipe(finalize(() => this.guardando.set(false))).subscribe({
      next: ({ citas_afectadas }) => { this.avisar(mensaje, citas_afectadas); this.nuevo(); this.cargarHorarios(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo guardar el bloque'),
    });
  }

  private avisar(mensaje: string, n = 0): void {
    if (n > 0) this.toast.advertencia(`${mensaje} ${n === 1 ? '1 cita pasó' : n + ' citas pasaron'} a «Por reagendar».`);
    else this.toast.exito(mensaje);
  }

  async eliminar(h: DoctorHorario): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: '¿Eliminar este bloque de horario?',
      mensaje: 'Si hay citas que quedan fuera del horario, te avisamos antes.',
      aceptar: 'Eliminar',
      peligroso: true,
    }))) return;
    this.srv.eliminarHorario(h.id).subscribe({
      next: ({ citas_afectadas: n }) => {
        this.nuevo();
        this.cargarHorarios();
        this.avisar('Bloque eliminado.', n);
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo eliminar el bloque'),
    });
  }

  // ---------- Arrastrar en el tablero ----------
  // Con el raton: sobre un dia marca un rango; un bloque se mueve entero o por sus
  // bordes. Con el dedo, que sirve para desplazarse, un toque marca una hora.
  private arrastre: Arrastre | null = null;
  private tocoConDedo = false;

  private minutoEn(clientY: number): number {
    const r = this.host.nativeElement.querySelector('.dia-cuerpo')!.getBoundingClientRect();
    const { desde, hasta } = this.rango();
    return entre(Math.round((desde + ((clientY - r.top) / r.height) * (hasta - desde)) / PASO) * PASO, 0, DIA);
  }
  private diaEn(clientX: number): number | null {
    const i = Array.from(this.host.nativeElement.querySelectorAll('.dia-cuerpo')).findIndex((el) => { const r = el.getBoundingClientRect(); return clientX >= r.left && clientX < r.right; });
    return i < 0 ? null : i;
  }

  // Marcar sobre el fondo da el rango del bloque en edicion, o el de uno nuevo.
  private puedeMarcar(): boolean { return this.borrador().bloque ? this.puedeEditar() : this.puedeCrear(); }

  marcar(ev: PointerEvent, dia: number): void {
    this.tocoConDedo = ev.pointerType === 'touch';
    if (this.tocoConDedo || ev.button !== 0 || !this.puedeMarcar()) return;
    ev.preventDefault();
    const min = entre(this.minutoEn(ev.clientY), 0, DIA - PASO);
    this.arrastre = { tipo: 'rango', dia, ancla: min };
    this.cambiar({ dia, inicio: min, fin: Math.min(min + 60, DIA) });
  }

  tocar(ev: MouseEvent, dia: number): void {
    if (!this.tocoConDedo || !this.puedeMarcar()) return;
    const inicio = Math.min(Math.floor(this.minutoEn(ev.clientY) / 60) * 60, DIA - 60);
    this.cambiar({ dia, inicio, fin: inicio + 60 });
  }

  tomarBloque(ev: PointerEvent, h: DoctorHorario): void {
    ev.stopPropagation();
    this.tocoConDedo = false;
    if (ev.pointerType === 'touch' || ev.button !== 0 || !this.puedeEditar()) return;
    this.arrastre = { tipo: 'mover', bloque: h, desfase: this.minutoEn(ev.clientY) - aMinutos(h.hora_inicio), x: ev.clientX, y: ev.clientY, movido: false };
  }

  tomarBorde(ev: PointerEvent, borde: 'inicio' | 'fin'): void {
    ev.stopPropagation();
    ev.preventDefault();
    const b = this.borrador();
    if (ev.button !== 0 || b.inicio === null || b.fin === null) return;
    this.arrastre = { tipo: 'rango', dia: b.dia, ancla: borde === 'inicio' ? b.fin : b.inicio };
  }

  @HostListener('document:pointermove', ['$event'])
  alMover(ev: PointerEvent): void {
    const a = this.arrastre;
    if (!a) return;
    const min = this.minutoEn(ev.clientY);
    if (a.tipo === 'rango') {
      if (min !== a.ancla) this.cambiar({ dia: a.dia, inicio: Math.min(a.ancla, min), fin: Math.max(a.ancla, min) });
      return;
    }
    if (!a.movido && Math.hypot(ev.clientX - a.x, ev.clientY - a.y) < 5) return;
    if (!a.movido) { a.movido = true; this.editar(a.bloque); }
    const b = this.borrador();
    const largo = b.fin! - b.inicio!;
    const inicio = entre(min - a.desfase, 0, DIA - largo);
    this.cambiar({ dia: this.diaEn(ev.clientX) ?? b.dia, inicio, fin: inicio + largo });
  }

  @HostListener('document:pointerup')
  @HostListener('document:pointercancel')
  alSoltar(): void { this.arrastre = null; }
}
