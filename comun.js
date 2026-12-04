'use strict';
/* Utilidades compartidas por la página del alumno y la del cafetín */
const $ = (s, r = document) => r.querySelector(s);

/* Crea elementos del DOM. Los textos se insertan como TEXTO (nunca como HTML), así que lo que
   escriban los usuarios (nombres, opiniones) no puede inyectar código. */
function el(tag, attrs, ...hijos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const h of hijos.flat(Infinity)) if (h != null && h !== false) e.append(h.nodeType ? h : document.createTextNode(String(h)));
  return e;
}

/* Vacía un contenedor y le pone hijos (acepta listas y descarta null) */
function llenar(padre, ...hijos) {
  padre.replaceChildren();
  for (const h of hijos.flat(Infinity)) if (h != null && h !== false) padre.append(h.nodeType ? h : document.createTextNode(String(h)));
}

async function api(ruta, cuerpo, token) {
  const opts = { headers: {} };
  if (cuerpo !== undefined) {
    opts.method = 'POST';
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(cuerpo);
  }
  if (token) opts.headers.Authorization = 'Bearer ' + token;
  let r;
  try { r = await fetch(ruta, opts); } catch { throw new Error('Sin conexión con el servidor. Revisa tu Wi-Fi.'); }
  let d = null;
  try { d = await r.json(); } catch { /* sin cuerpo */ }
  if (!r.ok || (d && d.ok === false)) {
    const e = new Error((d && d.error) || 'Error inesperado del servidor.');
    e.status = r.status; e.datos = d;
    throw e;
  }
  return d;
}

const S = n => 'S/ ' + Number(n || 0).toFixed(2);
const estrellas = n => '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n));

let _toastT;
function toast(msg, tipo) {
  const t = $('#toast');
  t.replaceChildren(el('div', { class: 'toast ' + (tipo || '') }, msg));
  clearTimeout(_toastT);
  _toastT = setTimeout(() => t.replaceChildren(), 4200);
}

/* Campo que solo acepta dígitos y un máximo de caracteres */
function soloDigitos(input, max) {
  input.setAttribute('inputmode', 'numeric');
  input.setAttribute('autocomplete', 'off');
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, max); });
  input.value = input.value.replace(/\D/g, '').slice(0, max);
}

async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); toast('Número copiado', 'bien'); }
  catch {
    const t = el('input', { value: texto });
    document.body.append(t); t.select();
    try { document.execCommand('copy'); toast('Número copiado', 'bien'); } catch { toast('Copia el número manualmente', 'mal'); }
    t.remove();
  }
}

function ampliar(url) {
  const f = el('div', { class: 'fondo-hoja', style: 'z-index:80;align-items:center', onclick: () => f.remove() },
    el('img', { src: url, style: 'max-width:94vw;max-height:90vh;background:#fff;border-radius:12px;padding:8px' }));
  document.body.append(f);
}

function pitido() {
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)();
    const o = c.createOscillator(), g = c.createGain();
    o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.value = .15; o.start();
    setTimeout(() => { o.stop(); c.close(); }, 350);
  } catch { /* el navegador puede bloquear el sonido */ }
}

/* ---------- hoja inferior (ventana emergente) ---------- */
function mostrarHoja(titulo, sub, contenido, opciones = {}) {
  const hoja = $('#sheet');
  const cab = opciones.sinCabecera ? null : el('div', { class: 'hoja-cab' },
    el('div', {}, sub ? el('small', {}, sub) : null, el('h2', {}, titulo)),
    el('button', { class: 'cerrar', onclick: cerrarHoja, 'aria-label': 'Cerrar' }, '✕'));
  hoja.replaceChildren(el('div', { class: 'fondo-hoja', onclick: e => { if (e.target === e.currentTarget) cerrarHoja(); } },
    el('div', { class: 'hoja' }, cab, el('div', { class: 'hoja-cuerpo' + (opciones.sinCabecera ? ' sin' : '') }, contenido))));
  document.body.style.overflow = 'hidden';
}
function cerrarHoja() { const hoja = $('#sheet'); if (hoja) hoja.replaceChildren(); document.body.style.overflow = ''; }

const errorBox = e => el('div', { class: 'vacio' }, '⚠ ', e.message || String(e));

/* ---------- instalar como aplicación ---------- */
let _instalar = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); _instalar = e; });
window.addEventListener('appinstalled', () => { _instalar = null; toast('¡TICAVI instalada!', 'bien'); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});   // solo funciona con HTTPS o localhost

async function instalarApp() {
  if (_instalar) { _instalar.prompt(); await _instalar.userChoice; _instalar = null; return; }
  if (window.matchMedia('(display-mode: standalone)').matches) return toast('Ya estás usando TICAVI como aplicación.', 'bien');
  toast(location.protocol === 'https:' ? 'En Chrome abre el menú ⋮ y elige «Instalar app».'
    : 'Para instalarla como app abre la dirección https:// (túnel). Mientras tanto usa ⋮ → «Agregar a la pantalla de inicio».', '');
}
