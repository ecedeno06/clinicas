import { MontoDirective } from '../../core/directives/monto.directive';
import { Component, ElementRef, HostListener, OnInit, ViewChild, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { DoctoresService, InvitacionDoctor, ViaInvitacion } from '../../core/services/doctores.service';
import { EspecialidadesService } from '../../core/services/especialidades.service';
import { SucursalesService } from '../../core/services/sucursales.service';
import { AuthService } from '../../core/services/auth.service';
import { Doctor, DoctorEspecialidad, DoctorHorario, Especialidad, Sucursal } from '../../core/models/models';
import { combinar12, combinarHoraFin12, formatoAmPm, HORAS_12, MINUTOS_60, partes12 } from '../../core/utils/hora12.util';
import { TelefonoInputComponent } from '../../core/components/telefono-input/telefono-input.component';
import { SelectorFotoComponent } from '../../core/components/selector-foto/selector-foto.component';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';

@Component({
  selector: 'app-doctores',
  standalone: true,
  imports: [MontoDirective, CommonModule, ReactiveFormsModule, FormsModule, TelefonoInputComponent, SelectorFotoComponent],
  templateUrl: './doctores.component.html',
  styleUrls: ['./doctores.component.css', './horario-tablero.css'],
})
export class DoctoresComponent implements OnInit {
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  doctores = signal<Doctor[]>([]);
  especialidades = signal<Especialidad[]>([]);
  // La especialidad que ejerce un doctor es un hecho global de la
  // persona (no de la clinica que lo consulta) -- solo se le pueden
  // asignar especialidades del catalogo GLOBAL, nunca privadas de una
  // clinica (el backend tambien lo valida). Permite responder "que
  // doctores tienen la especialidad X en toda la red" sin fragmentar
  // por clinica.
  especialidadesGlobales = computed(() => this.especialidades().filter((e) => !e.empresa_id));
  panelAbierto = signal(false);
  editando = signal<Doctor | null>(null);

  filtroNombre = signal('');
  filtroEspecialidad = signal('');
  filtroColegiado = signal('');
  filtroTelefono = signal('');

  hayFiltros = computed(() => !!(this.filtroNombre() || this.filtroEspecialidad() || this.filtroColegiado() || this.filtroTelefono()));

  limpiarFiltros(): void {
    this.filtroNombre.set('');
    this.filtroEspecialidad.set('');
    this.filtroColegiado.set('');
    this.filtroTelefono.set('');
  }

  doctoresFiltrados = computed(() => {
    const nombre = this.filtroNombre().trim().toLowerCase();
    const especialidad = this.filtroEspecialidad().trim().toLowerCase();
    const colegiado = this.filtroColegiado().trim().toLowerCase();
    const telefono = this.filtroTelefono().trim().toLowerCase();

    return this.doctores().filter((d) => {
      if (nombre && !d.nombre.toLowerCase().includes(nombre)) return false;
      if (especialidad && !(d.especialidad_nombre ?? '').toLowerCase().includes(especialidad)) return false;
      if (colegiado && !d.especialidades.some((e) => (e.numero_colegiado ?? '').toLowerCase().includes(colegiado))) return false;
      if (telefono && !(d.telefono ?? '').toLowerCase().includes(telefono)) return false;
      return true;
    });
  });

  form = this.fb.group({
    nombre: ['', Validators.required],
    identificacion: [''],
    telefono: [''],
    acepta_whatsapp: [false],
    email: [''],
    foto: [null as string | null],
    activo: [true],
    // Tarifas en esta clinica (null = sin definir).
    precio_presencial: [null as number | null, Validators.min(0)],
    precio_virtual: [null as number | null, Validators.min(0)],
    precio_domicilio: [null as number | null, Validators.min(0)],
    especialidades: this.fb.array([this.crearEspecialidadGroup()]),
  });

  // Doctor es global (mismo patron que Pacientes): al escribir la
  // identificacion se busca en TODA la red antes de crear uno nuevo.
  doctorExistente = signal<Doctor | null>(null);
  private readonly camposIdentidad = ['nombre', 'telefono', 'email'];
  // Se incrementa cada vez que se abre el panel para que una respuesta
  // tardia de buscarPorIdentificacion() no contamine un formulario que
  // ya se reseteo -- ver onIdentificacionBlur().
  private tokenBusquedaIdentificacion = 0;

  constructor(
    private fb: FormBuilder,
    private srv: DoctoresService,
    private especialidadesSrv: EspecialidadesService,
    private sucursalesSrv: SucursalesService,
    public auth: AuthService
  ) {}

  ngOnInit(): void {
    this.cargar();
    this.especialidadesSrv.listar().subscribe((data) => this.especialidades.set(data));
    this.sucursalesSrv.listar().subscribe((data) => this.sucursales.set(data.filter((s) => s.activo)));
  }

  cargar(): void { this.srv.listar().subscribe((data) => this.doctores.set(data)); }

  colegiadosTexto(d: Doctor): string {
    const conColegiado = d.especialidades.filter((e) => e.numero_colegiado);
    if (!conColegiado.length) return '-';
    return conColegiado.map((e) => `${e.nombre}: ${e.numero_colegiado}`).join(', ');
  }

  async invitarAcceso(d: Doctor): Promise<void> {
    const telefono = (d.telefono || '').replace(/\D/g, '');
    const via = await this.confirm.elegir<ViaInvitacion>({
      titulo: `¿Por dónde le avisas a ${d.nombre}?`,
      mensaje: `Entrará al sistema con el correo ${d.email}. Si ya existe una cuenta con ese correo, te preguntaremos antes de enlazarla.`,
      opciones: [
        { valor: 'correo', titulo: 'Correo', detalle: `Se envía solo, a ${d.email}` },
        {
          valor: 'whatsapp', titulo: 'WhatsApp', deshabilitada: telefono.length < 7,
          detalle: telefono.length < 7 ? 'No tiene teléfono en su ficha'
            : `Lo envías tú, al +${telefono}${d.acepta_whatsapp ? '' : '. En su ficha no está marcado «Recibe WhatsApp»'}`,
        },
      ],
    });
    if (via) this.invitar(d, via);
  }

  private invitar(d: Doctor, via: ViaInvitacion, confirmarVincularExistente = false): void {
    this.srv.invitar(d.id, via, confirmarVincularExistente).subscribe({
      next: (r) => {
        this.cargar();
        if (via === 'whatsapp') { this.avisarPorWhatsapp(r); return; }
        this.toast.exito(r.solo_enlazada ? 'Cuenta enlazada con su ficha. El doctor ya ve sus citas. Le enviamos un correo.' : 'Invitación enviada por correo.');
      },
      error: async (err) => {
        // Si el correo ya pertenece a una cuenta existente, el backend
        // rechaza con 409 y pide confirmar explicitamente (ver
        // resolverUsuarioPortal()) en vez de vincularla en silencio.
        if (err?.status === 409 && err?.error?.requiereConfirmacion) {
          const nombreExistente = err.error.cuenta_existente_nombre;
          if (await this.confirm.confirmar({
            titulo: `¿Es la misma persona que ${nombreExistente}?`,
            mensaje: 'Ya existe una cuenta con ese correo a su nombre. Vincúlala solo si estás seguro; si no, cancela y corrige el correo primero.',
            aceptar: 'Sí, vincular',
          })) {
            this.invitar(d, via, true);
          }
          return;
        }
        this.toast.errorHttp(err, 'No se pudo enviar la invitacion');
      },
    });
  }

  // El acceso ya quedo dado. WhatsApp se abre con otro clic: tras esperar al
  // servidor, el navegador bloquearia la ventana.
  private async avisarPorWhatsapp(r: InvitacionDoctor): Promise<void> {
    const clinica = this.auth.empresaActiva()?.empresa_nombre || 'la clínica';
    const lineas = [`Hola ${r.nombre}, ${clinica} te dio acceso al sistema como doctor. Puedes ver tus citas y gestionar tu horario.`, '', `Tu usuario: ${r.correo_acceso}`, ''];
    if (r.token_clave) lineas.push('Crea tu contraseña aquí (el enlace sirve una vez y vence en 48 horas):', `${location.origin}/clave/${r.token_clave}`);
    else lineas.push('Ya tienes una cuenta: entra con tu contraseña de siempre.', `${location.origin}/login`);
    const abrir = await this.confirm.confirmar({
      titulo: r.solo_enlazada ? 'Cuenta enlazada con su ficha' : 'Acceso creado',
      mensaje: `Falta avisarle a ${r.nombre}. Se abrirá WhatsApp con el mensaje escrito: solo tienes que enviarlo.${r.token_clave ? ' El enlace para crear su contraseña vence en 48 horas.' : ''}`,
      aceptar: 'Abrir WhatsApp',
    });
    if (abrir) window.open(`https://wa.me/${(r.telefono || '').replace(/\D/g, '')}?text=${encodeURIComponent(lineas.join('\n'))}`, '_blank', 'noopener');
    else this.toast.advertencia('El acceso quedó creado, pero el doctor no ha recibido el aviso.');
  }

  // Revoca el acceso de doctor en ESTA clinica -- no borra su cuenta ni su
  // acceso en otras clinicas donde tambien trabaje.
  async desinvitarAcceso(d: Doctor): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: `¿Quitar el acceso de ${d.nombre}?`,
      mensaje: 'Dejará de entrar al sistema en esta clínica. Podrás volver a invitarlo cuando quieras.',
      aceptar: 'Quitar acceso',
      peligroso: true,
    }))) return;
    this.srv.desinvitar(d.id).subscribe({
      next: () => { this.toast.exito('Acceso al portal retirado.'); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo quitar el acceso'),
    });
  }

  reseteandoPasswordDoctor = signal<string | null>(null);

  // Popup de confirmacion (mismo estilo ambar que el resto) -- a pedido
  // del usuario, sin la opcion de escribir la contrasena a mano: solo
  // confirma y envia la autogenerada. Esa version con toggle
  // Autogenerar/Manual queda comentada mas abajo (y en el .html) por si
  // se quiere reactivar mas adelante.
  doctorResetPasswordAbierto = signal<string | null>(null);
  resetPasswordMenuPos = signal<{ top: number; left: number } | null>(null);

  abrirResetPassword(d: Doctor, event: MouseEvent): void {
    const boton = event.currentTarget as HTMLElement;
    const rect = boton.getBoundingClientRect();
    const anchoMenu = 260;
    this.resetPasswordMenuPos.set({
      top: rect.bottom + 6,
      left: Math.max(8, Math.min(rect.right - anchoMenu, window.innerWidth - anchoMenu - 8)),
    });
    this.doctorResetPasswordAbierto.set(d.id);
  }

  cerrarResetPassword(): void {
    this.doctorResetPasswordAbierto.set(null);
    this.resetPasswordMenuPos.set(null);
  }

  confirmarResetPassword(d: Doctor): void {
    this.reseteandoPasswordDoctor.set(d.id);
    this.srv.resetearPassword(d.id).subscribe({
      next: (res) => {
        this.reseteandoPasswordDoctor.set(null);
        this.cerrarResetPassword();
        this.toast.exito(res.mensaje);
      },
      error: (err) => {
        this.reseteandoPasswordDoctor.set(null);
        this.toast.errorHttp(err, 'No se pudo resetear la contrasena');
      },
    });
  }

  // // Popup de "Resetear contrasena" -- mismo patron (posicion fija por
  // // boton, fondo ambar) que pacientes.component.ts.
  // doctorResetPasswordAbierto = signal<string | null>(null);
  // resetPasswordMenuPos = signal<{ top: number; left: number } | null>(null);
  // modoPasswordManual = signal(false);
  // passwordManualValor = signal('');
  //
  // abrirResetPassword(d: Doctor, event: MouseEvent): void {
  //   const boton = event.currentTarget as HTMLElement;
  //   const rect = boton.getBoundingClientRect();
  //   const anchoMenu = 260;
  //   this.resetPasswordMenuPos.set({
  //     top: rect.bottom + 6,
  //     left: Math.max(8, Math.min(rect.right - anchoMenu, window.innerWidth - anchoMenu - 8)),
  //   });
  //   this.doctorResetPasswordAbierto.set(d.id);
  //   this.modoPasswordManual.set(false);
  //   this.passwordManualValor.set('');
  // }
  //
  // cerrarResetPassword(): void {
  //   this.doctorResetPasswordAbierto.set(null);
  //   this.resetPasswordMenuPos.set(null);
  // }
  //
  // confirmarResetPassword(d: Doctor): void {
  //   const password = this.modoPasswordManual() ? this.passwordManualValor() : undefined;
  //   this.reseteandoPasswordDoctor.set(d.id);
  //   this.srv.resetearPassword(d.id, password).subscribe({
  //     next: (res) => {
  //       this.reseteandoPasswordDoctor.set(null);
  //       this.cerrarResetPassword();
  //       alert(res.mensaje);
  //     },
  //     error: (err) => {
  //       this.reseteandoPasswordDoctor.set(null);
  //       alert(err?.error?.mensaje || 'No se pudo resetear la contrasena');
  //     },
  //   });
  // }

  // Popup de "Cambiar correo de acceso" -- corrige usuarios.email (el
  // identificador de login), no el correo de contacto del doctor.
  // Pensado para cuando el doctor perdio acceso a esa bandeja, o quedo
  // mal escrito al invitarlo (ver resolverUsuarioPortal()).
  cambiandoCorreoAcceso = signal<string | null>(null);
  doctorCorreoAccesoAbierto = signal<string | null>(null);
  correoAccesoMenuPos = signal<{ top: number; left: number } | null>(null);
  correoAccesoValor = signal('');

  abrirCorreoAcceso(d: Doctor, event: MouseEvent): void {
    const boton = event.currentTarget as HTMLElement;
    const rect = boton.getBoundingClientRect();
    const anchoMenu = 260;
    this.correoAccesoMenuPos.set({
      top: rect.bottom + 6,
      left: Math.max(8, Math.min(rect.right - anchoMenu, window.innerWidth - anchoMenu - 8)),
    });
    this.doctorCorreoAccesoAbierto.set(d.id);
    this.correoAccesoValor.set('');
  }

  cerrarCorreoAcceso(): void {
    this.doctorCorreoAccesoAbierto.set(null);
    this.correoAccesoMenuPos.set(null);
  }

  guardarCorreoAcceso(d: Doctor): void {
    const email = this.correoAccesoValor().trim();
    if (!email) return;
    this.cambiandoCorreoAcceso.set(d.id);
    this.srv.cambiarCorreoAcceso(d.id, email).subscribe({
      next: () => {
        this.cambiandoCorreoAcceso.set(null);
        this.cerrarCorreoAcceso();
        this.toast.exito('Correo de acceso actualizado.');
        this.cargar();
      },
      error: (err) => {
        this.cambiandoCorreoAcceso.set(null);
        this.toast.errorHttp(err, 'No se pudo cambiar el correo de acceso');
      },
    });
  }

  crearEspecialidadGroup(e?: Partial<DoctorEspecialidad>) {
    return this.fb.group({
      especialidad_id: [e?.especialidad_id ?? '', Validators.required],
      numero_colegiado: [e?.numero_colegiado ?? ''],
    });
  }

  get especialidadesArray(): FormArray {
    return this.form.get('especialidades') as FormArray;
  }

  agregarEspecialidad(): void {
    this.especialidadesArray.push(this.crearEspecialidadGroup());
  }

  quitarEspecialidad(i: number): void {
    if (this.especialidadesArray.length > 1) this.especialidadesArray.removeAt(i);
  }

  abrirNuevo(): void {
    this.tokenBusquedaIdentificacion++;
    this.editando.set(null);
    this.doctorExistente.set(null);
    this.form.reset({ activo: true });
    this.habilitarCamposIdentidad();
    this.especialidadesArray.clear();
    this.especialidadesArray.push(this.crearEspecialidadGroup());
    this.panelAbierto.set(true);
  }

  abrirEditar(d: Doctor): void {
    this.tokenBusquedaIdentificacion++;
    this.editando.set(d);
    this.doctorExistente.set(null);
    this.form.reset({ nombre: d.nombre, identificacion: d.identificacion, telefono: d.telefono, acepta_whatsapp: d.acepta_whatsapp, email: d.email, foto: d.foto ?? null, activo: d.activo, precio_presencial: d.precio_presencial ?? null, precio_virtual: d.precio_virtual ?? null, precio_domicilio: d.precio_domicilio ?? null });
    this.habilitarCamposIdentidad();
    this.especialidadesArray.clear();
    (d.especialidades.length ? d.especialidades : [undefined]).forEach((e) => this.especialidadesArray.push(this.crearEspecialidadGroup(e)));
    this.panelAbierto.set(true);
  }

  // Mismo criterio que en Pacientes: el drawer solo guarda la foto cuando
  // se envia el formulario completo, no de inmediato -- por eso solo se
  // actualiza el control, sin llamar al backend aca.
  onFotoSeleccionada(base64: string): void {
    this.form.patchValue({ foto: base64 });
    this.form.get('foto')?.markAsDirty();
  }

  onFotoEliminada(): void {
    this.form.patchValue({ foto: null });
    this.form.get('foto')?.markAsDirty();
  }

  // Solo aplica al registrar un doctor nuevo: busca en TODA la red (no
  // solo esta clinica) si la identificacion ya pertenece a alguien. Si
  // es asi, reutiliza sus datos globales (nombre, contacto) en vez de
  // dejar que se vuelvan a capturar distinto por error.
  onIdentificacionBlur(): void {
    if (this.editando()) return;
    const identificacion = (this.form.get('identificacion')?.value || '').trim();
    if (!identificacion) {
      this.doctorExistente.set(null);
      this.habilitarCamposIdentidad();
      return;
    }
    const token = ++this.tokenBusquedaIdentificacion;
    this.srv.buscarPorIdentificacion(identificacion).subscribe({
      next: (res) => {
        if (token !== this.tokenBusquedaIdentificacion) return;
        if (res.existe && res.doctor) {
          this.doctorExistente.set(res.doctor);
          this.form.patchValue({
            nombre: res.doctor.nombre,
            telefono: res.doctor.telefono ?? '',
            acepta_whatsapp: res.doctor.acepta_whatsapp ?? false,
            email: res.doctor.email ?? '',
            foto: res.doctor.foto ?? null,
          });
          this.especialidadesArray.clear();
          (res.doctor.especialidades?.length ? res.doctor.especialidades : [undefined]).forEach((e) => this.especialidadesArray.push(this.crearEspecialidadGroup(e)));
          this.deshabilitarCamposIdentidad();
        } else {
          this.doctorExistente.set(null);
          this.habilitarCamposIdentidad();
        }
      },
      error: () => {
        if (token !== this.tokenBusquedaIdentificacion) return;
        this.doctorExistente.set(null);
        this.habilitarCamposIdentidad();
      },
    });
  }

  private deshabilitarCamposIdentidad(): void {
    this.camposIdentidad.forEach((c) => this.form.get(c)?.disable());
  }

  private habilitarCamposIdentidad(): void {
    this.camposIdentidad.forEach((c) => this.form.get(c)?.enable());
  }

  cerrarPanel(): void { this.panelAbierto.set(false); }

  guardar(): void {
    if (this.form.invalid) return;
    const data = this.form.getRawValue();
    const actual = this.editando();
    const req = actual ? this.srv.actualizar(actual.id, data) : this.srv.crear(data);
    req.subscribe({
      next: () => { this.toast.exito('Doctor guardado.'); this.cerrarPanel(); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo guardar el doctor'),
    });
  }

  async eliminar(d: Doctor): Promise<void> {
    if (!(await this.confirm.confirmar({
      titulo: `¿Eliminar al doctor ${d.nombre}?`,
      aceptar: 'Eliminar',
      peligroso: true,
    }))) return;
    this.srv.eliminar(d.id).subscribe({
      next: () => { this.toast.exito('Doctor eliminado.'); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo eliminar el doctor'),
    });
  }

  // ---------- Horario semanal (tablero de turnos) ----------
  readonly diasSemana = ['Domingo', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado'];

  horarioDoctor = signal<Doctor | null>(null);
  horarios = signal<DoctorHorario[]>([]);
  sucursales = signal<Sucursal[]>([]);

  horarioForm = this.fb.group({
    sucursal_id: ['', Validators.required],
    dia_semana: [1, Validators.required],
    hora_inicio: ['', Validators.required],
    hora_fin: ['', Validators.required],
  });

  readonly horas12 = HORAS_12;
  readonly minutos60 = MINUTOS_60;
  formatoAmPm = formatoAmPm;

  partesHoraHorario(campo: 'hora_inicio' | 'hora_fin'): { h: number | null; m: string | null; periodo: 'a.m.' | 'p.m.' | null } {
    const valor = this.horarioForm.get(campo)?.value;
    if (!valor) return { h: null, m: null, periodo: null };
    return partes12(valor);
  }

  // "Hasta" usa combinarHoraFin12(): "12:00 a.m." solo tiene sentido como
  // fin del dia (24:00, ver hora12.util.ts), nunca como su inicio (00:00).
  actualizarHoraHorario12(campo: 'hora_inicio' | 'hora_fin', parte: 'h' | 'm' | 'periodo', valor: number | string): void {
    const actual = this.partesHoraHorario(campo);
    const h12 = parte === 'h' ? Number(valor) : actual.h ?? 12;
    const m = parte === 'm' ? String(valor) : actual.m ?? '00';
    const periodo = (parte === 'periodo' ? valor : actual.periodo ?? 'a.m.') as 'a.m.' | 'p.m.';
    const hora24 = campo === 'hora_fin' ? combinarHoraFin12(h12, m, periodo) : combinar12(h12, m, periodo);
    if (campo === 'hora_inicio') this.horarioForm.patchValue({ hora_inicio: hora24 });
    else this.horarioForm.patchValue({ hora_fin: hora24 });
  }

  horariosPorDia(dia: number): DoctorHorario[] {
    return this.horarios()
      .filter((h) => h.dia_semana === dia)
      .sort((a, b) => a.hora_inicio.localeCompare(b.hora_inicio));
  }

  tieneHorarioActivo(dia: number): boolean {
    return this.horariosPorDia(dia).some((h) => h.activo);
  }

  // El doctor dueno de este tablero (su propia cuenta) puede gestionar
  // cualquiera de sus bloques sin importar la clinica.
  esMiPropioDoctor(): boolean {
    const doctor = this.horarioDoctor();
    const usuarioId = this.auth.usuario()?.id;
    return !!doctor?.usuario_id && doctor.usuario_id === usuarioId;
  }

  // true si este bloque puntual es de la clinica activa de la sesion --
  // decide el color (verde/ambar) y, para un admin normal, si puede
  // deshabilitarlo/eliminarlo (ver puedeGestionarHorario).
  esDeClinicaActiva(h: DoctorHorario): boolean {
    return h.sucursal_empresa_id === this.auth.empresaActiva()?.empresa_id;
  }

  // Mismo criterio que el backend (puedeGestionarHorario en
  // doctorHorarios.controller.js): el doctor dueno gestiona cualquiera de
  // sus bloques; un admin normal solo los de su clinica activa.
  puedeGestionarHorario(h: DoctorHorario): boolean {
    return this.esMiPropioDoctor() || (this.auth.puede('horarios.editar') && this.esDeClinicaActiva(h));
  }

  // ---------- Tablero tipo Teams: grilla semanal de 24 h ----------
  // Cada 15 min mide PX_POR_15 px. Arrastrar sobre una columna marca un
  // rango (se carga en el formulario de abajo); clic en un bloque propio lo
  // pone en edicion, y sus bordes superior/inferior se arrastran para
  // ajustar inicio/fin. Siempre se guarda con el boton del formulario.
  readonly PX_POR_15 = 12;
  readonly horasTablero = Array.from({ length: 24 }, (_, i) => i);
  @ViewChild('tableroScroll') tableroScroll?: ElementRef<HTMLElement>;

  // Bloque en edicion (null = el formulario crea uno nuevo).
  horarioEditando = signal<DoctorHorario | null>(null);
  // Arrastre en curso: dia de la columna, minuto fijo (ancla) y actual.
  private arrastre: { dia: number; ancla: number; actual: number; col: HTMLElement } | null = null;
  arrastreVista = signal<{ dia: number; inicio: number; fin: number } | null>(null);

  puedeEditarTablero(): boolean { return this.auth.puede('horarios.editar'); }

  aMinutos(hora: string | null | undefined): number {
    if (!hora) return 0;
    const [h, m] = hora.substring(0, 5).split(':').map(Number);
    return h * 60 + (m || 0);
  }

  private aHora(min: number): string {
    return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  }

  topPx(min: number): number { return (min / 15) * this.PX_POR_15; }
  altoPx(inicio: number, fin: number): number { return Math.max(((fin - inicio) / 15) * this.PX_POR_15, this.PX_POR_15); }

  etiquetaHoraTablero(h: number): string {
    const periodo = h >= 12 ? 'p.m.' : 'a.m.';
    return `${h % 12 === 0 ? 12 : h % 12} ${periodo}`;
  }

  textoRango(inicio: number, fin: number): string {
    return `${formatoAmPm(this.aHora(inicio))}–${formatoAmPm(this.aHora(fin))}`;
  }

  // Rango marcado en el formulario (nuevo o en edicion), para dibujarlo
  // como vista previa en su columna mientras no se guarda.
  vistaPrevia(): { dia: number; inicio: number; fin: number } | null {
    const arr = this.arrastreVista();
    if (arr) return arr;
    const v = this.horarioForm.getRawValue();
    if (v.dia_semana === null || v.dia_semana === undefined || !v.hora_inicio || !v.hora_fin) return null;
    const inicio = this.aMinutos(v.hora_inicio);
    const fin = this.aMinutos(v.hora_fin);
    if (fin <= inicio) return null;
    return { dia: Number(v.dia_semana), inicio, fin };
  }

  private minutoEn(col: HTMLElement, clientY: number): number {
    const y = clientY - col.getBoundingClientRect().top;
    const min = Math.round(y / this.PX_POR_15) * 15;
    return Math.min(Math.max(min, 0), 24 * 60);
  }

  // Arrastre sobre el fondo de una columna: marca un rango nuevo (o, si hay
  // un bloque en edicion, el rango nuevo de ese bloque).
  iniciarArrastre(ev: PointerEvent, dia: number): void {
    if (!this.puedeEditarTablero() || ev.button !== 0) return;
    const col = ev.currentTarget as HTMLElement;
    const min = this.minutoEn(col, ev.clientY);
    this.arrastre = { dia, ancla: min, actual: min + 30, col };
    this.actualizarVistaArrastre();
    ev.preventDefault();
  }

  // Arrastre de un borde del bloque: el borde opuesto queda fijo.
  iniciarAjuste(ev: PointerEvent, h: DoctorHorario, borde: 'inicio' | 'fin'): void {
    if (!this.puedeEditarTablero() || !this.puedeGestionarHorario(h)) return;
    ev.stopPropagation();
    ev.preventDefault();
    if (this.horarioEditando()?.id !== h.id) this.editarBloque(h);
    const col = (ev.currentTarget as HTMLElement).closest('.tablero-col') as HTMLElement;
    const v = this.horarioForm.getRawValue();
    const inicio = this.aMinutos(v.hora_inicio);
    const fin = this.aMinutos(v.hora_fin);
    this.arrastre = borde === 'inicio'
      ? { dia: h.dia_semana, ancla: fin, actual: inicio, col }
      : { dia: h.dia_semana, ancla: inicio, actual: fin, col };
    this.actualizarVistaArrastre();
  }

  @HostListener('document:pointermove', ['$event'])
  onPointerMove(ev: PointerEvent): void {
    if (!this.arrastre) return;
    this.arrastre.actual = this.minutoEn(this.arrastre.col, ev.clientY);
    this.actualizarVistaArrastre();
  }

  @HostListener('document:pointerup')
  onPointerUp(): void {
    if (!this.arrastre) return;
    const vista = this.arrastreVista();
    this.arrastre = null;
    this.arrastreVista.set(null);
    if (!vista) return;
    this.horarioForm.patchValue({ dia_semana: vista.dia, hora_inicio: this.aHora(vista.inicio), hora_fin: this.aHora(vista.fin) });
  }

  private actualizarVistaArrastre(): void {
    const a = this.arrastre;
    if (!a) return;
    let inicio = Math.min(a.ancla, a.actual);
    let fin = Math.max(a.ancla, a.actual);
    if (fin - inicio < 15) fin = Math.min(inicio + 15, 24 * 60);
    if (fin - inicio < 15) inicio = fin - 15;
    this.arrastreVista.set({ dia: a.dia, inicio, fin });
  }

  editarBloque(h: DoctorHorario): void {
    if (!this.puedeEditarTablero() || !this.puedeGestionarHorario(h)) return;
    // Ya en edicion: no recargar sus valores (el click que sigue a soltar
    // un borde arrastrado desharia el ajuste recien hecho).
    if (this.horarioEditando()?.id === h.id) return;
    this.horarioEditando.set(h);
    this.horarioForm.reset({
      sucursal_id: h.sucursal_id,
      dia_semana: h.dia_semana,
      hora_inicio: h.hora_inicio.substring(0, 5),
      hora_fin: h.hora_fin.substring(0, 5),
    });
  }

  cancelarEdicionBloque(): void {
    this.horarioEditando.set(null);
    this.horarioForm.patchValue({ hora_inicio: '', hora_fin: '' });
  }

  private desplazarTableroA(min: number): void {
    setTimeout(() => {
      const el = this.tableroScroll?.nativeElement;
      if (el) el.scrollTop = Math.max(this.topPx(min) - 12, 0);
    });
  }

  guardarHorario(): void {
    if (this.horarioEditando()) this.guardarEdicionBloque();
    else this.agregarHorario();
  }

  private guardarEdicionBloque(): void {
    const h = this.horarioEditando();
    const doctor = this.horarioDoctor();
    if (!h || !doctor || this.horarioForm.invalid) return;
    const v = this.horarioForm.getRawValue();
    this.srv.actualizarHorario(h.id, {
      dia_semana: Number(v.dia_semana),
      hora_inicio: v.hora_inicio!,
      hora_fin: v.hora_fin!,
      sucursal_id: v.sucursal_id || undefined,
    }).subscribe({
      next: ({ citas_afectadas }) => {
        this.avisarHorario('Horario actualizado.', citas_afectadas);
        this.horarioEditando.set(null);
        this.horarioForm.patchValue({ hora_inicio: '', hora_fin: '' });
        this.cargarHorarios(doctor.id);
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo actualizar el bloque'),
    });
  }

  abrirHorario(d: Doctor): void {
    this.horarioDoctor.set(d);
    this.horarioEditando.set(null);
    this.arrastre = null;
    this.arrastreVista.set(null);
    this.horarioForm.reset({ sucursal_id: this.sucursales()[0]?.id ?? '', dia_semana: 1, hora_inicio: '', hora_fin: '' });
    this.cargarHorarios(d.id, true);
  }

  cerrarHorario(): void {
    this.horarioDoctor.set(null);
    this.horarioEditando.set(null);
  }

  // Al abrir, el tablero se desplaza al primer bloque (o a las 7 a.m.).
  cargarHorarios(doctorId: string, desplazar = false): void {
    this.srv.listarHorarios(doctorId).subscribe((data) => {
      this.horarios.set(data);
      if (desplazar) {
        const primero = data.length ? Math.min(...data.map((h) => this.aMinutos(h.hora_inicio))) : 7 * 60;
        this.desplazarTableroA(Math.min(primero, 7 * 60));
      }
    });
  }

  agregarHorario(): void {
    if (this.horarioForm.invalid) return;
    const doctor = this.horarioDoctor();
    if (!doctor) return;
    const data = this.horarioForm.getRawValue();
    this.srv.crearHorario(doctor.id, {
      dia_semana: Number(data.dia_semana),
      hora_inicio: data.hora_inicio!,
      hora_fin: data.hora_fin!,
      sucursal_id: data.sucursal_id || undefined,
    }).subscribe({
      next: () => {
        this.toast.exito('Horario agregado.');
        this.horarioForm.patchValue({ hora_inicio: '', hora_fin: '' });
        this.cargarHorarios(doctor.id);
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo agregar el horario'),
    });
  }

  private avisarHorario(mensaje: string, n: number): void {
    if (n > 0) this.toast.advertencia(`${mensaje} ${n === 1 ? '1 cita pasó' : n + ' citas pasaron'} a «Por reagendar».`);
    else this.toast.exito(mensaje);
  }

  async eliminarHorario(h: DoctorHorario): Promise<void> {
    const doctor = this.horarioDoctor();
    if (!doctor) return;
    if (!(await this.confirm.confirmar({
      titulo: '¿Eliminar este bloque de horario?',
      mensaje: 'Si hay citas que quedan fuera del horario, te avisamos antes.',
      aceptar: 'Eliminar',
      peligroso: true,
    }))) return;
    this.srv.eliminarHorario(h.id).subscribe({
      next: (res) => {
        if (this.horarioEditando()?.id === h.id) this.cancelarEdicionBloque();
        this.cargarHorarios(doctor.id);
        this.avisarHorario('Horario eliminado.', res.citas_afectadas);
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo eliminar el horario'),
    });
  }

  // Deshabilitar un bloque (en vez de eliminarlo) lo saca del calculo de
  // disponibilidad en Citas sin perder el bloque -- util cuando el doctor
  // esta en una campana y no se quiere que su horario regular aparezca
  // como disponible mientras tanto. Se puede volver a habilitar despues.
  toggleActivoHorario(h: DoctorHorario): void {
    const doctor = this.horarioDoctor();
    if (!doctor) return;
    this.srv.actualizarHorario(h.id, { activo: !h.activo }).subscribe({
      next: ({ citas_afectadas }) => { this.avisarHorario('Horario actualizado.', citas_afectadas); this.cargarHorarios(doctor.id); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo actualizar el bloque'),
    });
  }
}
