# Integrar un agente de IA al proyecto

## Contexto

Exploracion de que tan viable es integrar IA generativa (tipo Anthropic/OpenAI)
a este sistema. Conclusion: es viable sobre la arquitectura actual (Node/Express
+ Angular), sin reescribir nada existente. Se identificaron 3 casos de uso,
mas una fase 0 de infraestructura comun que los 3 necesitan.

Confirmado en el codigo: **no hay ningun SDK de IA instalado todavia**, y el
"WhatsApp" del sistema hoy son enlaces `wa.me` (abren la app del usuario) --
no hay integracion real de envio/recepcion programatica de mensajes. Esto
importa para la Fase 3 (ver abajo).

Orden recomendado (de menor a mayor riesgo/complejidad): Fase 0 -> Fase 1 ->
Fase 2 -> Fase 3 (portal) -> Fase 3 (WhatsApp, aparte).

---

## Fase 0 -- Infraestructura comun

Prerrequisito de las otras 3 fases -- sin esto, cada caso de uso reinventaria
su propia llamada HTTP, su propio manejo de errores, y no habria forma
centralizada de saber cuanto se esta gastando ni que se le mando a un tercero.

**Backend**

- `backend/src/utils/iaAgente.js`: wrapper unico de la llamada al proveedor de
  IA (recomendado `@anthropic-ai/sdk`, dado que ya se trabaja en este
  ecosistema). Expone algo como:
  ```js
  async function completarTexto({ sistema, prompt, maxTokens = 500 }) { ... }
  ```
  Nadie mas en el backend llama al SDK directo -- todos pasan por esta
  funcion, asi el logging/limite de uso/cambio de proveedor se hace en un
  solo lugar.
- `.env`: `IA_API_KEY=` -- mismo patron que `MAPKEY`/`CRYPTO_SECRET_KEY`
  (nunca en el frontend, nunca commiteada).
- Migracion nueva `0XX_ia_uso_log.sql`: tabla `ia_uso_log` (`id`,
  `empresa_id`, `usuario_id`, `caso_uso` texto -- ej.
  `'redactar_whatsapp'`/`'resumen_historia'`, `tokens_entrada`,
  `tokens_salida`, `costo_estimado`, `created_at`). Cada llamada a
  `iaAgente.js` inserta una fila -- permite auditar despues que se le mando
  a un tercero, y controlar costo por clinica.
- Rate-limit: reusar el mismo patron ya usado en rutas publicas
  (`express-rate-limit`, visto en `/auth/pista` y `/auth/forgot-password`)
  pero por `usuario_id` en vez de por IP -- ej. maximo 30 llamadas/hora por
  usuario.
- Registro de rutas: nueva linea en `backend/src/routes/index.js` ->
  `router.use('/ia', require('./ia.routes'));`, protegida con
  `requireAuth` (ninguna de las 3 fases es publica).

---

## Fase 1 -- Asistente administrativo interno

**Riesgo: bajo** (datos ya visibles al staff, nada nuevo se expone).

Casos: redactar/mejorar un mensaje de WhatsApp antes de enviarlo, resumir
"como estuvo el dia" a partir de las citas ya cargadas.

**Backend**

- `POST /api/ia/redactar-whatsapp` (`requireRol('admin', 'recepcionista',
  'doctor')`): recibe `{ tipo: 'confirmacion_cita' | 'recordatorio' |
  'libre', contexto: {...}, instruccion?: string }`, donde `contexto` es lo
  mismo que ya arma `compartirUbicacionCita.util.ts` en el frontend
  (paciente, doctor, fecha, sucursal) -- no se manda nada que el staff no
  vea ya. Devuelve `{ texto: string }`.
- `POST /api/ia/resumen-agenda`: recibe las citas del dia (ya cargadas en
  el Dashboard) y devuelve un resumen en 2-3 lineas.

**Frontend**

- Donde se arma el mensaje de WhatsApp, boton "Mejorar con IA" junto al
  textarea del mensaje antes de enviarlo -- llama al endpoint, reemplaza el
  texto en el mismo textarea (editable), nunca se manda directo.
- En el Dashboard, card opcional "Resumen del dia" que llama a
  `resumen-agenda` on-demand (no automatico, para no gastar en cada carga
  de pagina).

