'use strict';
/* TICAVI · Almuerzos UA — página del ALUMNO */
const app = $('#app'), nav = $('#nav');
let perfil = {};
try { perfil = JSON.parse(localStorage.getItem('ticavi_perfil') || '{}'); } catch { perfil = {}; }
const guardarPerfil = () => localStorage.setItem('ticavi_perfil', JSON.stringify(perfil));
const codigoOk = c => /^[0-9]{10}$/.test(c || '');

let filtro = 'Todos', busqueda = '';
let renderId = 0, vistaActiva = 'home';
let pedidosCache = [], vistos = null, firmaPedidos = '';

/* ---------- navegación ---------- */
function ruta() {
  const h = location.hash.slice(1) || '/';
  const m = h.match(/^\/c\/([a-z0-9_]+)(?:\/(\w+))?$/);
  if (m) return { vista: 'detalle', id: m[1], tab: m[2] || 'menu' };
  if (h === '/pedidos') return { vista: 'pedidos' };
  if (h === '/ayuda') return { vista: 'ayuda' };
  return { vista: 'home' };
}

function pintarNav() {
  const activo = vistaActiva === 'detalle' ? 'home' : vistaActiva;
  nav.replaceChildren(...[['home', '🍴', 'Restaurantes', '#/'], ['pedidos', '🧾', 'Pedidos', '#/pedidos'], ['ayuda', '⚙️', 'Ayuda', '#/ayuda']]
    .map(([k, ic, t, h]) => {
      const listos = k === 'pedidos' ? pedidosCache.filter(p => p.estado === 'Listo').length : 0;
      return el('button', { class: k === activo ? 'on' : '', onclick: () => { location.hash = h; } },
        el('span', {}, ic), t, listos ? el('i', { class: 'punto' }, listos) : null);
    }));
}

async function render() {
  const id = ++renderId, r = ruta();
  cerrarHoja();
  vistaActiva = r.vista;
  pintarNav();
  app.replaceChildren();
  window.scrollTo(0, 0);
  try {
    await ({ home: vistaHome, detalle: vistaDetalle, pedidos: vistaPedidos, ayuda: vistaAyuda })[r.vista](r, id);
  } catch (e) {
    if (id === renderId) app.replaceChildren(hero('TICAVI', 'Almuerzos UA'), errorBox(e));
  }
}
window.addEventListener('hashchange', render);

function hero(titulo, sub, ...extra) {
  return el('div', { class: 'hero' },
    el('div', { class: 'fila' }, el('img', { class: 'logo', src: '/logo.png', alt: 'TICAVI' }),
      el('div', {}, el('h1', {}, titulo), el('p', {}, sub))), ...extra);
}

