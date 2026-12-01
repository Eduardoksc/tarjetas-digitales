# Sprint actual

Un sprint es una vuelta corta (una semana) que termina con algo que ya se puede probar. Solo hay un sprint abierto a la vez.

## Sprint 2: formulario para ingresar negocios

**Del 1 al 7 de diciembre de 2026.**

**Meta:** dar de alta y editar un negocio desde un formulario dentro de la hoja, sin tocar las columnas a mano, y publicarlo con un botón.

| # | Tarea | Quién | Estado |
|---|---|---|---|
| B42 | Página "no disponible" para los negocios pausados (hoy Cloudflare sigue mostrando la copia vieja) | Claude | **Hecho** (1 dic 2026) |
| B39 | Formulario en la hoja (5 secciones) con "Guardar" y "Guardar y publicar ahora" | Claude + Eduardo | Hecho en código (1 dic 2026); falta instalarlo en la hoja y probarlo con un negocio |
| B40 | Botón de pagos (muestra A: acción principal del mosaico) | Claude | **Hecho** (1 dic 2026) |
| B41 | WhatsApp flotante, fuera del mosaico | Claude | **Hecho** (1 dic 2026) |

**Cómo se prueba al final:**
- Crear un negocio de prueba desde **Tarjetas → Nuevo negocio**, con botones, pagos y premios, y publicarlo con "Guardar y generar página".
- Editarlo desde **Tarjetas → Editar negocio** y ver el cambio en `t.fides-link.com/<id>/`.
- Pausarlo y comprobar que su dirección muestra "no disponible".

## Sprint 3 (después): diseño con Hallmark

Pospuesto el 30 nov 2026 porque el formulario es prioritario. Tareas D0 a D4 del [BACKLOG](BACKLOG.md): auditoría y pulido de las tarjetas (con W1 y W2) y del sitio fides-link.com.

## Cómo trabajar un sprint con Claude

1. **Al empezar la sesión:** "Lee `plan/SPRINT.md` y sigamos con la siguiente tarea pendiente."
2. **Una tarea por sesión.** Si se te ocurre otra cosa, di "anótala en el backlog" y sigue con la del sprint.
3. **Al terminar una tarea:** Claude marca **Hecho** aquí y en el [BACKLOG](BACKLOG.md).
4. **Al cerrar el sprint:** se revisa la meta, lo que quedó pendiente vuelve al backlog y se arma el sprint siguiente con las primeras tareas de la lista.

## Sprints anteriores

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
