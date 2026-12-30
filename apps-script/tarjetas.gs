/**
 * Menú "Tarjetas" de la hoja (B39, 1 dic 2026):
 *   - Nuevo negocio (cliente) / Nueva prueba / Editar negocio: abre el formulario (archivo HTML "Formulario").
 *     Los clientes van en la pestaña Negocios; las muestras, en Negocios prueba (B45).
 *   - Publicar cambios ahora: le pide a GitHub que corra el robot ya.
 *
 * Este código NO está en el camino del cliente final: solo lo usas tú al editar.
 *
 * Instalación (ver GUIA_PASO_A_PASO.md, "Formulario de la hoja"):
 *  1. En tu hoja: Extensiones → Apps Script.
 *  2. En el archivo Código.gs, borra todo y pega este código.
 *  3. Botón "+" → HTML → nómbralo exactamente Formulario y pega apps-script/Formulario.html.
 *  4. Guarda y recarga la hoja.
 *
 * El token (propiedad GITHUB_TOKEN) solo necesita "Actions: Read and write" en este repositorio (S2).
 * El formulario escribe en la pestaña Negocios buscando cada columna por su encabezado, así que el orden
 * de las columnas no importa. Nunca toca las columnas con fórmula (enlace_panel, enlace_caja).
 */

const GITHUB_USUARIO = 'Eduardoksc';
const GITHUB_REPO = 'tarjetas-digitales';
const ROBOT = 'publicar.yml'; // archivo del robot en .github/workflows/
const RAMA = 'main';
const PESTANA = 'Negocios'; // clientes en producción
const PESTANA_PRUEBAS = 'Negocios prueba'; // muestras. En las dos, el id es un nombre y el número impreso va en la columna qr (B50)
const SITIO = 'https://t.fides-link.com';
const RESERVADOS = ['logos', 'fonts', 'ir', 'panel', 'caja', 'premios', 'cumple'];

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Tarjetas')
    .addItem('Nuevo negocio (cliente)', 'nuevoNegocio')
    .addItem('Nueva prueba (muestra)', 'nuevaPrueba')
    .addItem('Editar negocio', 'editarNegocio')
    .addSeparator()
    .addItem('Publicar cambios ahora', 'publicarAhora')
    .addToUi();
}

function nuevoNegocio() {
  abrirFormulario('', false);
}

function nuevaPrueba() {
  abrirFormulario('', true);
}

// Abre el negocio de la fila donde está el cursor; si no hay, el formulario deja elegirlo
// Edita según la pestaña abierta: en Negocios solo se ven clientes; en Negocios prueba, solo pruebas
function editarNegocio() {
  const hoja = SpreadsheetApp.getActive().getActiveSheet();
  const esSuya = [PESTANA, PESTANA_PRUEBAS].indexOf(hoja.getName()) >= 0;
  const fila = esSuya && hoja.getActiveRange() ? hoja.getActiveRange().getRow() : 0;
  let id = '';
  if (fila > 1) {
    const col = encabezados(hoja).indexOf('id');
    if (col >= 0) id = String(hoja.getRange(fila, col + 1).getDisplayValue()).trim().toLowerCase();
  }
  abrirFormulario(id || '?', hoja.getName() === PESTANA_PRUEBAS);
}

function abrirFormulario(id, prueba) {
  const plantilla = HtmlService.createTemplateFromFile('Formulario');
  plantilla.idInicial = id;
  plantilla.pruebaInicial = !!prueba;
  const html = plantilla.evaluate().setWidth(920).setHeight(700);
  SpreadsheetApp.getUi().showModalDialog(html, id !== '' ? (prueba ? 'Editar prueba' : 'Editar negocio') : prueba ? 'Nueva prueba' : 'Nuevo negocio');
}

// ---------- Lectura ----------

function hojaNegocios(prueba) {
  const nombre = prueba ? PESTANA_PRUEBAS : PESTANA;
  const hoja = SpreadsheetApp.getActive().getSheetByName(nombre);
  if (!hoja) throw new Error('No encuentro la pestaña "' + nombre + '".');
  return hoja;
}

