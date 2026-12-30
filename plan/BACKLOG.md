# Backlog: todo lo que falta, ordenado por importancia

Cada tarea es chica (una sesión de Claude o una tarde tuya). Las de arriba van primero. Una idea nueva entra aquí con su número; no se trabaja hasta que llegue su turno en un [sprint](SPRINT.md).

Estados: **Pendiente**, **En sprint**, **Hecho**. Quién: **Claude** (código) o **Eduardo** (algo que solo tú puedes hacer).

Las tareas **S** salen de la auditoría de seguridad de Cloudflare y las **W**, de la guía Modern Web Guidance de Google, ambas del 22 nov 2026 (ver PRD, sección 7). Las **D** son de diseño con Hallmark (PRD, sección 8). Los detalles técnicos no están aquí, porque el repositorio es público.

## Prioridad 1: cerrar el MVP

| # | Tarea | Quién | Estado |
|---|---|---|---|
| B05 | Primera tarjeta de un cliente real de un nicho elegido, con su `clave_panel`. | Eduardo | En sprint 3 |
| B06 | Quitar la etiqueta "Pronto" del panel en la landing, porque ya está en línea. Se hace en la carpeta `sitio-web`. | Claude | En sprint 3 |
| B26 | En las visitas de venta, preguntar si pagarían por un programa de premios por visita o por compra en el celular, y anotar las respuestas en `marketing/prospectos/`. Decide si B25 sube de prioridad. | Eduardo | Pendiente |

## Fidelización (plan Cosecha): decidido el 22 nov 2026

Solo se venden **dos programas**: premios por visitas o compras, y descuento en el mes de cumpleaños. Pueden usar JavaScript (PRD, regla 2), pero la tarjeta debe seguir abriendo y funcionando aunque ese código falle.