/* ---------- RESTAURANTES ---------- */
async function vistaHome(_, id) {
  const entrada = el('input', { type: 'search', placeholder: 'Busca un cafetín o un plato…', value: busqueda,
    oninput: e => { busqueda = e.target.value; pintar(); } });
  const chips = el('div', { class: 'chips' }, ['Todos', 'Universidad', 'Exterior'].map(f =>
    el('button', { class: 'chip' + (f === filtro ? ' on' : ''), onclick: () => {
      filtro = f; chips.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.textContent === f)); pintar();
    } }, f)));
  const lista = el('div', { class: 'lista' }, el('p', { class: 'vacio' }, 'Cargando…'));
  app.append(hero('Almuerzos UA', 'Reserva tu almuerzo y evita las colas',
    el('div', { class: 'buscador' }, '🔍', entrada), chips), lista);
  const cafes = await api('/api/cafetines');
  if (id !== renderId) return;

  function pintar() {
    const q = busqueda.trim().toLowerCase();
    const vis = cafes.filter(c => (filtro === 'Todos' || (filtro === 'Universidad') === (c.tipo === 'universidad')) &&
      (!q || c.nombre.toLowerCase().includes(q) || c.platos.some(p => p.toLowerCase().includes(q))));
    llenar(lista, el('div', { class: 'sub', style: 'margin:6px 14px 0' }, `${vis.length} cafetines abiertos ahora`),
      vis.map(c => {
        const disp = c.platos_disponibles > 0;
        const estado = !c.acepta_pagos ? el('span', { class: 'badge b-no' }, 'SIN PAGOS')
          : disp ? el('span', { class: 'badge b-ok' }, 'DISPONIBLE') : el('span', { class: 'badge b-no' }, 'AGOTADO');
        return el('div', { class: 'card click', onclick: () => { location.hash = '#/c/' + c.id; } },
          el('div', { class: 'fila' },
            el('div', { class: 'logo-cafe' }, c.emoji || c.nombre[0]),
            el('div', { class: 'grow' }, el('div', { class: 'titulo' }, c.nombre),
              c.n_opiniones ? el('div', { class: 'sub' }, el('span', { class: 'estrellas' }, estrellas(c.promedio)), ` ${c.promedio.toFixed(1)} (${c.n_opiniones})`)
                : el('div', { class: 'sub' }, 'Sin opiniones aún'),
              el('div', { class: 'sub' }, disp ? `Desde ${S(c.precio_min)} · ${c.platos_disponibles} platos · ${c.cupos_libres} cupos hoy` : 'Sin platos disponibles')),
            el('div', { class: 'derecha' },
              el('span', { class: 'badge ' + (c.tipo === 'universidad' ? 'b-uni' : 'b-ext') }, c.tipo === 'universidad' ? 'UNIVERSIDAD' : 'EXTERIOR'), estado)));
      }),
      vis.length ? null : el('p', { class: 'vacio' }, 'No encontramos resultados'));
  }
  pintar();
}

/* ---------- DETALLE DEL CAFETÍN ---------- */
async function vistaDetalle(r, id) {
  const det = await api('/api/cafetines/' + r.id);
  if (id !== renderId) return;
  app.append(el('div', { class: 'hero' },
    el('button', { class: 'atras', onclick: () => { location.hash = '#/'; } }, '‹ Restaurantes'),
    el('div', { class: 'fila' }, el('div', { class: 'logo-cafe', style: 'background:#fff' }, det.emoji || det.nombre[0]),
      el('div', {}, el('h1', {}, det.nombre),
        el('p', {}, det.n_opiniones ? `${estrellas(det.promedio)} ${det.promedio.toFixed(1)} (${det.n_opiniones} opiniones)` : 'Sin opiniones aún')))));
  app.append(el('div', { class: 'tabs' }, [['menu', 'Menú'], ['opiniones', 'Opiniones'], ['info', 'Info']].map(([k, t]) =>
    el('button', { class: 'tab' + (k === r.tab ? ' on' : ''), onclick: () => { location.hash = '#/c/' + r.id + (k === 'menu' ? '' : '/' + k); } }, t))));
  app.append(({ menu: tabMenu, opiniones: tabOpiniones, info: tabInfo }[r.tab] || tabMenu)(det));
}

function tabMenu(det) {
  const c = el('div', {}, el('p', { class: 'aviso' }, 'Reserva tu plato y elige a qué hora recogerlo'));
  if (!det.acepta_pagos) c.append(el('p', { class: 'aviso rojo' }, 'Este cafetín aún no registró su método de pago (QR). Por ahora no recibe reservas.'));
  if (!det.menu.length) c.append(el('p', { class: 'vacio' }, 'Hoy no hay menú publicado'));
  det.menu.forEach(p => {
    const ins = p.stock <= 0 ? el('span', { class: 'badge b-no' }, 'AGOTADO')
      : p.stock <= 5 ? el('span', { class: 'badge b-pen' }, `¡Quedan ${p.stock}!`) : el('span', { class: 'badge b-ok' }, `${p.stock} disponibles`);
    c.append(el('div', { class: 'card' }, el('div', { class: 'fila' },
      el('div', { class: 'grow' }, el('div', { class: 'titulo' }, p.plato), el('div', { class: 'sub', style: 'font-size:14px' }, S(p.precio))),
      el('div', { class: 'derecha' }, ins,
        el('button', { class: 'btn pq', disabled: !(p.stock > 0 && det.acepta_pagos), onclick: () => abrirCompra(det, p) }, 'Reservar')))));
  });
  return c;
}

