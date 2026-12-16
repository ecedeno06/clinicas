import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { LoginIlustracionComponent } from './login-ilustracion/login-ilustracion.component';
import { EmpresaSeleccionable } from '../../core/models/models';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, LoginIlustracionComponent, RouterLink],
  templateUrl: './login.component.html',
  styleUrl: './login.component.css',
})
export class LoginComponent {
  cargando = signal(false);
  error = signal<string | null>(null);
  empresasParaElegir = signal<EmpresaSeleccionable[] | null>(null);
  verPassword = signal(false);

  // Login detenido esperando el codigo de la app autenticadora.
  usuarioId2FA = signal<string | null>(null);
  codeForm = this.fb.group({ code: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]] });

  // "Olvidaste tu pista" -- consulta publica antes de autenticarse.
  cargandoPista = signal(false);
  pista = signal<string | null>(null);
  pistaError = signal<string | null>(null);

  // "Olvidaste tu contrasena" -- envia un enlace de restablecimiento por
  // correo. mensajeOlvido siempre es el mensaje generico del backend
  // (nunca revela si el correo existe), tanto en exito como en error de
  // formato -- solo un fallo real de red muestra algo distinto.
  mostrarOlvidoPassword = signal(false);
  emailOlvidoForm = this.fb.group({ email: ['', [Validators.required, Validators.email]] });
  cargandoOlvido = signal(false);
  mensajeOlvido = signal<string | null>(null);

  // "Perdi acceso a mi 2FA" -- desde la pantalla que pide el codigo de la
  // app autenticadora. usuarioId ya viene validado por contrasena (lo puso
  // el login al detectar 2FA activo), asi que no hace falta pedir el email.
  // mensajeRecuperacion2FA siempre es el mensaje generico del backend en
  // exito; en error (frase-reto incorrecta) se ofrece notificar a un
  // administrador en vez de reintentar (un solo intento, sin retry).
  mostrarRecuperacion2FA = signal(false);
  cargandoRecuperacion2FA = signal(false);
  mensajeRecuperacion2FA = signal<string | null>(null);
  fallaRecuperacion2FA = signal(false);
  cargandoNotificarAdmin = signal(false);
  fraseRetoRecuperacionForm = this.fb.group({ frase_reto: [''] });

  form = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });

  constructor(private fb: FormBuilder, private auth: AuthService, private router: Router) {}

  campoInvalido(campo: 'email' | 'password'): boolean {
    const control = this.form.controls[campo];
    return control.invalid && control.touched;
  }

  // Chrome no avisa a Angular de los datos autocompletados hasta que el
  // usuario interactua con la pagina: por eso el boton no se deshabilita
  // por form.invalid y aqui se leen los valores directo de los inputs.
  enviar(emailInput: HTMLInputElement, passwordInput: HTMLInputElement) {
    if (this.cargando()) return;
    this.form.setValue({ email: emailInput.value, password: passwordInput.value });
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      (this.form.controls.email.invalid ? emailInput : passwordInput).focus();
      return;
    }
    this.cargando.set(true);
    this.error.set(null);
    const { email, password } = this.form.getRawValue();

    this.auth.login(email!, password!).subscribe({
      next: (res) => {
        this.cargando.set(false);
        if ('requiere2FA' in res) {
          this.usuarioId2FA.set(res.usuarioId);
          this.codeForm.reset();
        } else if ('requiereSeleccionEmpresa' in res) {
          this.empresasParaElegir.set(res.empresas);
        } else {
          this.router.navigate(this.destinoTrasLogin());
        }
      },
      error: (err) => {
        this.cargando.set(false);
        this.error.set(err?.error?.mensaje || 'No se pudo iniciar sesión');
      },
    });
  }

  // Los roles 'paciente' y 'doctor' no tienen acceso a /dashboard (ver
  // staff.guard.ts) -- cada uno entra directo a su propio portal.
  private destinoTrasLogin(): string[] {
    const rol = this.auth.usuario()?.rol;
    if (rol === 'paciente') return ['/portal/perfil'];
    if (rol === 'doctor') return ['/portal-doctor/perfil'];
    return ['/dashboard'];
  }

  enviarCodigo2FA(): void {
    if (this.codeForm.invalid || !this.usuarioId2FA()) return;
    this.cargando.set(true);
    this.error.set(null);
    this.auth.verificar2FA(this.usuarioId2FA()!, this.codeForm.getRawValue().code!).subscribe({
      next: (res) => {
        this.cargando.set(false);
        if ('requiereSeleccionEmpresa' in res) {
          this.usuarioId2FA.set(null);
          this.empresasParaElegir.set(res.empresas);
        } else {
          this.router.navigate(this.destinoTrasLogin());
        }
      },
      error: (err) => {
        this.cargando.set(false);
        this.error.set(err?.error?.mensaje || 'Código inválido');
      },
    });
  }

  cancelar2FA(): void {
    this.usuarioId2FA.set(null);
    this.codeForm.reset();
    this.error.set(null);
    this.mostrarRecuperacion2FA.set(false);
    this.mensajeRecuperacion2FA.set(null);
    this.fallaRecuperacion2FA.set(false);
    this.fraseRetoRecuperacionForm.reset();
  }

  abrirRecuperacion2FA(): void {
    this.mostrarRecuperacion2FA.set(true);
    this.mensajeRecuperacion2FA.set(null);
    this.fallaRecuperacion2FA.set(false);
    this.fraseRetoRecuperacionForm.reset();
  }

  cerrarRecuperacion2FA(): void {
    this.mostrarRecuperacion2FA.set(false);
    this.mensajeRecuperacion2FA.set(null);
    this.fallaRecuperacion2FA.set(false);
  }

  // Un solo intento: si falla, no se vuelve a llamar a este metodo -- la
  // pantalla ofrece "Notificar a un administrador" o "Volver", ambos
  // terminan en cancelar2FA().
  enviarRecuperacion2FA(): void {
    if (!this.usuarioId2FA()) return;
    this.cargandoRecuperacion2FA.set(true);
    this.mensajeRecuperacion2FA.set(null);
    this.fallaRecuperacion2FA.set(false);
    const frase = this.fraseRetoRecuperacionForm.getRawValue().frase_reto || '';
    this.auth.solicitarRecuperacion2FA(this.usuarioId2FA()!, frase).subscribe({
      next: (res) => {
        this.cargandoRecuperacion2FA.set(false);
        this.mensajeRecuperacion2FA.set(res.mensaje);
      },
      error: (err) => {
        this.cargandoRecuperacion2FA.set(false);
        this.fallaRecuperacion2FA.set(true);
        this.mensajeRecuperacion2FA.set(err?.error?.mensaje || 'No se pudo procesar la solicitud.');
      },
    });
  }

  notificarAdmin2FA(): void {
    if (!this.usuarioId2FA()) return;
    this.cargandoNotificarAdmin.set(true);
    this.auth.notificarAdmin2FA(this.usuarioId2FA()!).subscribe({
      next: () => {
        this.cargandoNotificarAdmin.set(false);
        this.cancelar2FA();
      },
      error: () => {
        this.cargandoNotificarAdmin.set(false);
        this.cancelar2FA();
      },
    });
  }

  verPista(emailInput: HTMLInputElement): void {
    const email = emailInput.value;
    this.pista.set(null);
    if (!email) {
      this.pistaError.set('Escribe tu correo primero.');
      return;
    }
    this.pista.set(null);
    this.pistaError.set(null);
    this.cargandoPista.set(true);
    this.auth.obtenerPista(email).subscribe({
      next: (res) => {
        this.cargandoPista.set(false);
        this.pista.set(res.pista);
      },
      error: (err) => {
        this.cargandoPista.set(false);
        this.pistaError.set(err?.error?.mensaje || 'No se pudo obtener la pista');
      },
    });
  }

  abrirOlvidoPassword(emailInput: HTMLInputElement): void {
    this.form.controls.email.setValue(emailInput.value);
    this.mostrarOlvidoPassword.set(true);
    this.emailOlvidoForm.reset({ email: this.form.getRawValue().email || '' });
    this.mensajeOlvido.set(null);
  }

  cerrarOlvidoPassword(): void {
    this.mostrarOlvidoPassword.set(false);
    this.mensajeOlvido.set(null);
  }

  enviarOlvidoPassword(): void {
    if (this.emailOlvidoForm.invalid) return;
    this.cargandoOlvido.set(true);
    this.mensajeOlvido.set(null);
    this.auth.olvidarPassword(this.emailOlvidoForm.getRawValue().email!).subscribe({
      next: (res) => {
        this.cargandoOlvido.set(false);
        this.mensajeOlvido.set(res.mensaje);
      },
      error: (err) => {
        this.cargandoOlvido.set(false);
        this.mensajeOlvido.set(err?.error?.mensaje || 'No se pudo procesar la solicitud. Intenta de nuevo.');
      },
    });
  }

  elegirEmpresa(empresaId: string | null, rol: string) {
    this.cargando.set(true);
    this.error.set(null);
    this.auth.seleccionarEmpresa(empresaId, rol).subscribe({
      next: () => this.router.navigate(this.destinoTrasLogin()),
      error: (err) => {
        this.cargando.set(false);
        this.error.set(err?.error?.mensaje || 'No se pudo seleccionar la clínica');
      },
    });
  }

  cancelarSeleccion() {
    this.empresasParaElegir.set(null);
    this.error.set(null);
  }
}