// Ids de una pestaña, en orden de fila (la posición 0 es la fila 2)
function idsDe(hoja) {
  const j = encabezados(hoja).indexOf('id');
  const ultima = hoja.getLastRow();
  if (j < 0) throw new Error('Falta la columna id en la fila 1 de "' + hoja.getName() + '".');
  return ultima > 1 ? hoja.getRange(2, j + 1, ultima - 1, 1).getDisplayValues().map(function (f) { return String(f[0]).trim().toLowerCase(); }) : [];
}

// "15, 016" → ["015", "016"], igual que numerosQr() de generar.mjs
function numerosQr(texto) {
  const lista = [];
  String(texto || '').split(/[,;\s]+/).filter(Boolean).forEach(function (p) {
    if (!/^\d{1,6}$/.test(p)) throw new Error('El QR "' + p + '" no es un número. Escribe solo el número impreso, como 015.');
    const n = p.padStart(3, '0');
    if (lista.indexOf(n) < 0) lista.push(n);
  });
  return lista;
}

// Quién usa cada número impreso, en las dos pestañas: [{ qr, id, nombre, prueba, fila, propio }].
// propio: el número es el id o el alias del negocio (no se puede mover).
function usosQr() {
  const usos = [];
  [false, true].forEach(function (prueba) {
    const hoja = hojaNegocios(prueba);
    const cab = encabezados(hoja);
    const ultima = hoja.getLastRow();
    if (ultima < 2) return;
    hoja.getRange(2, 1, ultima - 1, cab.length).getDisplayValues().forEach(function (f, i) {
      const dato = function (c) { return cab.indexOf(c) < 0 ? '' : String(f[cab.indexOf(c)]).trim(); };
      const id = dato('id').toLowerCase();
      if (!id) return;
      const anotar = function (qr, propio) { usos.push({ qr: qr, id: id, nombre: dato('nombre'), prueba: prueba, fila: i + 2, propio: propio }); };
      [id, dato('alias').toLowerCase()].forEach(function (x) { if (/^\d+$/.test(x)) anotar(x, true); });
      let qrs = [];
      try { qrs = numerosQr(dato('qr')); } catch (e) { /* escrito a mano con un error: el robot lo avisa */ }
      qrs.forEach(function (q) { anotar(q, false); });
    });
  });
  return usos;
}

// Le quita un número al negocio que lo tenía, para dárselo a otro
function quitarQr(uso) {
  const hoja = hojaNegocios(uso.prueba);
  const celda = hoja.getRange(uso.fila, encabezados(hoja).indexOf('qr') + 1);
  const quedan = numerosQr(celda.getDisplayValue()).filter(function (q) { return q !== uso.qr; });
  celda.setNumberFormat('@').setValue(quedan.join(', '));
}

