'use strict';
/* TICAVI · Almuerzos UA — panel del CAFETÍN */
const app = $('#app');
let token = sessionStorage.getItem('ticavi_token') || '';
let panel = null, tab = 'reservas', firma = '', idsVistos = null, temporizador = null;
const METODO = { YAPE: 'Yape', PLIN: 'Plin' };

function salir() {
  token = ''; panel = null; idsVistos = null; firma = '';
  sessionStorage.removeItem('ticavi_token');
  clearInterval(temporizador);
  vistaLogin();
}

/* ---------- ingreso ---------- */
async function vistaLogin() {
  app.replaceChildren(el('p', { class: 'vacio' }, 'Cargando…'));
  let cafes;
  try { cafes = await api('/api/cafetines'); } catch (e) { app.replaceChildren(errorBox(e)); return; }
  const sel = el('select', { class: 'entrada' }, cafes.map(c => el('option', { value: c.id }, c.nombre)));
  const pin = el('input', { class: 'entrada', type: 'password', placeholder: 'PIN', autocomplete: 'current-password' });
  const entrar = async () => {
    try {
      const r = await api('/api/cafetin/login', { cafetin: sel.value, pin: pin.value });
      token = r.token; sessionStorage.setItem('ticavi_token', token);
      tab = 'reservas'; await iniciar();
    } catch (e) { toast(e.message, 'mal'); }
  };
  pin.addEventListener('keydown', e => { if (e.key === 'Enter') entrar(); });
  app.replaceChildren(el('div', { class: 'login' }, el('img', { src: '/logo.png', alt: 'TICAVI' }),
    el('h2', { class: 'centrado', style: 'color:var(--a)' }, 'Panel del cafetín'),
    el('label', { class: 'campo' }, 'Tu cafetín'), sel, el('label', { class: 'campo' }, 'PIN'), pin,
    el('button', { class: 'btn block', style: 'margin-top:16px', onclick: entrar }, 'Entrar'),
    el('button', { class: 'btn verde block', style: 'margin-top:10px;font-size:14px;padding:10px', onclick: vistaRegistro }, '＋ Registrar nuevo cafetín'),
    el('p', { class: 'centrado ayuda', style: 'margin-top:16px' }, el('a', { href: '/alumno' }, 'Soy alumno →'))));
}

async function iniciar() {
  await refrescar(true);
  clearInterval(temporizador);
  temporizador = setInterval(() => refrescar(false), 4000);
}

/* ---------- datos ---------- */
async function refrescar(forzar) {
  if (!token) return;
  let nuevo;
  try { nuevo = await api('/api/cafetin/panel', undefined, token); }
  catch (e) { if (e.status === 401) { toast('Tu sesión venció. Ingresa de nuevo.', 'mal'); salir(); } return; }
  const ids = new Set(nuevo.reservas.map(r => r.id));
  if (idsVistos && [...ids].some(i => !idsVistos.has(i))) { pitido(); toast('🔔 Nueva reserva', 'bien'); }
  idsVistos = ids;
  const f = JSON.stringify(nuevo);
  const cambio = f !== firma;
  firma = f; panel = nuevo;
  if (forzar || (cambio && tab !== 'qr' && tab !== 'ajustes')) {
    const y = window.scrollY; pintar(); window.scrollTo(0, y);
  }
}

async function accion(ruta, cuerpo, mensaje) {
  try { await api(ruta, cuerpo, token); await refrescar(true); if (mensaje) toast(mensaje, 'bien'); }
  catch (e) { if (e.status === 401) return salir(); toast(e.message, 'mal'); }
}

