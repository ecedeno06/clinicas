import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { EMPTY, Observable, catchError, from, switchMap, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Doctor, Disponibilidad, DoctorHorario, MiConsulta, MiPaciente, PerfilDoctor } from '../models/models';
import { formatoAmPm } from '../utils/hora12.util';
import { formatoFechaDiaMesAbrAnio } from '../utils/fecha.util';
import { ConfirmService } from './confirm.service';

export type ViaInvitacion = 'correo' | 'whatsapp';

export interface InvitacionDoctor extends Doctor {
  // La cuenta ya era de doctor y solo le faltaba el enlace con su ficha.
  solo_enlazada: boolean;
  cuenta_nueva: boolean;
  correo_acceso: string;
  // Solo por WhatsApp y con cuenta nueva: enlace de un uso para crear la contraseña.
  token_clave: string | null;
}

// Bloque activo de un doctor de la clinica. Sin sucursal ni horas: atiende en otra
// clinica, asi que tiene horario pero no en esta.
export interface BloqueClinica {
  doctor_id: string;
  sucursal_id: string | null;
  dia_semana: number | null;
  hora_inicio: string | null;
  hora_fin: string | null;
}

@Injectable({ providedIn: 'root' })
export class DoctoresService {
  private base = `${environment.apiUrl}/doctores`;
  private baseHorarios = `${environment.apiUrl}/horarios`;
  private readonly confirm = inject(ConfirmService);
  constructor(private http: HttpClient) {}

  listar(): Observable<Doctor[]> { return this.http.get<Doctor[]>(this.base); }
  obtener(id: string): Observable<Doctor> { return this.http.get<Doctor>(`${this.base}/${id}`); }
  crear(data: any): Observable<Doctor> { return this.http.post<Doctor>(this.base, data); }
  actualizar(id: string, data: any): Observable<Doctor> { return this.http.put<Doctor>(`${this.base}/${id}`, data); }
  eliminar(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/${id}`); }

  buscarPorIdentificacion(identificacion: string): Observable<{ existe: boolean; doctor?: Doctor }> {
    return this.http.get<{ existe: boolean; doctor?: Doctor }>(`${this.base}/buscar`, { params: { identificacion } });
  }

  horariosDeLaClinica(): Observable<BloqueClinica[]> { return this.http.get<BloqueClinica[]>(`${this.base}/horarios`); }
  listarHorarios(doctorId: string): Observable<DoctorHorario[]> { return this.http.get<DoctorHorario[]>(`${this.base}/${doctorId}/horarios`); }
  crearHorario(doctorId: string, data: { dia_semana: number; hora_inicio: string; hora_fin: string; sucursal_id?: string }): Observable<DoctorHorario> {
    return this.http.post<DoctorHorario>(`${this.base}/${doctorId}/horarios`, data);
  }
  eliminarHorario(id: string): Observable<{ eliminado: boolean; citas_afectadas: number }> {
    return this.avisandoCitasFuera((confirmar) =>
      this.http.delete<{ eliminado: boolean; citas_afectadas: number }>(`${this.baseHorarios}/${id}`, { params: { confirmar } }));
  }
  actualizarHorario(id: string, data: { activo?: boolean; dia_semana?: number; hora_inicio?: string; hora_fin?: string; sucursal_id?: string }): Observable<DoctorHorario & { citas_afectadas: number }> {
    return this.avisandoCitasFuera((confirmar) =>
      this.http.put<DoctorHorario & { citas_afectadas: number }>(`${this.baseHorarios}/${id}`, { ...data, confirmar }));
  }

  // Si el cambio deja citas fuera del horario, el servidor no lo guarda: se avisa
  // cuales son y, si el usuario acepta, se repite confirmado. Si cancela, termina
  // sin emitir nada.
  private avisandoCitasFuera<T>(pedir: (confirmar: boolean) => Observable<T>): Observable<T> {
    return pedir(false).pipe(catchError((err: HttpErrorResponse) => {
      if (err.error?.codigo !== 'CITAS_FUERA') return throwError(() => err);
      const citas: { fecha: string; hora_inicio: string; paciente_nombre: string }[] = err.error.citas;
      const n = citas.length;
      const lista = citas.slice(0, 5).map((c) => `• ${c.paciente_nombre}, ${formatoFechaDiaMesAbrAnio(c.fecha)}, ${formatoAmPm(c.hora_inicio)}`);
      if (n > 5) lista.push(`• y ${n - 5} más`);
      return from(this.confirm.confirmar({
        titulo: n === 1 ? 'Una cita queda fuera del horario' : `${n} citas quedan fuera del horario`,
        mensaje: `${lista.join('\n')}\n\nSi continúas, ${n === 1 ? 'pasará' : 'pasarán'} a «Por reagendar» y habrá que darle${n === 1 ? '' : 's'} otra hora. ¿Deseas continuar?`,
        aceptar: 'Continuar',
        peligroso: true,
      })).pipe(switchMap((si) => (si ? pedir(true) : EMPTY)));
    }));
  }

  disponibilidad(doctorId: string, fecha: string): Observable<Disponibilidad> {
    return this.http.get<Disponibilidad>(`${this.base}/${doctorId}/disponibilidad`, { params: { fecha } });
  }

  // Da/quita acceso al sistema (rol 'doctor' en la clinica activa) y
  // resetea la contrasena -- solo admin (ver doctores.routes.js).
  invitar(id: string, via: ViaInvitacion, confirmarVincularExistente = false): Observable<InvitacionDoctor> {
    return this.http.post<InvitacionDoctor>(`${this.base}/${id}/invitar`, { via, confirmarVincularExistente });
  }
  desinvitar(id: string): Observable<Doctor> {
    return this.http.delete<Doctor>(`${this.base}/${id}/invitar`);
  }
  resetearPassword(id: string, password?: string): Observable<{ mensaje: string }> {
    return this.http.post<{ mensaje: string }>(`${this.base}/${id}/resetear-password`, password ? { password } : {});
  }

  // Corrige el correo de LOGIN de la cuenta ya vinculada (usuarios.email) --
  // distinto de "actualizar", que edita el correo de contacto del doctor.
  cambiarCorreoAcceso(id: string, email: string): Observable<Doctor> {
    return this.http.put<Doctor>(`${this.base}/${id}/correo-acceso`, { email });
  }

  // Portal del doctor: sus datos + en que clinicas tiene rol 'doctor'.
  miPerfil(): Observable<PerfilDoctor> {
    return this.http.get<PerfilDoctor>(`${this.base}/mi-perfil`);
  }

  // Los de todas las clinicas donde atiende, no solo la activa.
  misPacientes(): Observable<MiPaciente[]> {
    return this.http.get<MiPaciente[]>(`${this.base}/mis-pacientes`);
  }
  miHistorial(pacienteId: string): Observable<MiConsulta[]> {
    return this.http.get<MiConsulta[]>(`${this.base}/mis-pacientes/${pacienteId}/historial`);
  }
}