// Igual que normalizar() de generar.mjs: minúsculas, sin tildes, lo demás pasa a "_"
function normalizar(t) {
  return String(t || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function encabezados(hoja) {
  return hoja.getRange(1, 1, 1, hoja.getLastColumn()).getDisplayValues()[0].map(normalizar);
}

// Todo lo que necesita el formulario al abrirse
function cargarFormulario(id) {
  const negocios = [];
  let datos = null;
  let esPrueba = false;
  let columnas = [];
  [false, true].forEach(function (prueba) {
    const hoja = hojaNegocios(prueba);
    const cab = encabezados(hoja);
    const ultima = hoja.getLastRow();
    const filas = ultima > 1 ? hoja.getRange(2, 1, ultima - 1, cab.length).getDisplayValues() : [];
    const iId = cab.indexOf('id');
    const iNombre = cab.indexOf('nombre');
    const iEstado = cab.indexOf('estado');
    if (!prueba) columnas = cab.filter(Boolean);
    filas.forEach(function (f) {
      const fid = String(f[iId] || '').trim().toLowerCase();
      if (!fid) return;
      negocios.push({ id: fid, nombre: f[iNombre] || '', estado: f[iEstado] || '', prueba: prueba });
      if (fid === id && !datos) {
        esPrueba = prueba;
        datos = {};
        cab.forEach(function (c, j) {
          if (c) datos[c] = f[j];
        });
      }
    });
  });
  const usos = usosQr();
  const mayor = usos.reduce(function (m, u) { return Math.max(m, Number(u.qr)); }, 0);
  return {
    columnas: columnas,
    esPrueba: esPrueba,
    negocios: negocios,
    datos: datos,
    usosQr: usos,
    siguienteQr: String(mayor + 1).padStart(3, '0'),
    imagenes: listarImagenes(),
    sitio: SITIO,
  };
}

// Fotos de logos/ en el repositorio (público), con su carpeta: "012/logo.jpg". Si GitHub no responde, el formulario deja escribir el nombre.
function listarImagenes() {
  try {
    const cache = CacheService.getScriptCache();
    const guardado = cache.get('fotos');
    if (guardado) return JSON.parse(guardado);
    // El repositorio es público: primero sin token (el token solo tiene permiso de Actions) y, si GitHub limita, con él
    const url = 'https://api.github.com/repos/' + GITHUB_USUARIO + '/' + GITHUB_REPO + '/git/trees/' + RAMA + '?recursive=1';
    const cabeceras = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    let r = UrlFetchApp.fetch(url, { headers: cabeceras, muteHttpExceptions: true });
    const token = (PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN') || '').trim();
    if (r.getResponseCode() !== 200 && token) {
      cabeceras.Authorization = 'Bearer ' + token;
      r = UrlFetchApp.fetch(url, { headers: cabeceras, muteHttpExceptions: true });
    }
    if (r.getResponseCode() !== 200) return null;
    const lista = JSON.parse(r.getContentText())
      .tree.filter(function (a) {
        return a.type === 'blob' && /^logos\/.+\.(png|jpe?g|webp|svg)$/i.test(a.path);
      })
      .map(function (a) {
        return a.path.slice('logos/'.length);
      })
      .sort();
    cache.put('fotos', JSON.stringify(lista), 60);
    return lista;
  } catch (e) {
    return null;
  }
}

// ---------- Fotos ----------

const CARPETA_FOTOS = 'Tarjetas - fotos'; // carpeta de tu Google Drive; se crea sola la primera vez

/**
 * Guarda en Drive la foto que manda el formulario (ya reducida, en base64) y devuelve su enlace, que va en la columna
 * logo o portada. Solo esa foto queda visible para quien tenga el enlace; la carpeta sigue privada.
 * Cada subida crea un archivo nuevo: el robot guarda copia de las que ya bajó.
 */
function subirFoto(id, tipo, datos) {
  if (['logo', 'portada'].indexOf(tipo) < 0) throw new Error('Tipo de foto desconocido.');
  const m = String(datos || '').match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+\/=]+)$/);
  if (!m) throw new Error('La foto debe ser JPG, PNG o WEBP.');
  if (m[2].length > 11000000) throw new Error('La foto pesa demasiado. Usa una de menos de 8 MB.');
  const nombre = (String(id || '').toLowerCase().replace(/[^a-z0-9-]/g, '') || 'negocio') + '-' + tipo + '-' +
    Utilities.formatDate(new Date(), 'America/Bogota', 'yyyyMMdd-HHmmss') + (m[1] === 'png' ? '.png' : '.jpg');
  const archivo = carpetaFotos().createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), 'image/' + m[1], nombre));
  try {
    archivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    archivo.setTrashed(true);
    throw new Error('Tu cuenta de Google no deja compartir la foto por enlace, y sin eso el robot no puede leerla.');
  }
  return 'https://drive.google.com/file/d/' + archivo.getId() + '/view';
}

function carpetaFotos() {
  const props = PropertiesService.getScriptProperties();
  const guardada = props.getProperty('CARPETA_FOTOS');
  if (guardada) {
    try {
      const c = DriveApp.getFolderById(guardada);
      if (!c.isTrashed()) return c;
    } catch (e) {
      // se borró: se crea otra
    }
  }
  const nueva = DriveApp.createFolder(CARPETA_FOTOS);
  props.setProperty('CARPETA_FOTOS', nueva.getId());
  return nueva;
}

// ---------- Guardado ----------

/**
 * datos: { id, esNuevo, prueba, moverQr, valores: { columna: texto } }. Solo se escriben las columnas que manda el formulario;
 * las demás (y las fórmulas) quedan igual.
 */