/* ---------- estructura ---------- */
function pintar() {
  const c = panel.cafetin;
  const pend = panel.pagos.filter(p => p.estado === 'Pendiente').length;
  const tabs = [['reservas', 'Reservas'], ['pagos', 'Pagos' + (pend ? ` (${pend})` : '')], ['menu', 'Menú'], ['qr', 'Mis QR'], ['resumen', 'Resumen'], ['opiniones', 'Opiniones'], ['ajustes', 'Ajustes']];
  app.replaceChildren(
    el('div', { class: 'hero' }, el('div', { class: 'fila' }, el('img', { class: 'logo', src: '/logo.png', alt: 'TICAVI', style: 'height:50px' }),
      el('div', { class: 'grow' }, el('h1', {}, `${c.emoji} ${c.nombre}`), el('p', {}, `Panel del cafetín · hoy ${panel.hoy}`)),
      el('button', { class: 'btn pq', style: 'background:var(--po);margin-right:6px', onclick: instalarApp }, '📲 Instalar'),
      el('button', { class: 'btn pq', style: 'background:var(--po)', onclick: salir }, 'Salir'))),
    el('div', { class: 'tabs' }, tabs.map(([k, t]) => el('button', { class: 'tab' + (k === tab ? ' on' : ''),
      onclick: () => { tab = k; pintar(); window.scrollTo(0, 0); } }, t))),
    { reservas: tabReservas, pagos: tabPagos, menu: tabMenu, qr: tabQR, resumen: tabResumen, opiniones: tabOpiniones, ajustes: tabAjustes }[tab]());
}

/* ---------- RESERVAS ---------- */
function tabReservas() {
  const rs = panel.reservas, cont = el('div');
  const n = e => rs.filter(r => r.estado === e).length;
  cont.append(el('div', { class: 'stats' }, [['Pendiente', 'Pendientes', 'var(--amber)'], ['Listo', 'Listos', 'var(--azul)'],
    ['Entregado', 'Entregados', 'var(--verde)'], ['Cancelado', 'Cancelados', '#9E9E9E']].map(([k, t, col]) =>
    el('div', { class: 'stat' }, el('b', { style: 'color:' + col }, n(k)), el('span', {}, t)))));
  if (!rs.length) cont.append(el('p', { class: 'vacio' }, 'Aún no hay reservas para hoy'));
  let hora = null, grid = null;
  for (const r of rs) {
    if (r.hora !== hora) {
      hora = r.hora;
      const activos = rs.filter(x => x.hora === hora && x.estado !== 'Cancelado').length;
      cont.append(el('div', { class: 'hora-titulo' }, `🕐 ${hora}   (${activos}/${panel.cafetin.cupo_por_hora} cupos)`));
      grid = el('div', { class: 'grid' }); cont.append(grid);
    }
    grid.append(tarjetaReserva(r));
  }
  return cont;
}

function tarjetaReserva(r) {
  const cls = { Pendiente: 'b-pen', Listo: 'b-listo', Entregado: 'b-ent', Cancelado: 'b-no' }[r.estado];
  const p = r.pago;
  return el('div', { class: 'card' },
    el('div', { class: 'fila' }, el('div', { class: 'grow' }, el('div', { class: 'titulo' }, r.alumno),
      el('div', { class: 'sub' }, `Código ${r.codigo} · ${r.plato}`)), el('span', { class: 'badge ' + cls }, r.estado.toUpperCase())),
    p ? el('div', { style: 'font-size:12.5px;font-weight:700;margin-top:6px;color:' + (p.estado === 'Pagado' ? 'var(--verde)' : 'var(--amber)') },
      `${r.codigo_compra} · Pago ${METODO[p.metodo] || p.metodo} · Op. ${p.referencia} · ${S(p.monto)} · ${p.estado}`) : null,
    (r.estado === 'Pendiente' || r.estado === 'Listo') ? el('div', { class: 'acciones' },
      r.estado === 'Pendiente' ? el('button', { class: 'btn azul pq', onclick: () => accion('/api/cafetin/listo', { id: r.id }, 'Se avisó al alumno') }, 'Pedido listo') : null,
      el('button', { class: 'btn verde pq', onclick: () => entregar(r) }, 'Entregar')) : null);
}

async function entregar(r) {
  try { await api('/api/cafetin/entregar', { id: r.id }, token); await refrescar(true); toast('Pedido entregado', 'bien'); }
  catch (e) {
    if (e.datos && e.datos.pago_pendiente) {
      if (!confirm('El pago de este pedido aún no está confirmado (pestaña Pagos).\n¿Entregar de todos modos?')) return;
      return accion('/api/cafetin/entregar', { id: r.id, forzar: true }, 'Pedido entregado');
    }
    if (e.status === 401) return salir();
    toast(e.message, 'mal');
  }
}

