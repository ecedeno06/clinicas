# Plan: archivos en Cloudflare R2

Estado: **propuesto, sin empezar** (2026-12-17).
Modelo: la implementación de ise (`c:\proyectos\ise`), que ya guarda videos y adjuntos en R2.

## Por qué

Hoy clinica solo guarda imágenes pequeñas (20-40 KB), en base64, dentro de columnas `text`:

| Columna | Alcance |
|---|---|
| `empresas.logo` | por clínica |
| `usuarios.avatar` | global |
| `pacientes.foto` | global |
| `doctores.foto` | global |

No hay documentos guardados: ni resultados de laboratorio, ni PDF, ni firmas. Las recetas y órdenes se generan a partir de los datos.

R2 sirve sobre todo para lo que viene, los **documentos médicos** (resultados de laboratorio, estudios escaneados). `DISENO-LABORATORIO-QR-EXTERNO.md` ya recomienda R2 con enlaces firmados para esos adjuntos. Pasar las fotos actuales a R2 es opcional y aporta poco.

## Cómo lo hace ise

Archivos de referencia en ise:

- `backend/src/utils/almacenR2.js`: cliente S3 contra R2, claves, URL firmadas, comprobar y borrar.
- `backend/src/utils/videosAdjuntos.js`: iniciar y confirmar una subida.
- `backend/src/utils/barredorR2.js`: limpieza de subidas abandonadas.
- `backend/src/utils/archivos.js`: lista blanca de tipos y límites de tamaño.
- `frontend/src/app/core/services/videos.service.ts`: subida con progreso y cancelación.
- `frontend/src/app/core/interceptors/auth.interceptor.ts`: el token solo va a la API.
- Migración `prisma/migrations/20261115010000_adjuntos_r2`.

Flujo:

1. **Iniciar.** El servidor valida nombre, tipo y tamaño, apunta la subida como pendiente y devuelve una URL firmada de subida, válida 15 minutos. El tipo y el tamaño van dentro de la firma.
2. **Subir.** El navegador sube el archivo directo a R2, sin pasar por Render.
3. **Confirmar.** El servidor comprueba que el objeto existe y que su tamaño coincide. En una transacción crea el adjunto y borra la subida pendiente. Si no coincide, descarta la subida y el objeto.
4. **Leer.** Cada lectura comprueba permisos y devuelve una URL firmada de corta duración.
5. **Limpiar.** Al arrancar y cada 6 horas se borran las subidas sin confirmar de más de 24 horas.
6. **Sin las variables `R2_*`** la función queda apagada y responde 503, sin romper nada.

Claves de objeto: `empresas/<empresa_id>/<modulo>/<padre_id>/<uuid>.<ext>`. El nombre original nunca va en la clave.

## Fases

### Fase 1: base

- Dependencias del backend: `@aws-sdk/client-s3` y `@aws-sdk/s3-request-presigner`.
- `backend/src/utils/almacenR2.js` y `barredorR2.js`, copiados de ise y pasados de Prisma a `pg` (`pool.query`).
- `backend/src/utils/adjuntosR2.js`: versión genérica de `videosAdjuntos.js`, para cualquier módulo.
- Migración `074_almacen_r2.sql` con la tabla `subidas_r2`: `empresa_id`, destino, `padre_id`, `clave_r2`, nombre, mime, tamaño, `usuario_id`, `created_at`. Actualizar `schema.sql` y `migrations/README.md`.
- Variables en `backend/.env.example`: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`.
- Frontend:
  - `ArchivosService`, como el `VideosService` de ise.
  - Revisar el interceptor de autenticación: debe añadir el token **solo** a las llamadas a nuestra API, porque R2 rechaza una URL firmada que lleve otra cabecera `Authorization`.
- Que el interceptor no cierre la sesión por un 401 o 403 que venga de R2.

### Fase 2: adjuntos de laboratorio

- Tabla `laboratorio_adjuntos`:
  - columnas `empresa_id`, `orden_id`, `clave_r2`, nombre, mime, tamaño, `subido_por`, `created_at`;
  - al borrar la orden, se borran también sus adjuntos (`on delete cascade`).
- Tipos permitidos: PDF, JPG y PNG. HTML y SVG, nunca. El servidor decide el tipo, no el navegador.
- Límite de tamaño por archivo, configurable por clínica, con un tope de 20 MB.
- Ver el adjunto con una URL firmada de pocos minutos, después de comprobar `empresa_id` y permisos.
- Cada vez que alguien abre un adjunto, queda en `accesos_ficha`.
- Antes de borrar una orden, una cita o un paciente, juntar sus claves y borrar los objetos en R2, como hace `clavesR2` en ise.

### Fase 3: documentos compartidos

- El paciente abre su adjunto desde el enlace público de documentos compartidos.
- La URL firmada solo se entrega después de comprobar la fecha de nacimiento.

### Fase 4 (opcional): fotos y logos

- Un script de una sola vez:
  1. lee cada imagen en base64;
  2. la sube a R2;
  3. guarda la clave en una nueva columna `*_clave`;
  4. vacía la columna de texto.
- Durante la transición se siguen leyendo las dos formas. Un CHECK exige que la imagen esté en un solo sitio, como en ise.
- Ventaja: la lista de citas y otras listas dejan de enviar cada foto en base64 en cada fila.
- Los logos se ven en páginas públicas (pedir cita, videollamada). Pueden ir en un almacén público o detrás de un dominio propio, sin firma.
- Las fotos de pacientes se quedan en el almacén privado.
- En vistas que se quedan abiertas mucho rato, como el calendario, las URL firmadas caducan: hay que renovarlas.

## Qué hace el usuario en Cloudflare

1. Crear dos almacenes privados: `clinica-adjuntos` (producción) y `clinica-adjuntos-dev` (local).
2. En el CORS de cada almacén, permitir PUT, GET y HEAD desde `https://clinicas-drab.vercel.app`, `http://localhost:4200` y `http://localhost:4201`.
3. Crear un token de API con permiso «Object Read & Write» solo para esos dos almacenes.
4. Poner las cuatro variables `R2_*` en Render (con `clinica-adjuntos`) y en `backend/.env` local (con `clinica-adjuntos-dev`).

Claude no ve ni escribe esos valores.

## Riesgos

- **Enlace filtrado:** una URL firmada que se filtra sirve hasta que caduca. Hay que darles pocos minutos de vida.
- **Archivos huérfanos:** al borrar una clínica, un paciente o una orden hay que borrar también sus objetos en R2.
- **CORS:** las URL de vista previa de Vercel no están en la lista de CORS, así que ahí no se puede subir.
- **Latencia:** firmar una URL es local, pero comprobar el objeto en R2 añade una llamada en cada confirmación.
- **Privacidad:** la política tendría que nombrar a Cloudflare como proveedor que guarda datos de salud. Eso obliga a publicar una versión nueva, y todos tendrán que aceptarla otra vez.

## Recomendación

Empezar por las fases 1 y 2 juntas, en local, contra `clinica-adjuntos-dev`. Antes de subirlas a producción hay que:

- publicar el cambio en la política de privacidad;
- aplicar la migración 074 en Neon.