function tabOpiniones(det) {
  const c = el('div', {}, el('div', { class: 'card' }, el('div', { class: 'fila' },
    el('div', { style: 'font-size:34px;font-weight:800;color:var(--p)' }, det.n_opiniones ? det.promedio.toFixed(1) : '–'),
    el('div', { class: 'grow' }, el('div', { class: 'estrellas', style: 'font-size:18px' }, estrellas(det.promedio)), el('div', { class: 'sub' }, `Basado en ${det.n_opiniones} opiniones`)),
    el('button', { class: 'btn acento pq', onclick: () => abrirOpinion(det) }, 'Opinar'))));
  det.opiniones.forEach(o => c.append(el('div', { class: 'card' },
    el('div', { class: 'fila' }, el('b', { class: 'grow' }, o.alumno), el('span', { class: 'sub' }, o.fecha)),
    el('div', { class: 'estrellas' }, estrellas(o.estrellas)), el('div', { style: 'margin-top:4px;font-size:14px' }, o.texto))));
  return c;
}

function tabInfo(det) {
  const filas = [['Tipo', det.tipo === 'universidad' ? 'Cafetín de la universidad' : 'Cafetín exterior'], ['Horario de atención', det.horario],
    ['Horas de recojo', det.horas.map(h => h.hora).join(', ')], ['Cupos por hora', det.cupo_por_hora], ['Cupos libres hoy', det.cupos_libres],
    ['Platos en el menú', det.menu.length], ['Métodos de pago', det.metodos.map(m => m.metodo[0] + m.metodo.slice(1).toLowerCase()).join(', ') || 'Aún no registrados']];
  return el('div', { class: 'card' }, filas.map(([k, v]) => el('div', { class: 'linea' }, el('span', {}, k), el('b', {}, v))));
}

/* ---------- OPINAR ---------- */
function abrirOpinion(det) {
  let nota = 5;
  const estr = [1, 2, 3, 4, 5].map(i => el('button', { class: 'cerrar', style: 'width:46px;height:46px;font-size:28px;background:none;color:#CCC', onclick: () => { nota = i; pintar(); } }, '★'));
  const pintar = () => estr.forEach((b, i) => { b.style.color = i < nota ? 'var(--estrella)' : '#CCC'; });
  const nombre = el('input', { class: 'entrada', placeholder: 'Tu nombre', maxlength: 40, value: perfil.nombre || '' });
  const texto = el('textarea', { class: 'entrada', rows: 4, maxlength: 300, placeholder: 'Cuéntanos tu experiencia' });
  pintar();
  mostrarHoja('Tu opinión', det.nombre, [el('div', { class: 'fila', style: 'justify-content:center' }, estr),
    el('label', { class: 'campo' }, 'Tu nombre'), nombre, el('label', { class: 'campo' }, 'Comentario'), texto,
    el('button', { class: 'btn acento block', style: 'margin-top:16px', onclick: async () => {
      try {
        await api('/api/opinion', { cafetin: det.id, alumno: nombre.value, estrellas: nota, texto: texto.value });
        cerrarHoja(); toast('¡Gracias por tu opinión!', 'bien'); render();
      } catch (e) { toast(e.message, 'mal'); }
    } }, 'Publicar opinión')]);
}

