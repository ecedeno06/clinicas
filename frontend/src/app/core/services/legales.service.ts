import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { DocumentoLegal, PendienteLegal, TextoLegal, TextosLegales, UsuarioAceptaciones } from '../models/models';

export const TITULO_LEGAL: Record<DocumentoLegal, string> = {
  terminos: 'Términos y condiciones',
  privacidad: 'Política de privacidad',
};

@Injectable({ providedIn: 'root' })
export class LegalesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/legales`;

  // Sin sesion.
  publico(documento: DocumentoLegal): Observable<TextoLegal> {
    return this.http.get<TextoLegal>(`${this.base}/publico/${documento}`);
  }

  // Cualquier sesion.
  estado(): Observable<{ pendientes: PendienteLegal[] }> {
    return this.http.get<{ pendientes: PendienteLegal[] }>(`${this.base}/estado`);
  }

  // versiones: las que el usuario tuvo a la vista.
  aceptar(pendientes: PendienteLegal[], datosSensibles: boolean, transferencia: boolean): Observable<{ pendientes: PendienteLegal[] }> {
    return this.http.post<{ pendientes: PendienteLegal[] }>(`${this.base}/aceptar`, {
      versiones: Object.fromEntries(pendientes.map((p) => [p.documento, p.version])),
      datos_sensibles: datosSensibles,
      transferencia_internacional: transferencia,
    });
  }

  // Lo siguiente, solo super-admin.
  aceptaciones(): Observable<{ versiones: Record<DocumentoLegal, string>; usuarios: UsuarioAceptaciones[] }> {
    return this.http.get<{ versiones: Record<DocumentoLegal, string>; usuarios: UsuarioAceptaciones[] }>(`${this.base}/aceptaciones`);
  }

  ponerPendiente(usuario_ids: string[], password: string): Observable<{ anuladas: number }> {
    return this.http.post<{ anuladas: number }>(`${this.base}/aceptaciones/pendiente`, { usuario_ids, password });
  }

  textos(documento: DocumentoLegal): Observable<TextosLegales> {
    return this.http.get<TextosLegales>(`${this.base}/textos/${documento}`);
  }

  version(id: string): Observable<TextoLegal> {
    return this.http.get<TextoLegal>(`${this.base}/versiones/${id}`);
  }

  guardarBorrador(documento: DocumentoLegal, contenido: string): Observable<{ contenido: string }> {
    return this.http.put<{ contenido: string }>(`${this.base}/textos/${documento}`, { contenido });
  }

  descartarBorrador(documento: DocumentoLegal): Observable<void> {
    return this.http.delete<void>(`${this.base}/textos/${documento}`);
  }

  publicar(documento: DocumentoLegal, password: string): Observable<{ version: string }> {
    return this.http.post<{ version: string }>(`${this.base}/textos/${documento}/publicar`, { password });
  }
}