function guardarNegocio(datos, publicar) {
  const bloqueo = LockService.getDocumentLock();
  bloqueo.waitLock(20000);
  try {
    const prueba = !!datos.prueba;
    const hoja = hojaNegocios(prueba);
    const cab = encabezados(hoja);
    const id = String(datos.id || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error('El id debe usar solo letras minúsculas, números o guiones (ej: 015).');
    if (RESERVADOS.indexOf(id) >= 0) throw new Error('"' + id + '" es un nombre reservado. Usa otro id.');
    const alias = String((datos.valores && datos.valores.alias) || '').trim().toLowerCase();
    if (alias && !/^[a-z0-9][a-z0-9-]*$/.test(alias)) throw new Error('El alias debe usar solo letras minúsculas, números o guiones.');
    if (alias && RESERVADOS.indexOf(alias) >= 0) throw new Error('"' + alias + '" es un nombre reservado. Usa otro alias.');

    const ultima = Math.max(hoja.getLastRow(), 1);
    const ids = idsDe(hoja);
    const otros = idsDe(hojaNegocios(!prueba));
    if (datos.esNuevo && /^\d+$/.test(id)) throw new Error('El id debe ser un nombre, como barberia-el-corte. El número impreso va en "QR asignado".');
    if (otros.indexOf(id) >= 0) throw new Error('El id ' + id + ' ya existe en la pestaña "' + (prueba ? PESTANA : PESTANA_PRUEBAS) + '". Usa otro.');
    let fila = ids.indexOf(id) >= 0 ? ids.indexOf(id) + 2 : 0;
    if (datos.esNuevo && fila) throw new Error('Ya existe un negocio con el id ' + id + '. Usa otro.');
    if (!datos.esNuevo && !fila) throw new Error('No encontré el negocio ' + id + '. Recarga el formulario.');
    // QR asignados (B50): un número abre un solo negocio. Si lo tiene otro, solo se mueve con permiso (moverQr).
    const qrs = numerosQr(datos.valores && datos.valores.qr);
    const mudanzas = [];
    if (qrs.length && cab.indexOf('qr') < 0) throw new Error('Falta la columna qr en la pestaña "' + hoja.getName() + '".');
    usosQr().forEach(function (u) {
      if (u.id === id) return;
      if (alias && alias === u.qr) throw new Error('El ' + alias + ' ya lo usa ' + (u.nombre || u.id) + '. Usa otro alias.');
      if (qrs.indexOf(u.qr) < 0) return;
      if (u.propio) throw new Error('El QR ' + u.qr + ' es la dirección propia de ' + (u.nombre || u.id) + ' y no se puede mover. Usa otro número.');
      if (!datos.moverQr) throw new Error('El QR ' + u.qr + ' ya lo tiene ' + (u.nombre || u.id) + '. Recarga el formulario para moverlo.');
      mudanzas.push(u);
    });
    if (datos.valores && datos.valores.qr != null) datos.valores.qr = qrs.join(', ');
    if (alias && (ids.indexOf(alias) >= 0 || otros.indexOf(alias) >= 0)) throw new Error('El alias "' + alias + '" es el id de otro negocio.');
    if (!fila) {
      // Primera fila sin id (las fórmulas de enlace_panel y enlace_caja ya están puestas en las filas vacías)
      const vacia = ids.indexOf('');
      fila = vacia >= 0 ? vacia + 2 : ultima + 1;
    }

    const rango = hoja.getRange(fila, 1, 1, cab.length);
    const formulas = rango.getFormulas()[0];
    const valores = rango.getValues()[0];
    const salida = valores.map(function (v, j) {
      return formulas[j] || v;
    });
    const todos = Object.assign({}, datos.valores, { id: id });
    const sinColumna = [];
    Object.keys(todos).forEach(function (col) {
      const j = cab.indexOf(col);
      if (j < 0) {
        if (String(todos[col]).trim()) sinColumna.push(col);
        return;
      }
      if (formulas[j]) return; // nunca se pisa una fórmula
      salida[j] = String(todos[col] == null ? '' : todos[col]).trim();
    });
    mudanzas.forEach(quitarQr);
    if (cab.indexOf('qr') >= 0) hoja.getRange(fila, cab.indexOf('qr') + 1).setNumberFormat('@'); // para que 015 no quede como 15
    rango.setValues([salida]);
    SpreadsheetApp.flush();

    const r = {
      fila: fila,
      id: id,
      tarjeta: SITIO + '/' + id + '/',
      panel: enlaceConClave(hoja, cab, fila, id, 'panel'),
      caja: enlaceConClave(hoja, cab, fila, id, 'caja'),
      sinColumna: sinColumna,
      usosQr: usosQr(),
      publicado: null,
    };
    if (publicar) {
      r.desde = new Date().toISOString(); // para saber cuándo termina (estadoPublicacion)
      r.publicado = pedirPublicacion();
    }
    return r;
  } finally {
    bloqueo.releaseLock();
  }
}

/**
 * Pasa una prueba a la pestaña Negocios y le asigna el QR vendido. Su id es un nombre fijo: el de la prueba sin "demo-"
 * (demo-malva → malva), así los sellos y cumpleaños de prueba no pasan al cliente. Copia los valores por encabezado, pone claves nuevas, borra la fila de la prueba y conserva sus fotos: las de su carpeta siguen sirviendo ("demo-malva/logo").
 */
function pasarAProduccion(idPrueba, qr) {
  const bloqueo = LockService.getDocumentLock();
  bloqueo.waitLock(20000);
  try {
    const qrs = numerosQr(qr);
    if (!qrs.length) throw new Error('Escribe el número del QR vendido, como 015.');
    let idNuevo = String(idPrueba).replace(/^demo-/, '');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(idNuevo) || /^\d+$/.test(idNuevo) || RESERVADOS.indexOf(idNuevo) >= 0) idNuevo = idPrueba;
    usosQr().forEach(function (u) {
      if (u.id !== idPrueba && qrs.indexOf(u.qr) >= 0) throw new Error('El QR ' + u.qr + ' ya lo tiene ' + (u.nombre || u.id) + '. Quítaselo primero o usa otro número.');
    });
    const origen = hojaNegocios(true);
    const destino = hojaNegocios(false);
    const pos = idsDe(origen).indexOf(idPrueba);
    if (pos < 0) throw new Error('No encontré la prueba ' + idPrueba + '. Recarga el formulario.');
    const ids = idsDe(destino);
    if (ids.indexOf(idNuevo) >= 0) throw new Error('Ya hay un cliente con el id ' + idNuevo + '. No se movió nada.');
    if (idNuevo !== idPrueba && idsDe(origen).indexOf(idNuevo) >= 0) throw new Error('El id ' + idNuevo + ' es de otra prueba. No se movió nada.');

    const cabO = encabezados(origen);
    const valores = origen.getRange(pos + 2, 1, 1, cabO.length).getDisplayValues()[0];
    const datos = {};
    cabO.forEach(function (c, j) { if (c && !/^enlace_/.test(c)) datos[c] = valores[j]; });
    datos.id = idNuevo;
    datos.qr = qrs.join(', ');
    if (String(datos.alias || '').trim().toLowerCase() === idNuevo) datos.alias = '';
    datos.contar_desde = Utilities.formatDate(new Date(), 'America/Bogota', 'yyyy-MM-dd'); // el panel ignora lo anterior
    // Claves nuevas: las de la prueba pudieron verse en demostraciones
    ['clave_panel', 'clave_caja'].forEach(function (c) {
      if (String(datos[c] || '').trim()) datos[c] = Utilities.getUuid().replace(/-/g, '').slice(0, 20);
    });
    const imagenes = listarImagenes() || [];
    ['logo', 'portada'].forEach(function (tipo) {
      if (/^https:\/\/drive\.google\.com\//.test(datos[tipo] || '')) return; // subida con el formulario: sirve igual
      if (imagenes.some(function (n) { return n.indexOf(idPrueba + '/' + tipo + '.') === 0; })) datos[tipo] = idPrueba + '/' + tipo;
    });

    const cab = encabezados(destino);
    const faltan = Object.keys(datos).filter(function (c) { return String(datos[c]).trim() && cab.indexOf(c) < 0; });
    if (faltan.length) throw new Error('En la pestaña "' + PESTANA + '" faltan estas columnas: ' + faltan.join(', ') + '. No se movió nada.');
    const vacia = ids.indexOf('');
    const fila = vacia >= 0 ? vacia + 2 : destino.getLastRow() + 1;
    const rango = destino.getRange(fila, 1, 1, cab.length);
    const formulas = rango.getFormulas()[0];
    ['id', 'qr'].forEach(function (c) { destino.getRange(fila, cab.indexOf(c) + 1).setNumberFormat('@'); }); // para que 015 no quede como 15
    rango.setValues([cab.map(function (c, j) { return formulas[j] || (datos[c] == null ? '' : datos[c]); })]);
    SpreadsheetApp.flush();
    if (idsDe(destino)[fila - 2] !== idNuevo) throw new Error('No se pudo escribir la fila en "' + PESTANA + '". La prueba sigue en su sitio.');
    origen.deleteRow(pos + 2);
    return idNuevo;
  } finally {
    bloqueo.releaseLock();
  }
}

function valorColumna(hoja, cab, fila, col) {
  const j = cab.indexOf(col);
  return j < 0 ? '' : hoja.getRange(fila, j + 1).getDisplayValue();
}

// Enlace del panel o de la caja, armado con la clave guardada: no depende de que la fila tenga la fórmula enlace_*
function enlaceConClave(hoja, cab, fila, id, cual) {
  const clave = valorColumna(hoja, cab, fila, 'clave_' + cual).trim();
  return clave ? SITIO + '/' + cual + '/' + id + '?k=' + encodeURIComponent(clave) : '';
}

// ---------- Publicar ----------

function publicarAhora() {
  const r = pedirPublicacion();
  SpreadsheetApp.getUi().alert(r.mensaje);
}

// ¿Ya terminó la publicación pedida en "desde" (fecha ISO)? El formulario lo pregunta cada 10 segundos.
// Devuelve 'listo', 'fallo', 'espera' o 'nose' (GitHub no respondió). Usa el mismo permiso de Actions del token.
function estadoPublicacion(desde) {
  try {
    const token = (PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN') || '').trim();
    const r = UrlFetchApp.fetch(
      'https://api.github.com/repos/' + GITHUB_USUARIO + '/' + GITHUB_REPO + '/actions/workflows/' + ROBOT + '/runs?per_page=10',
      { headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, muteHttpExceptions: true }
    );
    if (r.getResponseCode() !== 200) return 'nose';
    const limite = new Date(desde).getTime() - 5000; // margen por diferencia de relojes
    // Sirve cualquier corrida posterior al guardado: todas leen la hoja ya guardada
    const corridas = JSON.parse(r.getContentText()).workflow_runs.filter(function (c) {
      return new Date(c.created_at).getTime() >= limite;
    });
    if (corridas.some(function (c) { return c.conclusion === 'success'; })) return 'listo';
    if (corridas.some(function (c) { return c.status !== 'completed'; })) return 'espera';
    return corridas.some(function (c) { return c.conclusion !== 'cancelled'; }) ? 'fallo' : 'espera';
  } catch (e) {
    return 'nose';
  }
}

// Le pide a GitHub que corra el robot. Devuelve { ok, mensaje }.
function pedirPublicacion() {
  const token = (PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN') || '').trim();
  if (!token) return { ok: false, mensaje: 'Falta el token de GitHub (propiedad GITHUB_TOKEN). Revisa la guía. El robot publicará solo en unos 10 minutos.' };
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
  if (codigo === 204) return { ok: true, mensaje: 'Listo. Los cambios estarán publicados en unos 2 a 4 minutos.' };
  if (codigo === 401) return { ok: false, mensaje: 'GitHub no reconoce el token (código 401). Puede que haya vencido: crea uno nuevo con la guía.' };
  if (codigo === 403 || codigo === 404) return { ok: false, mensaje: 'El token no tiene permiso (código ' + codigo + '). Debe ser solo para el repositorio ' + GITHUB_REPO + ' con "Actions: Read and write".' };
  return { ok: false, mensaje: 'No se pudo avisar a GitHub (código ' + codigo + '). El robot publicará solo en unos 10 minutos.' };
}
