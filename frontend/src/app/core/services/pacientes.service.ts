import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { HistoriaClinica, OrdenLaboratorio, Paciente, Receta, SignosVitales } from '../models/models';

export type FichaMedica = Pick<Paciente, 'tipo_sangre' | 'alergias' | 'medicacion_actual'>;

@Injectable({ providedIn: 'root' })
export class PacientesService {
  private base = `${environment.apiUrl}/pacientes`;
  constructor(private http: HttpClient) {}

  // mios: a un doctor, solo sus pacientes (los que tienen alguna cita con el).
  listar(mios = false): Observable<Paciente[]> { return this.http.get<Paciente[]>(this.base, { params: mios ? { mios: '1' } : {} }); }
  obtener(id: string): Observable<Paciente> { return this.http.get<Paciente>(`${this.base}/${id}`); }
  crear(data: any): Observable<Paciente> { return this.http.post<Paciente>(this.base, data); }
  actualizar(id: string, data: any): Observable<Paciente> { return this.http.put<Paciente>(`${this.base}/${id}`, data); }

  // Solo los datos medicos que se corrigen desde la consulta; funciona aunque
  // el paciente ya tenga acceso al portal.
  actualizarFichaMedica(id: string, data: Partial<FichaMedica>): Observable<FichaMedica> {
    return this.http.put<FichaMedica>(`${this.base}/${id}/ficha-medica`, data);
  }

  eliminar(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/${id}`); }
  historial(id: string): Observable<HistoriaClinica[]> { return this.http.get<HistoriaClinica[]>(`${this.base}/${id}/historial`); }

  // Ordenado cronologicamente (mas antiguo primero), para calcular
  // tendencias (ej. peso subio/bajo respecto a la consulta anterior).
  signosVitalesHistorial(id: string): Observable<SignosVitales[]> {
    return this.http.get<SignosVitales[]>(`${this.base}/${id}/signos-vitales-historial`);
  }

  buscarPorIdentificacion(identificacion: string): Observable<{ existe: boolean; paciente?: Paciente }> {
    return this.http.get<{ existe: boolean; paciente?: Paciente }>(`${this.base}/buscar`, { params: { identificacion } });
  }

  // Todas las ordenes de laboratorio del paciente en esta clinica, de
  // cualquier cita, ordenadas de la mas reciente a la mas antigua.
  laboratorioHistorial(id: string): Observable<OrdenLaboratorio[]> {
    return this.http.get<OrdenLaboratorio[]>(`${this.base}/${id}/laboratorio-historial`);
  }

  // Todas las recetas del paciente en esta clinica, de cualquier cita.
  recetasHistorial(id: string): Observable<Receta[]> {
    return this.http.get<Receta[]>(`${this.base}/${id}/recetas-historial`);
  }

  // Crea/reutiliza una cuenta de acceso de solo lectura para el paciente
  // (rol 'paciente') y le envia el correo con las credenciales.
  invitar(id: string, confirmarVincularExistente = false): Observable<Paciente> {
    return this.http.post<Paciente>(`${this.base}/${id}/invitar`, confirmarVincularExistente ? { confirmarVincularExistente: true } : {});
  }

  // Revoca el acceso de paciente en ESTA clinica (no borra la cuenta ni
  // su acceso en otras clinicas donde tambien sea paciente).
  desinvitar(id: string): Observable<Paciente> {
    return this.http.delete<Paciente>(`${this.base}/${id}/invitar`);
  }

  resetearPassword(id: string, password?: string): Observable<{ mensaje: string }> {
    return this.http.post<{ mensaje: string }>(`${this.base}/${id}/resetear-password`, password ? { password } : {});
  }

  // Corrige el correo de LOGIN de la cuenta ya vinculada (usuarios.email) --
  // distinto de "actualizar", que edita el correo de contacto del paciente.
  cambiarCorreoAcceso(id: string, email: string): Observable<Paciente> {
    return this.http.put<Paciente>(`${this.base}/${id}/correo-acceso`, { email });
  }

  // Le envia al paciente el correo de consentimiento para compartir su
  // historial clinico entre clinicas -- ver
  // pacientes.controller.js#solicitarConsentimientoDatos.
  solicitarConsentimientoDatos(id: string): Observable<Paciente> {
    return this.http.post<Paciente>(`${this.base}/${id}/consentimiento-datos`, {});
  }

  // Desactiva el compartir directamente, sin correo/OTP (el staff puede
  // hacerlo aunque solo el paciente pueda ACTIVARLO) -- ver
  // pacientes.controller.js#rechazarConsentimientoDatos.
  rechazarConsentimientoDatos(id: string): Observable<Paciente> {
    return this.http.delete<Paciente>(`${this.base}/${id}/consentimiento-datos`);
  }
}
