import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Doctor, Disponibilidad, DoctorHorario, MiPaciente, PerfilDoctor } from '../models/models';

export type ViaInvitacion = 'correo' | 'whatsapp';

export interface InvitacionDoctor extends Doctor {
  // La cuenta ya era de doctor y solo le faltaba el enlace con su ficha.
  solo_enlazada: boolean;
  cuenta_nueva: boolean;
  correo_acceso: string;
  // Solo por WhatsApp y con cuenta nueva: enlace de un uso para crear la contraseña.
  token_clave: string | null;
}

@Injectable({ providedIn: 'root' })
export class DoctoresService {
  private base = `${environment.apiUrl}/doctores`;
  private baseHorarios = `${environment.apiUrl}/horarios`;
  constructor(private http: HttpClient) {}

  listar(): Observable<Doctor[]> { return this.http.get<Doctor[]>(this.base); }
  obtener(id: string): Observable<Doctor> { return this.http.get<Doctor>(`${this.base}/${id}`); }
  crear(data: any): Observable<Doctor> { return this.http.post<Doctor>(this.base, data); }
  actualizar(id: string, data: any): Observable<Doctor> { return this.http.put<Doctor>(`${this.base}/${id}`, data); }
  eliminar(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/${id}`); }

  buscarPorIdentificacion(identificacion: string): Observable<{ existe: boolean; doctor?: Doctor }> {
    return this.http.get<{ existe: boolean; doctor?: Doctor }>(`${this.base}/buscar`, { params: { identificacion } });
  }

  listarHorarios(doctorId: string): Observable<DoctorHorario[]> { return this.http.get<DoctorHorario[]>(`${this.base}/${doctorId}/horarios`); }
  crearHorario(doctorId: string, data: { dia_semana: number; hora_inicio: string; hora_fin: string; sucursal_id?: string }): Observable<DoctorHorario> {
    return this.http.post<DoctorHorario>(`${this.base}/${doctorId}/horarios`, data);
  }
  eliminarHorario(id: string): Observable<{ eliminado: boolean; citas_afectadas: number }> {
    return this.http.delete<{ eliminado: boolean; citas_afectadas: number }>(`${this.baseHorarios}/${id}`);
  }
  actualizarHorario(id: string, data: { activo?: boolean; dia_semana?: number; hora_inicio?: string; hora_fin?: string; sucursal_id?: string }): Observable<DoctorHorario> {
    return this.http.put<DoctorHorario>(`${this.baseHorarios}/${id}`, data);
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
}
