/**
 * OPCIONAL: agrega a tu hoja un menú "Tarjetas → Publicar cambios ahora".
 * Al presionarlo, le pide a GitHub que corra el robot "Publicar tarjetas" YA,
 * sin esperar la revisión de cada 10 minutos.
 *
 * Este código NO está en el camino del cliente final: solo lo usas tú al editar.
 *
 * El token solo necesita el permiso "Actions: Read and write" en este repositorio
 * (S2, 30 nov 2026). Con ese permiso puede pedir que el robot corra, pero NO puede
 * cambiar el código ni las tarjetas. No le des "Contents".
 *
 * Instalación:
 *  1. En tu hoja: Extensiones → Apps Script. Pega este código y guarda.
 *  2. Cambia GITHUB_USUARIO y GITHUB_REPO si es necesario.
 *  3. En Apps Script: ícono de engranaje (Configuración del proyecto) →
 *     "Propiedades de la secuencia de comandos" → Agregar propiedad:
 *       Nombre: GITHUB_TOKEN     Valor: (tu token de GitHub, ver la guía)
 *  4. Recarga la hoja. Aparecerá el menú "Tarjetas".
 */

const GITHUB_USUARIO = 'Eduardoksc';
const GITHUB_REPO = 'tarjetas-digitales';
const ROBOT = 'publicar.yml'; // archivo del robot en .github/workflows/
const RAMA = 'main';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Tarjetas')
    .addItem('Publicar cambios ahora', 'publicarAhora')
    .addToUi();
}

function publicarAhora() {
  const ui = SpreadsheetApp.getUi();
  const token = (PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN') || '').trim();
  if (!token) {
    ui.alert('Falta el token de GitHub. Revisa el paso de instalación en la guía.');
    return;
  }

  const respuesta = UrlFetchApp.fetch(
    'https://api.github.com/repos/' + GITHUB_USUARIO + '/' + GITHUB_REPO + '/actions/workflows/' + ROBOT + '/dispatches',
    {
      method: 'post',
      contentType: 'application/json',
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      payload: JSON.stringify({ ref: RAMA }),
      muteHttpExceptions: true,
    }
  );

  const codigo = respuesta.getResponseCode();
  if (codigo === 204) {
    ui.alert('Listo. Los cambios estarán publicados en unos 2 a 4 minutos.');
  } else if (codigo === 401) {
    ui.alert('GitHub no reconoce el token (código 401). Puede que haya vencido: crea uno nuevo con la guía.');
  } else if (codigo === 403 || codigo === 404) {
    ui.alert('El token no tiene permiso (código ' + codigo + '). Debe ser solo para el repositorio ' + GITHUB_REPO + ' con "Actions: Read and write".');
  } else {
    ui.alert('No se pudo avisar a GitHub (código ' + codigo + '). Intenta de nuevo en un momento.');
  }
}