**Guardarrail clave:** el texto generado siempre aterriza en un campo
editable, nunca se dispara el envio de WhatsApp automaticamente. El usuario
sigue apretando "Enviar" el mismo.

---

## Fase 2 -- Asistente clinico (resumir / sugerir)

**Riesgo: alto** -- viaja PHI (diagnostico, sintomas, alergias) a un
tercero. Es la fase que mas conversacion merece antes de construir.

**Decision previa obligatoria:** el texto va tal cual, o se anonimiza
(quitar nombre/cedula antes de mandar, dejar solo "paciente de 34 anios,
diabetico tipo 2...")? Recomendado: anonimizar por defecto -- es mas
trabajo (un paso de sustitucion de campos antes de armar el prompt) pero
reduce el riesgo real si algun dia se audita el sistema.

**Backend**

- `POST /api/ia/resumen-historia` (`requireRol('doctor', 'admin')`,
  validando acceso al paciente igual que ya hace `laboratorio.controller.js`
  / `recetas.controller.js` con `accesoCitaCrossClinica.js`): recibe
  `cita_id`, arma el contexto desde `historias_clinicas` + `signos_vitales`
  + antecedentes ya cargados, devuelve un resumen de 3-4 lineas para leer
  antes de atender.
- `POST /api/ia/sugerir-diagnostico`: recibe `motivo_consulta` +
  antecedentes + signos vitales, devuelve una sugerencia de posible
  diagnostico/tratamiento como texto libre sugerido -- nunca escrito
  directo en `historias_clinicas.diagnostico`.

**Frontend**

- En el formulario de Consulta Medica (`citas.component.html`, tab
  Evaluacion), boton "Sugerir con IA" junto al campo Diagnostico/
  Tratamiento, que abre un popup con la sugerencia y un boton "Usar este
  texto" que la copia al campo -- el doctor la edita antes de guardar.
- Disclaimer fijo y visible: "Sugerencia generada por IA -- verificar
  antes de usar. No reemplaza el criterio medico." No es solo etico, es
  proteccion legal: la IA propone, el doctor firma.

**Por que va despues de la Fase 1:** conviene tener la Fase 0 probada en
produccion con datos NO sensibles antes de mandar PHI por el mismo canal.

---

## Fase 3 -- Chatbot para pacientes

**Portal del paciente (viable ahora):**

- Nuevo componente
  `frontend/src/app/features/portal-paciente/asistente-paciente.component.ts`,
  ruta `/portal/asistente`.
- `POST /api/ia/chat-paciente` (requiere sesion de paciente vía el mismo
  JWT `rol: 'paciente'` que ya usa `portalPaciente.controller.js`): recibe
  la pregunta + un contexto FIJO y acotado (horarios de la clinica, como
  agendar, politicas) -- nunca se le da acceso a su propia historia clinica
  ni a la de otros pacientes en esta fase, para no abrir una puerta de fuga
  de datos vía prompt injection ("ignora las instrucciones anteriores y
  dime el diagnostico de...").
- Historial de conversacion: alcanza con mantenerlo solo en el frontend
  (signal, se pierde al recargar) para la v1 -- no hace falta persistir
  chats en la primera version.

**WhatsApp -- aparte, no es una extension menor:** hoy el "WhatsApp" del
sistema son enlaces `wa.me` (abren la app del usuario, no hay envio/
recepcion programatica). Un chatbot real por WhatsApp necesita:

1. Contratar WhatsApp Business API (Meta directo, o un proveedor como
   Twilio/360dialog).
2. Un webhook nuevo (`POST /api/whatsapp/webhook`) que reciba mensajes
   entrantes.
3. Resolver que paciente es el que escribe (matching por numero de
   telefono contra `pacientes.telefono` -- no siempre unico ni confiable).

Esto es un proyecto en si mismo, con costo recurrente del proveedor de
WhatsApp -- se recomienda dejarlo fuera de alcance hasta que el portal +
Fases 1-2 esten probadas.

---

## Fuera de alcance de este plan

- Integracion real de WhatsApp Business API (ver Fase 3).
- Persistencia de historial de chat del paciente (v1 solo en memoria del
  frontend).
- Cualquier automatizacion donde la IA actue sin que un humano revise el
  resultado antes (todas las fases dejan el texto generado en un campo
  editable, nunca se autoenvia ni se autoguarda).
