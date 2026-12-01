# Sprint actual

Un sprint es una vuelta corta (una semana) que termina con algo que ya se puede probar. Solo hay un sprint abierto a la vez.

## Sprint 3: listo para el primer cliente real

**Del 1 al 7 de diciembre de 2026.**

**Meta:** entregar la primera tarjeta a un negocio que paga, sin promesas falsas en la política de privacidad y sin claves a la vista en la hoja.

| # | Tarea | Quién | Estado |
|---|---|---|---|
| B06 | Quitar la etiqueta "Pronto" del panel en la landing (carpeta `sitio-web`) | Claude | Pendiente |
| S11 | Volver privada la hoja: el robot la lee con una cuenta de servicio de Google y la hoja deja de estar compartida por enlace y publicada en la web | Claude + Eduardo | Pendiente |
| B34 | Política de privacidad y términos al día con Mis premios, cumpleaños y el celular en caja (B36) | Claude + Eduardo | Borrador del 23 nov 2026; falta lo de B36, la revisión de un abogado y publicarla |
| B05 | Primera tarjeta de un cliente real, creada con el formulario, con su `clave_panel` | Eduardo | Pendiente |

**Orden sugerido:** B06 (rápida), S11 (antes de que la hoja tenga claves de un cliente real), B34 (necesita tiempo del abogado, así que empieza pronto) y B05 al final.

**Cómo se prueba al final:**
- La landing ya no dice "Pronto" en el panel.
- Abrir el enlace de la hoja en una ventana de incógnito pide iniciar sesión, y el robot igual publica (un cambio en la hoja aparece en la tarjeta).
- La política publicada en fides-link.com dice qué datos se guardan con Mis premios y Cumpleaños, y cómo pedir el borrado.
- Un negocio real tiene su tarjeta en `t.fides-link.com/<id>/` y su panel abre con su clave.

## Sprint 4 (después): diseño con Hallmark

Pospuesto el 30 nov 2026 para preparar el primer cliente. Tareas D0 a D4 del [BACKLOG](BACKLOG.md): auditoría y pulido de las tarjetas (con W1 y W2) y del sitio fides-link.com.

## Cómo trabajar un sprint con Claude

1. **Al empezar la sesión:** "Lee `plan/SPRINT.md` y sigamos con la siguiente tarea pendiente."
2. **Una tarea por sesión.** Si se te ocurre otra cosa, di "anótala en el backlog" y sigue con la del sprint.
3. **Al terminar una tarea:** Claude marca **Hecho** aquí y en el [BACKLOG](BACKLOG.md).
4. **Al cerrar el sprint:** se revisa la meta, lo que quedó pendiente vuelve al backlog y se arma el sprint siguiente con las primeras tareas de la lista.

## Sprints anteriores

### Sprint 2: formulario para ingresar negocios (cerrado el 30 nov 2026, antes de lo previsto)

**Meta:** dar de alta y editar un negocio desde un formulario dentro de la hoja y publicarlo con un botón. **Cumplida.**

| # | Tarea | Resultado |
|---|---|---|
| B42 | Página "no disponible" para los pausados | Hecho: 012 muestra "Página no disponible" |
| B39 | Formulario en la hoja (5 secciones) | Hecho: instalado y probado por Eduardo, con listas desplegables |
| B40 | Botón de pagos | Hecho: Bre-B, Nequi, Daviplata y banco, con Copiar |
| B41 | WhatsApp flotante | Hecho: fuera del mosaico, sigue contando toques |

### Sprint 1: cerrar el MVP (23 al 30 de noviembre de 2026)

**Meta:** que cualquier QR abra la tarjeta correcta, probado en un celular real, y cerrar los riesgos de la auditoría.

| # | Tarea | Resultado |
|---|---|---|
| B01 | Redirigir los QR viejos de `github.io` | Descartado: no había QR impresos con github.io |
| S1 | Sacar `panel.json` de GitHub Pages | Hecho: GitHub Pages apagado y despublicado |
| S2 | Token del botón de la hoja con permiso mínimo | Hecho y probado desde la hoja |
| S3 | Límite de pedidos y "fail open" en Cloudflare | Hecho y probado en las seis rutas |
| S4 | Editores de la hoja y fuerza de las claves | Cerrado a pedido de Eduardo. Solo él edita; la hoja sigue compartida por enlace (S11) |
| B02, B03, B04 | Pruebas en celular real (formulario, vista previa, QR y NFC) | Cerradas a pedido de Eduardo |