/* ---------- PAGOS ---------- */
function tabPagos() {
  const cont = el('div', {}, el('p', { class: 'aviso' }, 'Compara el N.º de operación con tu app de Yape o Plin antes de confirmar. Si rechazas un pago, la compra se anula y el plato vuelve al stock.'));
  const orden = [...panel.pagos].sort((a, b) => (b.estado === 'Pendiente') - (a.estado === 'Pendiente'));
  if (!orden.length) cont.append(el('p', { class: 'vacio' }, 'Aún no hay pagos registrados'));
  const grid = el('div', { class: 'grid' }); cont.append(grid);
  const cls = { Pendiente: 'b-pen', Pagado: 'b-ent', Rechazado: 'b-rojo' };
  orden.forEach(p => grid.append(el('div', { class: 'card' },
    el('div', { class: 'fila' }, el('div', { class: 'grow' }, el('div', { class: 'titulo' }, `${S(p.monto)} · ${METODO[p.metodo] || p.metodo}`),
      el('div', { class: 'sub' }, `${p.alumno} · ${p.codigo}`), el('div', { class: 'sub' }, `${p.plato} · Recojo ${p.hora} · ${p.fecha}`),
      el('div', { style: 'font-weight:700;font-size:13px;margin-top:3px' }, `Op. ${p.referencia} · ${p.codigo_compra}`)),
      el('span', { class: 'badge ' + cls[p.estado] }, p.estado.toUpperCase())),
    p.estado === 'Pendiente' ? el('div', { class: 'acciones' },
      el('button', { class: 'btn verde pq', onclick: () => accion('/api/cafetin/pago', { id: p.id, estado: 'Pagado' }, 'Pago confirmado') }, 'Confirmar'),
      el('button', { class: 'btn rojo pq', onclick: () => { if (confirm('Rechazar este pago anula la compra y devuelve el plato al stock.\n¿Rechazar?')) accion('/api/cafetin/pago', { id: p.id, estado: 'Rechazado' }, 'Pago rechazado'); } }, 'Rechazar')) : null)));
  return cont;
}

/* ---------- MIS QR ---------- */
function leerImagen(archivo, max = 900) {
  return new Promise((ok, mal) => {
    const url = URL.createObjectURL(archivo), img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); ok(c.toDataURL('image/png'));
    };
    img.onerror = () => mal(new Error('No se pudo abrir esa imagen.'));
    img.src = url;
  });
}

function tabQR() {
  return el('div', {}, el('p', { class: 'aviso' }, 'Cobra con tus propios códigos QR. Sube el QR de Yape y/o Plin: los alumnos lo verán al pagar. Consejo: sube la imagen recortada solo al cuadro del QR para que se vea grande.'),
    el('div', { class: 'grid' }, ['YAPE', 'PLIN'].map(tarjetaQR)));
}

function tarjetaQR(m) {
  const info = panel.qr[m];
  let imagen = null;
  const prev = el('div', { class: 'qr-prev' }, info.cargado ? el('img', { src: info.qr, alt: 'QR' }) : 'Sin QR');
  const archivo = el('input', { type: 'file', accept: 'image/*', class: 'oculto', onchange: async e => {
    const f = e.target.files[0]; if (!f) return;
    try { imagen = await leerImagen(f); prev.replaceChildren(el('img', { src: imagen, alt: 'QR' })); toast('Imagen lista. Pulsa Guardar.', 'bien'); }
    catch (err) { toast(err.message, 'mal'); }
  } });
  const titular = el('input', { class: 'entrada', placeholder: 'Ej. Carlos Ramos', maxlength: 60, value: info.titular });
  const numero = el('input', { class: 'entrada', placeholder: '9 dígitos (opcional)', value: info.numero });
  soloDigitos(numero, 9);
  return el('div', { class: 'card' }, el('h3', { style: 'color:var(--p)' }, METODO[m]),
    el('div', { class: 'ayuda' + (info.cargado ? ' bien' : '') }, info.cargado ? '✓ QR cargado' : 'Aún no cargado'),
    el('div', { class: 'entrada-qr', style: 'margin-top:8px' },
      el('div', {}, prev, el('button', { class: 'btn verde pq', style: 'margin-top:8px;width:150px', onclick: () => archivo.click() }, info.cargado ? 'Cambiar imagen' : 'Elegir imagen'), archivo),
      el('div', { class: 'grow', style: 'min-width:200px' },
        el('label', { class: 'campo', style: 'margin-top:0' }, 'A nombre de (lo verá el alumno)'), titular,
        el('label', { class: 'campo' }, 'Número de celular (opcional)'), numero,
        el('div', { class: 'ayuda' }, 'Sirve para pagar desde el mismo celular, sin escanear.'),
        el('div', { class: 'acciones' },
          el('button', { class: 'btn pq', onclick: () => accion('/api/cafetin/qr', { metodo: m, imagen, titular: titular.value, numero: numero.value }, 'Guardado') }, 'Guardar'),
          info.cargado ? el('button', { class: 'btn gris pq', onclick: () => { if (confirm(`¿Quitar el QR de ${METODO[m]}?`)) accion('/api/cafetin/qr/quitar', { metodo: m }, 'QR quitado'); } }, 'Quitar') : null))));
}