| # | Tarea | Quién | Estado |
|---|---|---|---|
| B25 | **Premios por visitas o compras.** Diseño elegido el 23 nov 2026: **opción 1, tarjeta de sellos** (`plan/muestras/premios.html`). Cada visita es un sello con el ícono del negocio y la última casilla es el regalo. La tarjeta no dice cuál es el premio: dice "reclama tu obsequio" y cada negocio decide qué entrega (decidido el 23 nov 2026); en compras, cada sello vale un monto fijo. El cliente toca "Mis premios" (debajo de la reseña) y ve sus sellos y un código corto; el celular guarda solo un identificador al azar, sin datos personales. El empleado suma el sello en la página de caja (con su clave) y, al completar, marca el premio como entregado. El premio nunca depende de calificar. Se hace en cuatro partes. Antes de activarlo en un cliente real: S3, B34 y B36. | Claude | Hecho en código (23 nov 2026) |
| B25a | Hoja y generador: columnas `premio`, `premio_tipo` (visitas o compras), `premio_meta` (número de sellos, máximo 12), `premio_valor_sello` (solo compras), `premio_vigencia` y `clave_caja` (12 caracteres o más, se guarda solo su huella, como `clave_panel`). Botón "Mis premios" y la hoja de sellos en Mostrador y Premium, con avisos si falta algo. | Claude | Hecho (23 nov 2026) |
| B25b | Servidor y tarjeta: tabla de premios en D1, consulta del avance por código y el JavaScript mínimo que crea el código al azar y pinta los sellos. Si falla, la tarjeta sigue igual. | Claude | Hecho (23 nov 2026) |
| B25c | Página de caja `/caja/<id>?k=`: escribir el código, sumar un sello (o el valor de la compra), entregar el premio y empezar otra tarjeta. Un sello por código al día y límite de intentos de clave. | Claude | Hecho (23 nov 2026) |
| B25d | Panel: tarjetas activas, sellos del mes, premios completados y entregados. | Claude | Hecho (23 nov 2026) |
| B36 | **Que el cliente nunca pierda su avance de premios.** Hoy el código vive solo en el navegador y se pierde si la persona borra los datos, cambia de celular, abre la tarjeta en otro navegador (como el de Instagram) o, en iPhone, pasa 7 días sin entrar (Safari lo borra). Decidido el 27 nov 2026, con dos caminos: **1) Código guardado en WhatsApp:** botón "Guardar mi código en WhatsApp" en "Mis premios", que el cliente se manda a su propio chat de WhatsApp («Tú»; cambiado el 27 nov 2026 para no saturar el WhatsApp del negocio) con un enlace (`/<id>/#premios-<código>`); al abrirlo, el celular recupera la tarjeta. Sin columna nueva, más o menos 1 KB de JavaScript. **2) Número de celular en caja:** en el primer sello, el empleado escribe el número completo del cliente y marca "El cliente autorizó guardar su número" (se guarda la fecha y la hora de la autorización; sin la casilla no se guarda). Si el cliente lo perdió todo, la caja busca por número y le muestra un QR o un enlace para recuperar su tarjeta. La búsqueda por número existe solo en la caja (con clave y límite de intentos), nunca en la tarjeta. El número es solo para recuperar la tarjeta: usarlo para promociones necesita otra autorización y otra tarea. Los teléfonos quedan solo en la base de Cloudflare, nunca en `dist/`, `caja.json` ni la copia de GitHub Pages. Incluye ponerle límite de intentos a la consulta `/premios/<id>/<código>`. No hay sellos reales que migrar (todo está en prueba). Antes de activarlo en un cliente real: B34 actualizado. | Claude | Hecho en código (27 nov 2026, fuera del sprint, a pedido de Eduardo) |
| B31 | **Descuento en el mes de cumpleaños.** El botón abre una ventana con el premio en grande ("50% en el mes de tu cumpleaños") y sus condiciones, y pide nombre, celular y **mes** (nunca la fecha completa), con una casilla obligatoria y sin marcar de autorización de datos que enlaza a la política. Se guarda en D1 con la fecha y el texto de la autorización aceptada. Al terminar, el cliente ve "Listo: muestra esto en caja en tu mes". En el panel, pestaña "Cumpleaños": lista por mes, botón de WhatsApp con el saludo ya escrito, marcar canjeado y borrar a pedido. Columnas `cumple`, `cumple_condiciones` y `cumple_texto`; necesita `clave_panel`. Antes de activarlo en un cliente real: S3 (con `/cumple/*`) y B34. | Claude | Hecho en código (27 nov 2026, fuera del sprint, a pedido de Eduardo) |
| B32 | **Correo mensual de cumpleañeros.** El día 1 de cada mes, un robot de Cloudflare (Cron) envía al dueño un correo con un enlace protegido por su clave a la lista del mes, descargable en PDF. Los nombres no van adjuntos al correo. Columna `correo_panel` en la hoja. Servicio de correo con plan gratuito (por ejemplo Resend). | Claude | Pendiente |
| B33 | **Pie de las tarjetas** con enlaces a "Privacidad" y "Términos" de fides-link.com, en letra pequeña para que no compita con la reseña. | Claude | Hecho (27 nov 2026, fuera del sprint, a pedido de Eduardo) |
| B34 | **Actualizar la política de privacidad y los términos** en `sitio-web`: hoy dicen que de los clientes de un negocio no se guarda ningún dato, y con B25 y B31 deja de ser cierto. Explicar qué se guarda, quién es el responsable (el negocio), FidesLink como encargado, el identificador en el celular y cómo pedir el borrado. Antes de lanzar B25 o B31. **Con B36 (27 nov 2026) hay que agregar:** el celular del cliente de premios, guardado con autorización dada en caja, solo para recuperar su tarjeta. **Con B31:** nombre, celular y mes de cumpleaños, con el texto de la autorización y su fecha; solo para saludar y dar el regalo. | Claude + Eduardo | En sprint 3. Borrador del 23 nov 2026: falta agregar lo de B36, que lo revise un abogado y publicarlo |
| B29 | **Panel con análisis:** consejos automáticos por reglas, sin IA (bajadas y subidas de visitas, botón que nadie toca, mejor día y hora, premios ganados y cobrados, cumpleaños del mes), con una recomendación concreta por mes. La IA se evalúa después. | Claude | Pendiente |
| B30 | **Panel para PC y tablet:** hoy tiene 440 px de ancho fijo; de 768 px en adelante, las tarjetas en dos o tres columnas. Sigue pensado primero para el celular. Va con B29. | Claude | Pendiente |
| B37 | **Reiniciar los resultados del panel sin tocar la base.** Columna `contar_desde` (fecha) en la hoja: el panel solo muestra visitas, toques y premios desde ese día, para que las pruebas que se hacen antes de entregar una tarjeta no salgan en sus resultados. No borra nada y se deshace vaciando la celda. Los cumpleaños no se ocultan (para no esconder a una persona real si la fecha se pone mal): los de prueba se borran en la lista con "Borrar sus datos". Los sellos de prueba siguen en el celular donde se hicieron. | Claude | Hecho en código (30 nov 2026, fuera del sprint, a pedido de Eduardo) |
| B38 | **La caja maneja la fidelización; el panel, los resultados.** Decidido el 30 nov 2026: la lista de cumpleaños del mes también va en la caja (`/caja/<id>`), donde el empleado busca por celular y marca el regalo entregado. En la caja el celular sale oculto, también en el código de la página (las acciones usan el número de fila), y no hay botón de saludo ni de borrado: esos quedan para el dueño en el panel, que conserva la lista completa. El cumpleaños necesita `clave_caja` (ya no `clave_panel`) y la caja se abre aunque el negocio no tenga Mis premios. | Claude | Hecho en código (30 nov 2026, fuera del sprint, a pedido de Eduardo) |

