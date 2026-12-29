// Lee panel.json o caja.json (escritos por el robot) solo si el negocio figura en /accesos.json, la lista de los
// accesos vigentes, que va en cada publicación. Sin esa lista, Cloudflare seguiría sirviendo unos días la copia vieja del
// archivo de un negocio pausado, borrado o con otro id, y su clave anterior abriría. Si la lista falta, no se abre nada.
// tipo: 'panel' o 'caja'. Devuelve los datos o null.
export async function archivoPrivado(env, request, id, tipo) {
  const leer = async (ruta) => {
    const r = await env.ASSETS.fetch(new URL(ruta, request.url));
    return r.ok ? r.json() : null;
  };
  try {
    const [vigentes, datos] = await Promise.all([leer('/accesos.json'), leer(`/${id}/${tipo}.json`)]);
    return Array.isArray(vigentes?.[tipo]) && vigentes[tipo].includes(id) ? datos : null;
  } catch {
    return null;
  }
}