/* ---------- COMPRA: hora → datos → pago → COMPRA EXITOSA ---------- */
function abrirCompra(det, plato) {
  const est = { hora: (det.horas.find(h => h.estado === 'ok') || {}).hora || '', nombre: perfil.nombre || '',
    codigo: perfil.codigo || '', metodo: det.metodos[0].metodo, operacion: '' };
  const resumen = hora => el('div', { class: 'resumen' }, el('b', {}, `${plato.plato} · ${S(plato.precio)}`),
    el('div', { class: 'sub' }, det.nombre + (hora ? ` · Recojo a las ${hora}` : '')));

  function paso1() {
    const hay = det.horas.some(h => h.estado === 'ok');
    mostrarHoja('Elige la hora de recojo', 'Paso 1 de 3', [resumen(),
      det.horas.map(h => el('button', { class: 'hora-btn' + (h.hora === est.hora ? ' on' : ''), disabled: h.estado !== 'ok',
        onclick: () => { est.hora = h.hora; paso1(); } }, el('span', {}, h.hora),
        el('small', {}, h.estado === 'paso' ? 'Ya pasó' : h.estado === 'lleno' ? 'Lleno' : `${h.libres} cupos libres`))),
      hay ? null : el('p', { class: 'ayuda mal' }, 'Ya no hay horas disponibles hoy en este cafetín.'),
      el('button', { class: 'btn block', style: 'margin-top:6px', disabled: !est.hora, onclick: paso2 }, 'Continuar ›')]);
  }

  function paso2() {
    const nombre = el('input', { class: 'entrada', placeholder: 'Tu nombre', maxlength: 40, autocomplete: 'name', value: est.nombre });
    const codigo = el('input', { class: 'entrada', placeholder: '10 dígitos', value: est.codigo });
    soloDigitos(codigo, 10);
    const info = el('div', { class: 'ayuda' });
    const actualizar = () => {
      const v = codigo.value;
      if (!v) { info.className = 'ayuda'; info.textContent = 'Solo números: 10 dígitos.'; }
      else if (codigoOk(v)) { info.className = 'ayuda bien'; info.textContent = 'Código válido ✓'; }
      else { info.className = 'ayuda mal'; info.textContent = `${v.length}/10 dígitos`; }
    };
    codigo.addEventListener('input', actualizar); actualizar();
    mostrarHoja('Tus datos', 'Paso 2 de 3', [resumen(est.hora),
      el('label', { class: 'campo' }, 'Tu nombre'), nombre, el('label', { class: 'campo' }, 'Tu código de alumno (10 dígitos)'), codigo, info,
      el('p', { class: 'ayuda', style: 'margin-top:12px' }, 'Tu reserva se registra solo después de realizar el pago.'),
      el('div', { class: 'acciones' },
        el('button', { class: 'btn gris', onclick: paso1 }, '‹ Cambiar hora'),
        el('button', { class: 'btn grow', onclick: async () => {
          est.nombre = nombre.value.trim(); est.codigo = codigo.value;
          if (est.nombre.length < 2) return toast('Escribe tu nombre', 'mal');
          if (!codigoOk(est.codigo)) return toast('El código debe tener exactamente 10 dígitos', 'mal');
          try { await api('/api/precheck', { cafetin: det.id, plato: plato.plato, hora: est.hora, codigo: est.codigo }); }
          catch (e) { return toast(e.message, 'mal'); }   // se avisa ANTES de pagar
          paso3();
        } }, 'Continuar al pago ›'))]);
  }

  function paso3() {
    const zona = el('div');
    const op = el('input', { class: 'entrada', placeholder: 'N.º de operación', value: est.operacion });
    soloDigitos(op, 12);
    const botonesMetodo = el('div', { class: 'metodos' }, det.metodos.map(m =>
      el('button', { 'data-m': m.metodo, class: m.metodo === est.metodo ? 'on' : '', onclick: () => { est.metodo = m.metodo; pintarMetodo(); } },
        m.metodo[0] + m.metodo.slice(1).toLowerCase())));
    function pintarMetodo() {
      botonesMetodo.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === est.metodo));
      const x = det.metodos.find(m => m.metodo === est.metodo);
      llenar(zona,
        el('div', { class: 'qr-caja' }, el('img', { src: x.qr, alt: 'QR de ' + x.metodo, onclick: () => ampliar(x.qr) }),
          x.titular ? el('div', { class: 'sub' }, 'A nombre de: ' + x.titular) : null, el('div', { class: 'ayuda' }, 'Toca el QR para ampliarlo')),
        x.numero ? el('div', { class: 'resumen', style: 'margin-top:10px' }, el('div', { class: 'sub' }, 'O paga directamente al número'),
          el('div', { class: 'fila' }, el('b', { class: 'grow', style: 'font-size:22px' }, x.numero), el('button', { class: 'btn pq', onclick: () => copiar(x.numero) }, 'Copiar'))) : null,
        el('a', { class: 'btn gris pq', style: 'margin-top:10px', href: x.qr, download: `QR-${x.metodo}` }, '⬇ Guardar QR (para pagar desde tu celular)'),
        x.instrucciones ? el('p', { class: 'ayuda' }, x.instrucciones) : null);
    }
    pintarMetodo();
    const confirmar = el('button', { class: 'btn verde block', style: 'margin-top:14px', onclick: async () => {
      est.operacion = op.value;
      confirmar.disabled = true;
      try {
        const r = await api('/api/reservar', { cafetin: det.id, plato: plato.plato, hora: est.hora, nombre: est.nombre,
          codigo: est.codigo, metodo: est.metodo, operacion: est.operacion });
        perfil = { nombre: est.nombre, codigo: est.codigo }; guardarPerfil();
        exito(r.compra); vigilar();
      } catch (e) {
        confirmar.disabled = false;
        toast(e.message + (/operaci/i.test(e.message) ? '' : ' Si ya pagaste, avisa al cafetín con tu N.º de operación.'), 'mal');
      }
    } }, 'Ya pagué · Confirmar compra');
    mostrarHoja('Paga con ' + (det.metodos.length > 1 ? 'Yape o Plin' : est.metodo[0] + est.metodo.slice(1).toLowerCase()), 'Paso 3 de 3', [
      el('div', { class: 'fila', style: 'align-items:flex-end;margin-bottom:8px' },
        el('div', { class: 'grow' }, el('div', { class: 'sub' }, 'Total a pagar'), el('div', { class: 'total' }, S(plato.precio))),
        el('div', { class: 'sub', style: 'text-align:right' }, plato.plato, el('br'), `Recojo ${est.hora}`)),
      det.metodos.length > 1 ? botonesMetodo : null, zona,
      el('p', { class: 'sub', style: 'margin:12px 0 0' }, '1. Abre Yape o Plin y escanea el QR.  2. Paga el monto exacto.  3. Escribe el N.º de operación de tu comprobante.'),
      el('label', { class: 'campo' }, 'N.º de operación del pago'), op, el('div', { class: 'ayuda' }, 'Solo números (6 a 12 dígitos).'),
      confirmar, el('button', { class: 'btn gris block', style: 'margin-top:8px;font-size:14px;padding:10px', onclick: paso2 }, '‹ Atrás')]);
  }

  function exito(c) {
    mostrarHoja('', '', [el('div', { class: 'exito' }, el('div', { class: 'check' }, '✓'), el('h2', {}, 'COMPRA EXITOSA')),
      el('div', { class: 'pad centrado' }, el('div', { class: 'sub' }, 'Tu código de compra'), el('div', { class: 'codigo-compra' }, c.codigo_compra),
        el('div', { style: 'font-weight:700' }, `${c.plato} · ${c.cafetin_nombre}`),
        el('div', { class: 'sub', style: 'margin:4px 0' }, `Pagado: ${S(c.monto)} con ${c.metodo[0] + c.metodo.slice(1).toLowerCase()} (Op. ${c.operacion})`),
        el('div', { class: 'ayuda' }, 'El cafetín verificará tu pago al momento de entregarte el almuerzo.'),
        el('p', {}, `Acércate a las ${c.hora} y muestra este código para recoger tu almuerzo.`),
        el('button', { class: 'btn block', onclick: () => { cerrarHoja(); location.hash = '#/pedidos'; } }, 'Ver mis pedidos'))], { sinCabecera: true });
  }
  paso1();
}