## Prioridad 2: seguridad y calidad web (después del MVP)

| # | Tarea | Quién | Estado |
|---|---|---|---|
| S5 | Cabeceras de seguridad en las tarjetas y el panel: CSP con la huella del script del formulario, sin encuadre en otros sitios, `nosniff`, HSTS gradual, y `script-src 'none'` para los SVG de `/logos/`. | Claude | Pendiente |
| S6 | Robot de publicación: permisos por job, `persist-credentials: false`, acciones fijadas por SHA y wrangler instalado con lockfile en lugar de `npx --yes`. | Claude | Pendiente |
| S7 | El generador también aplica a `alias` los nombres reservados (`logos`, `fonts`, `ir`, `panel`) y reserva el id de una fila inválida. | Claude | Pendiente |
| S8 | Límites en la lectura del `.xlsx` (tamaño descomprimido y rango de celdas) y aviso cuando un vínculo con nombre reemplaza otra URL visible. | Claude | Pendiente |
| S9 | Siguiente auditoría (perfil `standard`) con lo que quedó sin revisar: URLs viejas de cada despliegue de Cloudflare con claves revocadas, claves en texto plano en la hoja compartida, `_routes.json` y cabeceras. | Claude | Pendiente |
| S10 | Que las huellas de las claves (`panel.json`, `caja.json`) no sean archivos públicos: guardarlas en una variable o en la base de Cloudflare, para que no queden a la vista si se acaba el cupo diario ("fail open") ni en la copia de GitHub Pages. | Claude | Pendiente |
| S11 | **Volver privada la hoja:** el robot la lee con una cuenta de servicio de Google (llave en los secretos de GitHub) y la hoja deja de estar compartida por enlace y publicada en la web, donde cualquiera con el enlace ve las claves. Pospuesto por Eduardo el 30 nov 2026. | Claude + Eduardo | En sprint 3 |
| W1 | Con portada, la foto lleva `fetchpriority="high"` (es lo más grande de la página); sin portada, el logo. | Claude | Pendiente |
| W2 | La hoja del formulario no arrastra la página de atrás al desplazarse (`overscroll-behavior: contain`). | Claude | Pendiente |
| D0 | Preparar Hallmark: ~~copiarla a `.claude\skills`~~ (hecho el 22 nov 2026), instalar `puppeteer-core` solo para las capturas y agregar `.hallmark/` a `.gitignore`. | Claude | En parte |
| D1 | `/hallmark audit` de las tarjetas Mostrador (`dist/001/`) y Premium (`dist/002/`) a 360 y 390 px, con el informe comparado contra `ux-tarjetas` y `taste`. | Claude | Pendiente |
| D2 | Aplicar con profundidad **polish** los hallazgos de D1 que apruebes, sin romper las reglas de las tarjetas (PRD, sección 8). Junto con W1 y W2. | Claude | Pendiente |
| D3 | `/hallmark audit` del sitio fides-link.com con el servidor de Astro. Se hace en una sesión abierta en `sitio-web`. | Claude | Pendiente |
| D4 | `/hallmark redesign` del sitio (**restyle** con la marca fija, o **full** si D3 lo justifica) y `design.md` del sistema. En `sitio-web`. | Claude | Pendiente |
| D5 | `/hallmark audit --scope app` del panel de resultados. | Claude | Pendiente |
| B07 | Prueba automática mínima: construir con `ejemplo-negocios.csv` y fallar si cambia la cantidad de páginas o aparecen avisos nuevos. | Claude | Pendiente |
| B08 | Que un texto de la hoja con `{{ALGO}}` no se reemplace por otro token (reemplazo en una sola pasada). | Claude | Pendiente |
| B09 | Limpiar los logos SVG antes de publicarlos (complementa S5). | Claude | Pendiente |
| B10 | Que el robot solo publique si la hoja cambió, no cada 10 minutos. | Claude | Pendiente |
| B12 | Probar los vínculos con nombre con una exportación real de Google Sheets. | Claude | Pendiente |
| B13 | Dividir `generar.mjs` (1.658 líneas) en archivos por tema: colores, íconos, logos, hoja y formulario. | Claude | Pendiente |