/* ---------- RESUMEN ---------- */
function barras(filas, tope) {
  const mayor = tope || Math.max(1, ...filas.map(f => f[1]));
  return el('div', { class: 'card' }, filas.map(([et, n]) => el('div', { class: 'barra' }, el('div', { class: 'et' }, et),
    el('div', { class: 'pista' }, el('div', { class: 'rel', style: `width:${Math.min(100, 100 * n / mayor)}%` })), el('b', {}, n))));
}

function tabResumen() {
  const r = panel.resumen, c = panel.cafetin, cont = el('div');
  cont.append(el('div', { class: 'stats' }, [[r.pedidos, 'Pedidos', 'var(--p)'], [r.entregados, 'Entregados', 'var(--verde)'],
    [S(r.confirmado), 'Cobro confirmado', 'var(--verde)'], [S(r.por_verificar), 'Por verificar', 'var(--amber)']].map(([v, t, col]) =>
    el('div', { class: 'stat' }, el('b', { style: 'color:' + col }, v), el('span', {}, t)))));
  if (!r.pedidos) { cont.append(el('p', { class: 'vacio' }, 'Aún no hay ventas hoy. Cuando lleguen reservas verás aquí el resumen.')); return cont; }
  cont.append(el('div', { class: 'seccion' }, 'Cobros por método'),
    el('div', { class: 'card' }, Object.entries(r.por_metodo).map(([m, x]) => el('div', { class: 'linea' }, el('b', {}, METODO[m]), el('span', {}, `${x.pagos} pagos · ${S(x.monto)}`)))),
    el('div', { class: 'seccion' }, 'Platos más pedidos'), barras(r.platos.slice(0, 6).map(p => [p.plato, p.cantidad])),
    el('div', { class: 'seccion' }, 'Pedidos por hora (barra llena = cupo máximo)'),
    barras([...new Set([...c.horas, ...Object.keys(r.horas)])].sort().map(h => [`${h} (${r.horas[h] || 0}/${c.cupo_por_hora})`, r.horas[h] || 0]), c.cupo_por_hora));
  return cont;
}

/* ---------- MENÚ ---------- */
function tabMenu() {
  const cont = el('div', {}, el('div', { class: 'fila', style: 'padding:12px 14px 0' }, el('h2', { class: 'grow', style: 'font-size:18px' }, 'Menú del día'),
    el('button', { class: 'btn verde', onclick: () => formPlato(null) }, '＋ Agregar plato')));
  if (!panel.menu.length) cont.append(el('p', { class: 'vacio' }, 'Aún no hay platos.', el('br'), 'Toca ＋ Agregar plato para publicar el menú del día.'));
  const grid = el('div', { class: 'grid' }); cont.append(grid);
  panel.menu.forEach(p => grid.append(el('div', { class: 'card' }, el('div', { class: 'fila' },
    el('div', { class: 'grow' }, el('div', { class: 'titulo' }, p.plato), el('div', { class: 'sub', style: 'font-size:14px' }, S(p.precio)),
      el('div', { style: 'font-size:13px;font-weight:700;color:' + (p.stock > 5 ? 'var(--verde)' : p.stock > 0 ? 'var(--amber)' : 'var(--rojo)') }, p.stock > 0 ? `Stock: ${p.stock}` : 'AGOTADO')),
    el('div', { class: 'acciones', style: 'margin:0' }, el('button', { class: 'btn azul pq', onclick: () => formPlato(p) }, 'Editar'),
      el('button', { class: 'btn gris pq', onclick: () => quitarPlato(p) }, 'Eliminar'))))));
  return cont;
}