/* ---------- PEDIDOS ---------- */
async function vistaPedidos(_, id) {
  app.append(hero('Mis pedidos', 'Tus reservas de almuerzo'));
  if (!codigoOk(perfil.codigo)) {
    app.append(el('div', { class: 'vacio' }, 'Aún no tienes pedidos.', el('br'), 'Haz tu primera reserva desde Restaurantes.'));
    return;
  }
  app.append(el('div', { class: 'lista', id: 'lista-pedidos' }, el('p', { class: 'vacio' }, 'Cargando…')));
  pedidosCache = await api('/api/pedidos?codigo=' + perfil.codigo);
  if (id !== renderId) return;
  firmaPedidos = JSON.stringify(pedidosCache);
  pintarPedidos(); pintarNav();
}

function pintarPedidos() {
  const cont = $('#lista-pedidos');
  if (!cont) return;
  const cls = { Pendiente: 'b-pen', Listo: 'b-listo', Entregado: 'b-ent', Cancelado: 'b-no' };
  const pagoCls = { Pendiente: ['en verificación', 'var(--amber)'], Pagado: ['confirmado', 'var(--verde)'], Rechazado: ['rechazado', 'var(--rojo)'] };
  llenar(cont, pedidosCache.length ? null : el('p', { class: 'vacio' }, 'Aún no tienes pedidos'),
    pedidosCache.map(p => el('div', { class: 'card' + (p.estado === 'Listo' ? ' listo' : '') },
      el('div', { class: 'fila' }, el('div', { class: 'logo-cafe' }, p.emoji || p.cafetin_nombre[0]),
        el('div', { class: 'grow' }, el('div', { class: 'titulo', style: 'font-size:15px' }, p.cafetin_nombre), el('div', {}, p.plato),
          el('div', { class: 'sub' }, `Recojo: ${p.hora} · ${p.fecha}`)),
        el('span', { class: 'badge ' + (cls[p.estado] || '') }, p.estado.toUpperCase())),
      p.estado === 'Listo' ? el('div', { style: 'color:var(--azul);font-weight:700;margin-top:8px' }, '¡Tu pedido está listo! Acércate a recogerlo.') : null,
      el('div', { style: 'color:var(--a);font-weight:700;font-size:13px;margin-top:6px' }, 'Código de compra: ' + p.codigo_compra),
      p.pagos.map(g => { const [t, col] = pagoCls[g.estado] || ['', '']; return el('div', { class: 'sub', style: 'color:' + col }, `Pago ${g.metodo[0] + g.metodo.slice(1).toLowerCase()} · ${S(g.monto)} · ${t}${g.referencia ? ' · Op. ' + g.referencia : ''}`); }))));
}