B11 (permisos del token de Apps Script) quedó dentro de S2.

## Prioridad 3: después del MVP, si un cliente lo pide

Están fuera del alcance en el [PRD](PRD.md). Se mueven arriba solo con una razón de un cliente real.

| # | Tarea | Condición para empezarla |
|---|---|---|
| B20 | Resumen mensual por WhatsApp | Que haya clientes con panel. Mientras tanto, a mano. |
| B21 | Bandeja de solicitudes (ver y gestionar citas) | 5 de 20 negocios dicen que pagarían por ella. |
| B22 | Promociones con fecha de vencimiento | Que un cliente la pida. |
| B23 | Botón "guardar contacto" | Que un cliente la pida. |
| B24 | Wi-Fi directo, factura electrónica, cuenta de mesa | Que un cliente la pida. |
| B27 | **(No se vende por ahora.)** **Referidos con descuento:** botón "Recomiéndanos" que comparte la tarjeta por WhatsApp con un enlace propio de cada cliente (código al azar, sin datos personales). Cuando un amigo abre la tarjeta con ese enlace, el contador lo registra; cada amigo que llega suma 5% de descuento para quien recomendó, hasta 20%. El cliente ve su porcentaje en "Mis beneficios" y el negocio lo comprueba con su clave en el mostrador. | Plan Cosecha (mensual). Decidido el 22 nov 2026. |
| B28 | **(No se vende por ahora.)** **Recordatorio de próxima cita:** botón que agrega al calendario del celular un aviso a los N días ("Hora de tu corte en …"), con un archivo de calendario estático por negocio. Sin JavaScript. Columna nueva `recordatorio_dias`. | Plan Cosecha. |

## Descartado

| Idea | Por qué |
|---|---|
| B01: redirigir los QR viejos de `github.io` | No había QR ni NFC impresos con esa dirección (30 nov 2026). Se apagó GitHub Pages en su lugar (S1). |
| Animaciones escalonadas con `sibling-index()` (sugerencia de Google) | No es "Widely available"; rompería la regla de celulares viejos. |
| Cambiar la hoja del formulario a `<dialog>` nativo | Necesita JavaScript para abrir y la tarjeta debe funcionar sin él. La hoja actual ya cumple foco, Escape y `aria-modal`. |

## Hecho

Lo que se termine en cada sprint baja aquí, con la fecha.