function formPlato(p) {
  const nombre = el('input', { class: 'entrada', maxlength: 40, placeholder: 'Ej. Arroz con pollo', value: p ? p.plato : '' });
  const precio = el('input', { class: 'entrada', inputmode: 'decimal', placeholder: 'Ej. 8.50', value: p ? p.precio : '' });
  const stock = el('input', { class: 'entrada', placeholder: 'Ej. 20', value: p ? p.stock : '' });
  soloDigitos(stock, 4);
  mostrarHoja(p ? 'Editar plato' : 'Nuevo plato', 'Menú del día', [
    el('label', { class: 'campo' }, 'Nombre del plato'), nombre, el('label', { class: 'campo' }, 'Precio (S/)'), precio,
    el('label', { class: 'campo' }, 'Cantidad disponible'), stock,
    el('button', { class: 'btn verde block', style: 'margin-top:16px', onclick: async () => {
      try {
        await api('/api/cafetin/plato', { original: p ? p.plato : '', plato: nombre.value, precio: precio.value, stock: stock.value }, token);
        cerrarHoja(); await refrescar(true); toast('Plato guardado', 'bien');
      } catch (e) { if (e.status === 401) return salir(); toast(e.message, 'mal'); }
    } }, 'Guardar')]);
}

function quitarPlato(p) {
  if (confirm(`¿Eliminar «${p.plato}» del menú?`)) accion('/api/cafetin/plato/quitar', { plato: p.plato }, 'Plato eliminado');
}

/* ---------- OPINIONES ---------- */
function tabOpiniones() {
  const cont = el('div', {}, el('div', { class: 'card' }, el('div', { class: 'fila' },
    el('div', { style: 'font-size:34px;font-weight:800;color:var(--p)' }, panel.n_opiniones ? panel.promedio.toFixed(1) : '–'),
    el('div', {}, el('div', { class: 'estrellas', style: 'font-size:18px' }, estrellas(panel.promedio)), el('div', { class: 'sub' }, `Basado en ${panel.n_opiniones} opiniones`)))));
  if (!panel.opiniones.length) cont.append(el('p', { class: 'vacio' }, 'Aún no tienes opiniones.'));
  const grid = el('div', { class: 'grid' }); cont.append(grid);
  panel.opiniones.forEach(o => grid.append(el('div', { class: 'card' }, el('div', { class: 'fila' }, el('b', { class: 'grow' }, o.alumno), el('span', { class: 'sub' }, o.fecha)),
    el('div', { class: 'estrellas' }, estrellas(o.estrellas)), el('div', { style: 'margin-top:4px;font-size:14px' }, o.texto))));
  return cont;
}

/* ---------- AJUSTES ---------- */
const EMOJIS = ['🍛', '🍝', '🍲', '🥗', '🍔', '🌮', '🍗', '🥪', '☕', '🍕', '🍜', '🥘'];

function tabAjustes() {
  const c = panel.cafetin, ins = c.instrucciones_pago || {};
  const nombre = el('input', { class: 'entrada', maxlength: 40, value: c.nombre });
  const emoji = el('select', { class: 'entrada' }, [...new Set([c.emoji, ...EMOJIS])].map(e => el('option', { value: e, selected: e === c.emoji }, e)));
  const horario = el('input', { class: 'entrada', maxlength: 30, value: c.horario });
  const cupo = el('input', { class: 'entrada', value: c.cupo_por_hora }); soloDigitos(cupo, 3);
  const horas = el('input', { class: 'entrada', value: c.horas.join(', ') });
  const yape = el('textarea', { class: 'entrada', rows: 2, maxlength: 200, placeholder: 'Ej. Yapea y escribe tu nombre en el mensaje' }, ins.YAPE || '');
  const plin = el('textarea', { class: 'entrada', rows: 2, maxlength: 200, placeholder: 'Ej. Plinea al número y envía tu captura' }, ins.PLIN || '');
  const pin = el('input', { class: 'entrada', type: 'password', autocomplete: 'new-password', placeholder: 'Déjalo vacío para no cambiarlo' });
  return el('div', { class: 'card' }, el('h3', { style: 'color:var(--p)' }, 'Ajustes del cafetín'),
    el('label', { class: 'campo' }, 'Nombre del cafetín'), nombre, el('label', { class: 'campo' }, 'Ícono'), emoji,
    el('label', { class: 'campo' }, 'Horario de atención'), horario, el('label', { class: 'campo' }, 'Máximo de reservas por hora'), cupo,
    el('label', { class: 'campo' }, 'Horas de recojo (separadas por coma)'), horas, el('div', { class: 'ayuda' }, 'Formato 24 horas, ej. 12:00, 12:30, 13:00'),
    el('label', { class: 'campo' }, 'Indicaciones para pagar con Yape (opcional)'), yape,
    el('label', { class: 'campo' }, 'Indicaciones para pagar con Plin (opcional)'), plin,
    el('label', { class: 'campo' }, 'Nuevo PIN de acceso'), pin,
    el('button', { class: 'btn verde', style: 'margin-top:16px', onclick: async () => {
      try {
        await api('/api/cafetin/ajustes', { nombre: nombre.value, emoji: emoji.value, horario: horario.value, cupo_por_hora: cupo.value, horas: horas.value,
          instrucciones_pago: { YAPE: yape.value, PLIN: plin.value }, pin: pin.value }, token);
        pin.value = ''; await refrescar(true); toast('Cambios guardados', 'bien');
      } catch (e) { if (e.status === 401) return salir(); toast(e.message, 'mal'); }
    } }, 'Guardar cambios'));
}