/* aviso cuando el cafetín marca el pedido como LISTO */
function alertaListo(p) {
  if ($('.listo-ov')) return;
  if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  pitido();
  const ov = el('div', { class: 'listo-ov' }, el('div', { class: 'check' }, '🍽️'), el('h2', {}, '¡Tu pedido está listo!'),
    el('div', {}, `${p.plato} · ${p.cafetin_nombre}`), el('div', { style: 'font-weight:700;font-size:20px;margin-top:6px' }, p.codigo_compra),
    el('div', { style: 'margin-top:8px' }, 'Ya puedes pasar a recogerlo.'),
    el('button', { class: 'btn', onclick: () => { ov.remove(); location.hash = '#/pedidos'; } }, 'Ver mi pedido'));
  document.body.append(ov);
}

async function vigilar() {
  if (!codigoOk(perfil.codigo)) return;
  let datos;
  try { datos = await api('/api/pedidos?codigo=' + perfil.codigo); } catch { return; }
  const nuevos = vistos ? datos.filter(p => p.estado === 'Listo' && vistos.get(p.id) !== 'Listo') : [];
  vistos = new Map(datos.map(p => [p.id, p.estado]));
  const firma = JSON.stringify(datos);
  if (firma !== firmaPedidos) {
    firmaPedidos = firma; pedidosCache = datos; pintarNav();
    if (vistaActiva === 'pedidos') pintarPedidos();
  }
  if (nuevos.length) alertaListo(nuevos[0]);
}
setInterval(vigilar, 4000);