| # | Tarea | Fecha |
|---|---|---|
| B50 | QR asignado: el número impreso apunta a un negocio y se puede pasar a otro sin mezclar visitas, sellos ni cumpleaños; un número sin asignar no abre ninguna tarjeta (fuera del sprint, a pedido de Eduardo) | 30 dic 2026 |
| B49 | Formulario a WhatsApp: comentario junto a la opción elegida ("Cuéntanos más") y aviso de que la fecha y la hora son una sugerencia que el negocio confirma (fuera del sprint, a pedido de Eduardo) | 29 dic 2026 |
| B48 | Formulario a WhatsApp: las opciones ya no se pierden cuando también hay preguntas propias, y las preguntas y opciones se crean con botones, sin escribir rayas (fuera del sprint, a pedido de Eduardo) | 29 dic 2026 |
| B44 | Botones **Subir logo** y **Subir portada** en el formulario: la foto va a Google Drive y el robot la descarga, con copia de respaldo. Ya no hay que crear carpetas (fuera del sprint, a pedido de Eduardo). Falta probarlo en la hoja real | 29 dic 2026 |
| B47 | Formulario: sin lista de fotos (muestra si la carpeta del negocio ya las tiene) y botones Copiar en los enlaces de tarjeta, panel y caja (fuera del sprint, a pedido de Eduardo) | 29 dic 2026 |
| B45 | Pestaña "Negocios prueba" para las muestras, con ids de nombre; los números quedan solo para QR vendidos. Menú "Nueva prueba" y botón "Pasar a producción" (fuera del sprint, a pedido de Eduardo) | 29 dic 2026 |
| B46 | Fotos en una carpeta por negocio, `logos/<id>/logo` y `portada`, sin escribir el nombre en la hoja (fuera del sprint, a pedido de Eduardo) | 29 dic 2026 |
| B43 | Enlaces del panel y la caja: el formulario los deja en gris hasta que termina la publicación (antes se abrían y salía "Enlace no válido"), y una clave borrada, o un negocio pausado, borrado o con otro id, dejan de abrir con la copia vieja de Cloudflare (pasó con la caja de 012) | 29 dic 2026 |
| B39 | Formulario en la hoja: menú **Tarjetas → Nuevo negocio / Editar negocio / Publicar cambios ahora**, ventana de 5 secciones con listas desplegables, escribe por encabezado sin pisar fórmulas y publica con el token de S2 | 30 nov 2026 |
| B41 | WhatsApp flotante: círculo fijo abajo a la derecha, fuera del mosaico, en Mostrador (verde) y Premium (dorado); sigue contando toques por `/ir/` | 1 dic 2026 |
| B40 | Botón de pagos: columnas `pago_*` en la hoja (con listas en las opcionales), acción principal "Pagar aquí" y hoja `#pagos` con Bre-B, Nequi, Daviplata y banco, botón Copiar, titular y "Enviar comprobante"; en Mostrador y Premium | 1 dic 2026 |
| B42 | Negocio pausado: el robot publica "Página no disponible" con su nombre en `/<id>/` y en su alias, que reemplaza la copia vieja que Cloudflare seguía mostrando (pasó con 012) | 1 dic 2026 |
| S4 | Revisión de la hoja: solo Eduardo la edita; sigue compartida por enlace (eso queda en S11). Cerrada a pedido de Eduardo | 30 nov 2026 |
| B02–B04 | Pruebas en celular real del formulario, la vista previa al compartir y el hablador con QR y NFC. Cerradas a pedido de Eduardo | 30 nov 2026 |
| S3 | Cloudflare: *Fail open* en las Functions y regla "Tarjetas: frenar abusos" (30 pedidos cada 10 s por IP en tarjetas, `/ir/`, `/premios/`, `/caja/`, `/panel/` y `/cumple/`); probada con ráfagas: responde 429 en las seis rutas | 30 nov 2026 |
| S2 | El botón "Publicar cambios ahora" usa `workflow_dispatch` con un token de solo **Actions: Read and write**; probado desde la hoja. El robot ya no acepta `repository_dispatch` | 30 nov 2026 |
| S1 | GitHub Pages apagado: el robot publica solo en Cloudflare, el cumpleaños ya no acepta envíos desde `github.io` y el sitio de github.io está despublicado (`panel.json` responde 404) | 30 nov 2026 |
| — | MVP de la tarjeta, contador y panel (ver el PRD, sección 4) | 11 nov 2026 |
| — | Auditoría de seguridad (Cloudflare) y revisión web (Google) | 22 nov 2026 |
| B25a | Mis premios: columnas, pieza y hoja de sellos en los dos temas, `caja.json` protegido (fuera del sprint 1, a pedido de Eduardo) | 23 nov 2026 |
| B25b | Mis premios: código al azar en el celular, consulta de sellos `/premios/<id>/<código>` y sellos pintados en la tarjeta | 23 nov 2026 |
| B25c | Mis premios: página de caja `/caja/<id>?k=` (sumar, consultar, entregar y deshacer), límite de intentos y resumen diario para el panel | 23 nov 2026 |
| B25d | Mis premios en el panel: sellos, clientes nuevos, tarjetas llenas, obsequios entregados y el estado de hoy | 23 nov 2026 |
| B33 | Pie con "Privacidad · Términos" en todas las tarjetas, Mostrador y Premium (fuera del sprint, a pedido de Eduardo) | 27 nov 2026 |
| B31 | Cumpleaños: botón "Tu cumpleaños" con inscripción (nombre, celular, mes y autorización) que se envía sin JavaScript a `/cumple/<id>`; en el panel, bloque Cumpleaños y lista por mes con saludo por WhatsApp, regalo entregado y borrado; límite de 10 inscripciones por hora por conexión y de 10 claves equivocadas por hora en el panel (fuera del sprint, a pedido de Eduardo) | 27 nov 2026 |
| B36 | Mis premios no se pierde: botón "Guardar mi código en WhatsApp" con enlace que recupera la tarjeta, celular del cliente en caja con autorización (buscar, enviar la tarjeta por WhatsApp y borrar) y límite de 30 consultas fallidas por hora (fuera del sprint, a pedido de Eduardo) | 27 nov 2026 |
| B35 | Íconos nuevos para los botones: regalo, cumpleaños, premio, VIP, sellos, descuento, café, corazón, compartir y mascotas, con sus palabras en español | 23 nov 2026 |