/* ---------- REGISTRAR UN CAFETÍN NUEVO ---------- */
function vistaRegistro() {
  const nombre = el('input', { class: 'entrada', maxlength: 40, placeholder: 'Ej. Kiosko La Esquina' });
  const tipo = el('select', { class: 'entrada' }, el('option', { value: 'externo' }, 'Exterior (fuera de la universidad)'), el('option', { value: 'universidad' }, 'De la universidad'));
  const emoji = el('select', { class: 'entrada' }, EMOJIS.map(e => el('option', { value: e }, e)));
  const horario = el('input', { class: 'entrada', maxlength: 30, value: '11:30 - 15:00' });
  const horas = el('input', { class: 'entrada', value: '12:00, 12:30, 13:00, 13:30, 14:00' });
  const cupo = el('input', { class: 'entrada', value: '10' }); soloDigitos(cupo, 3);
  const pin = el('input', { class: 'entrada', type: 'password', autocomplete: 'new-password', placeholder: 'Mínimo 4 caracteres' });
  const pin2 = el('input', { class: 'entrada', type: 'password', autocomplete: 'new-password', placeholder: 'Repite el PIN' });
  app.replaceChildren(el('div', { class: 'login', style: 'max-width:440px' }, el('img', { src: '/logo.png', alt: 'TICAVI' }),
    el('h2', { class: 'centrado', style: 'color:var(--a)' }, 'Registrar nuevo cafetín'),
    el('label', { class: 'campo' }, 'Nombre del cafetín'), nombre, el('label', { class: 'campo' }, 'Tipo'), tipo, el('label', { class: 'campo' }, 'Ícono'), emoji,
    el('label', { class: 'campo' }, 'Horario de atención'), horario, el('label', { class: 'campo' }, 'Horas de recojo (separadas por coma)'), horas,
    el('label', { class: 'campo' }, 'Máximo de reservas por hora'), cupo, el('label', { class: 'campo' }, 'PIN de acceso'), pin, pin2,
    el('button', { class: 'btn verde block', style: 'margin-top:16px', onclick: async () => {
      if (pin.value !== pin2.value) return toast('Los dos PIN no coinciden.', 'mal');
      try {
        const r = await api('/api/cafetin/nuevo', { nombre: nombre.value, tipo: tipo.value, emoji: emoji.value, horario: horario.value,
          horas: horas.value, cupo_por_hora: cupo.value, pin: pin.value });
        token = r.token; sessionStorage.setItem('ticavi_token', token); tab = 'menu'; await iniciar();
        toast('¡Cafetín creado! Agrega tus platos y sube tu QR en «Mis QR».', 'bien');
      } catch (e) { toast(e.message, 'mal'); }
    } }, 'Crear cafetín'),
    el('button', { class: 'btn gris block', style: 'margin-top:8px;font-size:14px;padding:10px', onclick: vistaLogin }, 'Cancelar')));
}

/* ---------- arranque ---------- */
if (token) iniciar().catch(() => salir()); else vistaLogin();