/* ---------- AYUDA / PERFIL ---------- */
async function vistaAyuda() {
  const nombre = el('input', { class: 'entrada', maxlength: 40, placeholder: 'Tu nombre', value: perfil.nombre || '' });
  const codigo = el('input', { class: 'entrada', placeholder: '10 dígitos', value: perfil.codigo || '' });
  soloDigitos(codigo, 10);
  const info = el('div', { class: 'ayuda' });
  const act = () => {
    const v = codigo.value;
    info.className = 'ayuda' + (!v ? '' : codigoOk(v) ? ' bien' : ' mal');
    info.textContent = !v ? 'Solo números: 10 dígitos.' : codigoOk(v) ? 'Código válido ✓' : `${v.length}/10 dígitos`;
  };
  codigo.addEventListener('input', act); act();
  app.append(hero('Ayuda', 'Tu perfil y cómo funciona'),
    el('div', { class: 'card' }, el('h3', {}, 'Mi perfil'), el('label', { class: 'campo' }, 'Nombre'), nombre,
      el('label', { class: 'campo' }, 'Código de alumno'), codigo, info,
      el('p', { class: 'ayuda' }, 'Se guarda solo en este dispositivo.'),
      el('button', { class: 'btn acento', style: 'margin-top:8px', onclick: () => {
        if (codigo.value && !codigoOk(codigo.value)) return toast('El código debe tener exactamente 10 dígitos', 'mal');
        perfil = { nombre: nombre.value.trim(), codigo: codigo.value }; guardarPerfil(); vistos = null; firmaPedidos = ''; vigilar();
        toast('Perfil guardado', 'bien');
      } }, 'Guardar')),
    el('div', { class: 'card' }, el('h3', {}, '¿Cómo funciona?'),
      ['1. Elige un cafetín y toca Reservar en el plato que quieres.', '2. Escoge la hora de recojo.', '3. Escribe tu nombre y paga con Yape o Plin (QR).',
        '4. Verás COMPRA EXITOSA y tu código.', '5. Cuando el cafetín marque tu pedido como listo, te avisaremos aquí.',
        '6. Acércate y muestra tu código.'].map(t => el('p', { class: 'sub', style: 'font-size:14px;margin:6px 0' }, t)),
      el('p', { class: 'ayuda' }, 'Solo puedes tener una compra por día. Si tu pago es rechazado, la compra se anula y puedes volver a intentarlo.')),
    el('div', { class: 'card' }, el('h3', {}, 'Instalar como aplicación'),
      el('p', { class: 'sub', style: 'font-size:14px' }, 'Tendrás el ícono de TICAVI en tu pantalla de inicio y se abrirá a pantalla completa, como una app más.'),
      el('button', { class: 'btn acento', style: 'margin-top:6px', onclick: instalarApp }, '📲 Instalar TICAVI'),
      descargarApk(),
      el('p', { class: 'ayuda' }, 'Si no aparece la opción, en Chrome toca el menú ⋮ y elige «Instalar app» o «Agregar a la pantalla de inicio».')));
}

/* Botón "Descargar app Android (APK)": solo aparece si existe /ticavi.apk en el servidor
   y no se muestra dentro de la propia app. */
function descargarApk() {
  const enApp = /; wv\)/.test(navigator.userAgent) || matchMedia('(display-mode: standalone)').matches;
  const caja = el('div', { style: 'display:none;margin-top:10px' },
    el('a', { class: 'btn', href: '/ticavi.apk', download: 'TICAVI.apk' }, '⬇️ Descargar app Android (APK)'),
    el('p', { class: 'ayuda' }, 'Al abrir el archivo descargado, Android puede pedirte permitir «instalar apps desconocidas» para tu navegador.'));
  if (!enApp) fetch('/ticavi.apk', { method: 'HEAD' }).then(r => { if (r.ok) caja.style.display = ''; }).catch(() => {});
  return caja;
}

render();
vigilar();
