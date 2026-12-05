#!/usr/bin/env python3
"""
TICAVI WEB - Servidor de "Almuerzos UA"
=======================================
Servidor propio hecho solo con la libreria estandar de Python (sin instalar nada, sin APIs externas).
Los alumnos y los cafetines entran desde el navegador (PC o celular Android) y comparten los mismos datos.

  Alumnos : http://IP-DE-ESTA-PC:8000/
  Cafetin : http://IP-DE-ESTA-PC:8000/cafetin

Los datos se guardan en datos.json (mismo formato que la version de escritorio) y los QR en qr_cafetines/.
PIN inicial de los cafetines: 1234
"""

import base64
import copy
import json
import mimetypes
import os
import re
import secrets
import socket
import sys
import threading
import time
import traceback
import unicodedata
import webbrowser
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

EN_NUBE = bool(os.environ.get("PORT"))      # las plataformas en la nube indican el puerto con la variable PORT
PUERTO = int(os.environ.get("PORT", "8000"))
BLOQUEAR_HORAS_PASADAS = True   # False = modo demostracion (permite elegir cualquier hora)
if os.environ.get("TICAVI_DEMO") == "1":   # modo demostracion sin editar el archivo
    BLOQUEAR_HORAS_PASADAS = False

if getattr(sys, "frozen", False):   # empaquetado como .exe
    CARPETA = os.path.dirname(sys.executable)
    RECURSOS = getattr(sys, "_MEIPASS", CARPETA)
else:
    CARPETA = RECURSOS = os.path.dirname(os.path.abspath(__file__))
CARPETA_DATOS = os.environ.get("TICAVI_DATOS") or CARPETA   # en la nube: carpeta del disco persistente
os.makedirs(CARPETA_DATOS, exist_ok=True)
ARCHIVO = os.path.join(CARPETA_DATOS, "datos.json")
CARPETA_QR = os.path.join(CARPETA_DATOS, "qr_cafetines")
CARPETA_WEB = os.path.join(RECURSOS, "web")

METODOS_PAGO = ("YAPE", "PLIN")
ESTADOS_PAGO = ("Pendiente", "Pagado", "Rechazado")
MAX_CUERPO = 6_000_000          # bytes por peticion (las imagenes de QR viajan en base64)
LOCK = threading.RLock()        # un solo cambio a la vez sobre datos.json

# ------------------------------------------------------------------ DATOS
DATOS_INICIALES = {
    "perfil": {"nombre": "", "codigo": ""},
    "cafetines": {
        "central": {
            "nombre": "Cafetín Central", "tipo": "universidad", "emoji": "🍛",
            "horario": "11:30 - 15:00", "pin": "1234", "cupo_por_hora": 15,
            "horas": ["12:00", "12:30", "13:00", "13:30", "14:00"],
            "menu": [
                {"plato": "Arroz con pollo", "precio": 8.0, "stock": 30},
                {"plato": "Lomo saltado", "precio": 10.0, "stock": 20},
                {"plato": "Menú vegetariano", "precio": 7.0, "stock": 10},
            ],
        },
        "kiosko": {
            "nombre": "Kiosko El Sol", "tipo": "externo", "emoji": "🍝",
            "horario": "11:30 - 15:00", "pin": "1234", "cupo_por_hora": 8,
            "horas": ["12:00", "12:30", "13:00", "13:30", "14:00"],
            "menu": [
                {"plato": "Tallarines rojos", "precio": 6.5, "stock": 15},
                {"plato": "Ají de gallina", "precio": 9.0, "stock": 12},
            ],
        },
        "casero": {
            "nombre": "Sabor Casero", "tipo": "externo", "emoji": "🍲",
            "horario": "12:00 - 15:30", "pin": "1234", "cupo_por_hora": 10,
            "horas": ["12:00", "12:30", "13:00", "13:30", "14:00"],
            "menu": [
                {"plato": "Seco de res", "precio": 9.5, "stock": 12},
                {"plato": "Pescado frito", "precio": 10.0, "stock": 10},
            ],
        },
    },
    "reservas": [],
    "pagos": [],
    "opiniones": [
        {"cafetin": "central", "alumno": "Lucía M.", "estrellas": 4, "fecha": "2026-11-03",
         "texto": "Buena porción y precio justo. Antes había mucha cola, ahora con la reserva todo más rápido."},
        {"cafetin": "central", "alumno": "Diego R.", "estrellas": 5, "fecha": "2026-11-05",
         "texto": "El lomo saltado es lo mejor. Muy recomendado."},
        {"cafetin": "kiosko", "alumno": "Andrea P.", "estrellas": 4, "fecha": "2026-11-04",
         "texto": "Atención amable y comida caliente."},
        {"cafetin": "casero", "alumno": "Marcos T.", "estrellas": 5, "fecha": "2026-11-06",
         "texto": "Sabor de casa, el seco de res está buenísimo."},
    ],
}


def guardar(datos):
    tmp = ARCHIVO + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(datos, f, indent=2, ensure_ascii=False)
    os.replace(tmp, ARCHIVO)  # escritura segura: nunca queda el archivo a medias


def cargar():
    if not os.path.exists(ARCHIVO):
        guardar(copy.deepcopy(DATOS_INICIALES))
    with open(ARCHIVO, encoding="utf-8") as f:
        datos = json.load(f)
    cambio = False
    for k in ("perfil", "reservas", "opiniones", "pagos"):  # compatibilidad con versiones antiguas
        if k not in datos:
            datos[k] = copy.deepcopy(DATOS_INICIALES[k])
            cambio = True
    for cid, c in datos["cafetines"].items():
        base = DATOS_INICIALES["cafetines"].get(cid, {})
        for k, d in (("emoji", base.get("emoji", "\U0001F37D")), ("horario", base.get("horario", "11:30 - 15:00")),
                     ("qr_pago", {}), ("instrucciones_pago", {})):
            if k not in c:
                c[k] = d
                cambio = True
    if cambio:
        guardar(datos)
    return datos


# ------------------------------------------------------------------ LOGICA (misma que la app de escritorio)
def hoy():
    return str(date.today())


def hora_pasada(hora, ahora=None):
    if not BLOQUEAR_HORAS_PASADAS:
        return False
    return hora < (ahora or datetime.now().strftime("%H:%M"))


def codigo_valido(codigo):
    return isinstance(codigo, str) and re.fullmatch(r"[0-9]{10}", codigo) is not None


def limpiar_texto(t, maximo):
    """Quita caracteres de control, junta espacios y recorta."""
    t = re.sub(r"[\x00-\x1f\x7f]", " ", str(t or ""))
    return re.sub(r"\s+", " ", t).strip()[:maximo]


def ruta_qr(archivo):
    return os.path.join(CARPETA_QR, archivo)


def metodos_de_pago(c):
    qr = c.get("qr_pago", {})
    return [m for m in METODOS_PAGO if m in qr and os.path.exists(ruta_qr(qr[m]["archivo"]))]


def ocupados(datos, cid, hora):
    return sum(1 for r in datos["reservas"] if r["cafetin"] == cid and r["hora"] == hora
               and r["fecha"] == hoy() and r["estado"] != "Cancelado")


def cupos_libres(datos, cid):
    c = datos["cafetines"][cid]
    return sum(max(c["cupo_por_hora"] - ocupados(datos, cid, h), 0) for h in c["horas"] if not hora_pasada(h))


def promedio(datos, cid):
    notas = [o["estrellas"] for o in datos["opiniones"] if o["cafetin"] == cid]
    return (sum(notas) / len(notas), len(notas)) if notas else (0.0, 0)


def comprobar_disponibilidad(datos, cid, plato_nombre, hora, codigo):
    """Mensaje de error, o None si se puede reservar. Se usa ANTES de pagar."""
    c = datos["cafetines"].get(cid)
    if c is None:
        return "Ese cafetín no existe."
    p = next((x for x in c["menu"] if x["plato"] == plato_nombre), None)
    if p is None or p["stock"] <= 0:
        return "Ese plato ya no está disponible."
    if hora not in c["horas"]:
        return "Elige una hora de recojo."
    if hora_pasada(hora):
        return "Esa hora de recojo ya pasó. Elige una hora posterior."
    for r in datos["reservas"]:
        if r["codigo"] == codigo and r["fecha"] == hoy() and r["estado"] != "Cancelado":
            return "Solo puedes tener una compra activa por día (ya registraste una hoy)."
    if ocupados(datos, cid, hora) >= c["cupo_por_hora"]:
        return "Esa hora se llenó. Elige otra."
    return None


def registrar_pago(datos, reserva_id, metodo, referencia):
    if metodo not in METODOS_PAGO:
        raise ValueError("Selecciona un método de pago válido.")
    reserva = next((r for r in datos["reservas"] if r["id"] == reserva_id), None)
    if reserva is None or reserva["estado"] == "Cancelado":
        raise ValueError("No se puede pagar esta reserva.")
    pagos = datos["pagos"]
    pago = {"id": max((p.get("id", 0) for p in pagos), default=0) + 1, "reserva_id": reserva_id,
            "monto": round(float(reserva["monto"]), 2), "metodo": metodo,
            "fecha_hora": datetime.now().isoformat(timespec="seconds"),
            "estado": "Pendiente", "referencia": referencia}
    pagos.append(pago)
    return pago


def hacer_reserva(cid, plato_nombre, hora, nombre, codigo, metodo, operacion):
    """Registra reserva + pago SOLO si el alumno ya pagó (método + N.º de operación)."""
    nombre = limpiar_texto(nombre, 40)
    if len(nombre) < 2:
        raise ValueError("Escribe tu nombre.")
    if not codigo_valido(codigo):
        raise ValueError("El código debe tener exactamente 10 dígitos numéricos (0-9).")
    operacion = str(operacion or "").strip()
    if re.fullmatch(r"[0-9]{6,12}", operacion) is None:
        raise ValueError("Escribe el N.º de operación de tu pago (solo números, de 6 a 12 dígitos).")
    with LOCK:
        datos = cargar()
        c = datos["cafetines"].get(cid)
        if c is None:
            raise ValueError("Ese cafetín no existe.")
        if metodo not in metodos_de_pago(c):
            raise ValueError("Este cafetín no acepta ese método de pago.")
        if any(str(p.get("referencia")) == operacion and p.get("estado") != "Rechazado" for p in datos["pagos"]):
            raise ValueError("Ese N.º de operación ya fue usado en otra compra.")
        err = comprobar_disponibilidad(datos, cid, plato_nombre, hora, codigo)
        if err:
            raise ValueError(err)
        p = next(x for x in c["menu"] if x["plato"] == plato_nombre)
        p["stock"] -= 1
        nuevo = max([r["id"] for r in datos["reservas"]], default=0) + 1
        reserva = {"id": nuevo, "alumno": nombre, "codigo": codigo, "cafetin": cid, "plato": p["plato"],
                   "hora": hora, "fecha": hoy(), "estado": "Pendiente", "monto": round(float(p["precio"]), 2),
                   "codigo_compra": f"UA-{nuevo:04d}"}
        datos["reservas"].append(reserva)
        registrar_pago(datos, nuevo, metodo, operacion)
        guardar(datos)  # una sola escritura: reserva y pago quedan juntos
    return dict(reserva, cafetin_nombre=c["nombre"], metodo=metodo, operacion=operacion)


def anular_reserva(datos, reserva):
    """Cancela la reserva y devuelve el plato al stock."""
    reserva["estado"] = "Cancelado"
    for pl in datos["cafetines"][reserva["cafetin"]]["menu"]:
        if pl["plato"] == reserva["plato"]:
            pl["stock"] += 1


def _reserva_del_cafetin(datos, cid, rid):
    r = next((x for x in datos["reservas"] if x["id"] == rid and x["cafetin"] == cid), None)
    if r is None:
        raise ValueError("No se encontró ese pedido.")
    return r


def marcar_listo(cid, rid):
    with LOCK:
        datos = cargar()
        r = _reserva_del_cafetin(datos, cid, rid)
        if r["estado"] == "Pendiente":
            r["estado"] = "Listo"
            guardar(datos)


def entregar(cid, rid, forzar=False):
    with LOCK:
        datos = cargar()
        r = _reserva_del_cafetin(datos, cid, rid)
        if r["estado"] not in ("Pendiente", "Listo"):
            raise ValueError("Este pedido ya no se puede entregar.")
        if not forzar and any(p.get("reserva_id") == rid and p.get("estado") == "Pendiente" for p in datos["pagos"]):
            raise PagoPendiente()
        r["estado"] = "Entregado"
        guardar(datos)


class PagoPendiente(Exception):
    pass


def verificar_pago(cid, pago_id, estado):
    if estado not in ESTADOS_PAGO[1:]:
        raise ValueError("Estado de pago no válido.")
    with LOCK:
        datos = cargar()
        pago = next((p for p in datos["pagos"] if p.get("id") == pago_id), None)
        if pago is None:
            raise ValueError("No se encontró ese pago.")
        reserva = _reserva_del_cafetin(datos, cid, pago["reserva_id"])
        if pago["estado"] != "Pendiente":
            raise ValueError("Este pago ya no está pendiente.")
        pago["estado"] = estado
        pago["verificado_en"] = datetime.now().isoformat(timespec="seconds")
        if estado == "Rechazado" and reserva["estado"] in ("Pendiente", "Listo"):
            anular_reserva(datos, reserva)  # compra anulada: se libera el plato y el cupo
        guardar(datos)


def resumen_del_dia(datos, cid):
    mias = [r for r in datos["reservas"] if r["cafetin"] == cid and r["fecha"] == hoy() and r["estado"] != "Cancelado"]
    ids = {r["id"] for r in mias}
    pagos = [p for p in datos["pagos"] if p.get("reserva_id") in ids and p.get("estado") != "Rechazado"]
    por_metodo = {m: {"pagos": sum(1 for p in pagos if p.get("metodo") == m),
                      "monto": round(sum(p.get("monto", 0) for p in pagos if p.get("metodo") == m), 2)}
                  for m in METODOS_PAGO}
    platos, horas = {}, {}
    for r in mias:
        platos[r["plato"]] = platos.get(r["plato"], 0) + 1
        horas[r["hora"]] = horas.get(r["hora"], 0) + 1
    return {"pedidos": len(mias), "entregados": sum(1 for r in mias if r["estado"] == "Entregado"),
            "confirmado": round(sum(p.get("monto", 0) for p in pagos if p.get("estado") == "Pagado"), 2),
            "por_verificar": round(sum(p.get("monto", 0) for p in pagos if p.get("estado") == "Pendiente"), 2),
            "por_metodo": por_metodo,
            "platos": [{"plato": k, "cantidad": v} for k, v in sorted(platos.items(), key=lambda kv: (-kv[1], kv[0]))],
            "horas": horas}


# ------------------------------------------------------------------ MENU, AJUSTES Y NUEVOS CAFETINES
def entero(valor, nombre, minimo, maximo):
    try:
        n = int(str(valor).strip())
    except (TypeError, ValueError):
        raise ValueError(f"{nombre}: escribe un número entero.")
    if not minimo <= n <= maximo:
        raise ValueError(f"{nombre}: debe estar entre {minimo} y {maximo}.")
    return n


def parsear_horas(texto):
    partes = texto if isinstance(texto, list) else str(texto or "").split(",")
    horas = []
    for h in partes:
        h = str(h).strip()
        if not h:
            continue
        try:
            horas.append(datetime.strptime(h, "%H:%M").strftime("%H:%M"))
        except ValueError:
            raise ValueError(f"'{h}' no es una hora válida (usa el formato 12:30).")
    if not horas:
        raise ValueError("Pon al menos una hora de recojo.")
    return sorted(set(horas))


def guardar_plato(cid, original, plato, precio, stock):
    nombre = limpiar_texto(plato, 40)
    if not nombre:
        raise ValueError("Escribe el nombre del plato.")
    try:
        precio = round(float(str(precio).replace(",", ".").strip()), 2)
    except ValueError:
        raise ValueError("El precio debe ser un número (ej. 8.50).")
    if not 0 <= precio <= 999:
        raise ValueError("El precio debe estar entre 0 y 999.")
    stock = entero(stock, "Stock", 0, 9999)
    with LOCK:
        datos = cargar()
        menu = datos["cafetines"][cid]["menu"]
        if any(m["plato"] != original and m["plato"].lower() == nombre.lower() for m in menu):
            raise ValueError("Ya existe un plato con ese nombre.")
        if original:
            actual = next((m for m in menu if m["plato"] == original), None)
            if actual is None:
                raise ValueError("Ese plato ya no existe.")
            actual.update(plato=nombre, precio=precio, stock=stock)
        else:
            menu.append({"plato": nombre, "precio": precio, "stock": stock})
        guardar(datos)


def quitar_plato(cid, nombre):
    with LOCK:
        datos = cargar()
        menu = datos["cafetines"][cid]["menu"]
        antes = len(menu)
        menu[:] = [m for m in menu if m["plato"] != nombre]
        if len(menu) == antes:
            raise ValueError("Ese plato ya no existe.")
        guardar(datos)


def nombre_libre(datos, nombre, excepto=None):
    return not any(k != excepto and v["nombre"].lower() == nombre.lower() for k, v in datos["cafetines"].items())


def guardar_ajustes(cid, cuerpo, token_actual):
    nombre = limpiar_texto(cuerpo.get("nombre"), 40)
    if len(nombre) < 2:
        raise ValueError("Escribe un nombre de 2 a 40 caracteres.")
    cupo = entero(cuerpo.get("cupo_por_hora"), "Reservas por hora", 1, 500)
    horas = parsear_horas(cuerpo.get("horas"))
    horario = limpiar_texto(cuerpo.get("horario"), 30)
    emoji = limpiar_texto(cuerpo.get("emoji"), 4)
    instr = cuerpo.get("instrucciones_pago") if isinstance(cuerpo.get("instrucciones_pago"), dict) else {}
    instr = {m: limpiar_texto(instr.get(m), 200) for m in METODOS_PAGO if limpiar_texto(instr.get(m), 200)}
    pin_nuevo = str(cuerpo.get("pin") or "").strip()
    if pin_nuevo and len(pin_nuevo) < 4:
        raise ValueError("El PIN nuevo debe tener al menos 4 caracteres.")
    with LOCK:
        datos = cargar()
        if not nombre_libre(datos, nombre, cid):
            raise ValueError("Ya existe otro cafetín con ese nombre.")
        c = datos["cafetines"][cid]
        c.update(nombre=nombre, cupo_por_hora=cupo, horas=horas, horario=horario or c.get("horario", ""),
                 instrucciones_pago=instr)
        if emoji:
            c["emoji"] = emoji
        if pin_nuevo:
            c["pin"] = pin_nuevo
            for t in [t for t, (k, _) in SESIONES.items() if k == cid and t != token_actual]:
                SESIONES.pop(t, None)   # las demás sesiones deben ingresar con el PIN nuevo
        guardar(datos)


def crear_cafetin(cuerpo):
    nombre = limpiar_texto(cuerpo.get("nombre"), 40)
    if len(nombre) < 2:
        raise ValueError("Escribe un nombre de 2 a 40 caracteres.")
    tipo = cuerpo.get("tipo")
    if tipo not in ("universidad", "externo"):
        raise ValueError("Elige si es un cafetín de la universidad o exterior.")
    horas = parsear_horas(cuerpo.get("horas"))
    cupo = entero(cuerpo.get("cupo_por_hora"), "Reservas por hora", 1, 500)
    pin = str(cuerpo.get("pin") or "").strip()
    if len(pin) < 4:
        raise ValueError("El PIN debe tener al menos 4 caracteres.")
    with LOCK:
        datos = cargar()
        if len(datos["cafetines"]) >= 30:
            raise ValueError("Se alcanzó el máximo de cafetines.")
        if not nombre_libre(datos, nombre):
            raise ValueError("Ya existe un cafetín con ese nombre.")
        base = re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", nombre.lower()).encode("ascii", "ignore").decode()) or "cafetin"
        cid, n = base, 2
        while cid in datos["cafetines"]:
            cid, n = f"{base}{n}", n + 1
        datos["cafetines"][cid] = {"nombre": nombre, "tipo": tipo, "emoji": limpiar_texto(cuerpo.get("emoji"), 4) or "\U0001F37D",
                                   "horario": limpiar_texto(cuerpo.get("horario"), 30) or "11:30 - 15:00", "pin": pin,
                                   "cupo_por_hora": cupo, "horas": horas, "menu": [], "qr_pago": {}, "instrucciones_pago": {}}
        guardar(datos)
    return cid


# ------------------------------------------------------------------ QR de cada cafetin
def detectar_imagen(b):
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if b[:3] == b"\xff\xd8\xff":
        return "jpg"
    if b[:4] == b"GIF8":
        return "gif"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "webp"
    return None


def guardar_qr(cid, metodo, imagen_b64, titular, numero):
    if metodo not in METODOS_PAGO:
        raise ValueError("Método de pago no válido.")
    titular = limpiar_texto(titular, 60)
    numero = re.sub(r"\s", "", str(numero or ""))
    if numero and re.fullmatch(r"[0-9]{9}", numero) is None:
        raise ValueError("El número de celular debe tener 9 dígitos.")
    with LOCK:
        datos = cargar()
        c = datos["cafetines"][cid]
        qr = c.setdefault("qr_pago", {})
        actual = qr.get(metodo)
        if imagen_b64:
            try:
                crudo = base64.b64decode(str(imagen_b64).split(",", 1)[-1], validate=True)
            except Exception:
                raise ValueError("No se pudo leer la imagen.")
            if len(crudo) > 3_000_000:
                raise ValueError("La imagen es muy pesada (máximo 3 MB).")
            ext = detectar_imagen(crudo)
            if ext is None:
                raise ValueError("Sube una imagen PNG, JPG, GIF o WEBP.")
            os.makedirs(CARPETA_QR, exist_ok=True)
            nombre = f"{cid}_{metodo.lower()}.{ext}"
            with open(ruta_qr(nombre), "wb") as f:
                f.write(crudo)
            if actual and actual["archivo"] != nombre and os.path.exists(ruta_qr(actual["archivo"])):
                os.remove(ruta_qr(actual["archivo"]))
            qr[metodo] = {"archivo": nombre, "titular": titular, "numero": numero}
        elif actual:
            actual["titular"], actual["numero"] = titular, numero
        else:
            raise ValueError("Sube primero la imagen del QR.")
        guardar(datos)


def quitar_qr(cid, metodo):
    with LOCK:
        datos = cargar()
        info = datos["cafetines"][cid].get("qr_pago", {}).pop(metodo, None)
        if info and os.path.exists(ruta_qr(info["archivo"])):
            os.remove(ruta_qr(info["archivo"]))
        guardar(datos)


def url_qr(info):
    try:
        v = int(os.path.getmtime(ruta_qr(info["archivo"])))
    except OSError:
        v = 0
    return f"/qr/{info['archivo']}?v={v}"


# ------------------------------------------------------------------ VISTAS (lo que ve el navegador)
def vista_cafetin_resumen(datos, cid, c):
    prom, cant = promedio(datos, cid)
    disp = [p for p in c["menu"] if p["stock"] > 0]
    return {"id": cid, "nombre": c["nombre"], "tipo": c["tipo"], "emoji": c.get("emoji", ""),
            "horario": c.get("horario", ""), "promedio": round(prom, 1), "n_opiniones": cant,
            "cupos_libres": cupos_libres(datos, cid), "platos_disponibles": len(disp),
            "precio_min": min((p["precio"] for p in disp), default=None),
            "acepta_pagos": bool(metodos_de_pago(c)), "platos": [p["plato"] for p in c["menu"]]}


def vista_detalle(datos, cid):
    c = datos["cafetines"][cid]
    horas = []
    for h in c["horas"]:
        if hora_pasada(h):
            horas.append({"hora": h, "libres": 0, "estado": "paso"})
        else:
            libres = max(c["cupo_por_hora"] - ocupados(datos, cid, h), 0)
            horas.append({"hora": h, "libres": libres, "estado": "ok" if libres else "lleno"})
    metodos = [{"metodo": m, "titular": c["qr_pago"][m].get("titular", ""), "numero": c["qr_pago"][m].get("numero", ""),
                "qr": url_qr(c["qr_pago"][m]), "instrucciones": c.get("instrucciones_pago", {}).get(m, "")}
               for m in metodos_de_pago(c)]
    ops = sorted([o for o in datos["opiniones"] if o["cafetin"] == cid], key=lambda o: o["fecha"], reverse=True)
    return dict(vista_cafetin_resumen(datos, cid, c), cupo_por_hora=c["cupo_por_hora"],
                menu=[{"plato": p["plato"], "precio": p["precio"], "stock": p["stock"]} for p in c["menu"]],
                horas=horas, metodos=metodos, opiniones=ops)


def vista_pedidos(datos, codigo):
    salida = []
    for r in sorted([x for x in datos["reservas"] if x.get("codigo") == codigo], key=lambda x: -x["id"]):
        caf = datos["cafetines"].get(r["cafetin"], {})
        pagos = [{"metodo": p.get("metodo"), "monto": p.get("monto"), "estado": p.get("estado"),
                  "referencia": p.get("referencia", "")} for p in datos["pagos"] if p.get("reserva_id") == r["id"]]
        salida.append({"id": r["id"], "codigo_compra": r.get("codigo_compra") or f"UA-{r['id']:04d}",
                       "plato": r["plato"], "hora": r["hora"], "fecha": r["fecha"], "estado": r["estado"],
                       "monto": r.get("monto"), "cafetin": r["cafetin"], "cafetin_nombre": caf.get("nombre", "Cafetín"),
                       "emoji": caf.get("emoji", ""), "pagos": pagos})
    return salida


def vista_panel(datos, cid):
    c = datos["cafetines"][cid]
    propias = {r["id"]: r for r in datos["reservas"] if r["cafetin"] == cid}
    pagos = [p for p in datos["pagos"] if p.get("reserva_id") in propias]
    de_reserva = {}
    for p in sorted(pagos, key=lambda p: p.get("id", 0)):
        if p.get("estado") != "Rechazado" or p["reserva_id"] not in de_reserva:
            de_reserva[p["reserva_id"]] = p
    hoy_res = sorted([r for r in propias.values() if r["fecha"] == hoy()], key=lambda r: (r["hora"], r["id"]))
    reservas = []
    for r in hoy_res:
        p = de_reserva.get(r["id"])
        reservas.append(dict(r, codigo_compra=r.get("codigo_compra") or f"UA-{r['id']:04d}",
                             pago=({k: p.get(k) for k in ("id", "metodo", "estado", "referencia", "monto")} if p else None)))
    lista_pagos = []
    for p in sorted(pagos, key=lambda p: -p.get("id", 0))[:100]:
        r = propias[p["reserva_id"]]
        lista_pagos.append({"id": p["id"], "metodo": p.get("metodo"), "monto": p.get("monto"), "estado": p.get("estado"),
                            "referencia": p.get("referencia", ""), "fecha_hora": p.get("fecha_hora", ""),
                            "alumno": r["alumno"], "codigo": r["codigo"], "plato": r["plato"], "hora": r["hora"],
                            "fecha": r["fecha"], "codigo_compra": r.get("codigo_compra") or f"UA-{r['id']:04d}"})
    qr = {}
    for m in METODOS_PAGO:
        info = c.get("qr_pago", {}).get(m)
        activo = m in metodos_de_pago(c)
        qr[m] = {"qr": url_qr(info) if activo else None, "titular": (info or {}).get("titular", ""),
                 "numero": (info or {}).get("numero", ""), "cargado": activo}
    prom, cant = promedio(datos, cid)
    ops = sorted([o for o in datos["opiniones"] if o["cafetin"] == cid], key=lambda o: o["fecha"], reverse=True)
    return {"cafetin": {"id": cid, "nombre": c["nombre"], "emoji": c.get("emoji", ""), "tipo": c["tipo"],
                        "horario": c.get("horario", ""), "cupo_por_hora": c["cupo_por_hora"], "horas": c["horas"],
                        "instrucciones_pago": c.get("instrucciones_pago", {})},
            "opiniones": ops, "promedio": round(prom, 1), "n_opiniones": cant,
            "hoy": hoy(), "reservas": reservas, "pagos": lista_pagos, "qr": qr, "menu": c["menu"],
            "resumen": resumen_del_dia(datos, cid)}


# ------------------------------------------------------------------ SESIONES de los cafetines
SESIONES = {}    # token -> (id del cafetin, expira)
INTENTOS = {}    # id del cafetin -> (fallos seguidos, bloqueado hasta)


def iniciar_sesion(cid, pin):
    ahora = time.time()
    fallos, hasta = INTENTOS.get(cid, (0, 0))
    if hasta > ahora:
        raise ValueError(f"Demasiados intentos. Espera {int(hasta - ahora) + 1} segundos.")
    datos = cargar()
    c = datos["cafetines"].get(cid)
    if c is None or not secrets.compare_digest(str(pin or ""), str(c["pin"])):
        fallos += 1
        INTENTOS[cid] = (fallos, ahora + 30 if fallos >= 5 else 0)
        raise ValueError("PIN incorrecto.")
    INTENTOS.pop(cid, None)
    return crear_sesion(cid)


def crear_sesion(cid):
    token = secrets.token_urlsafe(24)
    SESIONES[token] = (cid, time.time() + 12 * 3600)
    return token


# ------------------------------------------------------------------ RUTAS
def r_cafetines(h, m, q, cuerpo):
    datos = cargar()
    return [vista_cafetin_resumen(datos, cid, c) for cid, c in datos["cafetines"].items()]


def r_detalle(h, m, q, cuerpo):
    datos = cargar()
    if m.group(1) not in datos["cafetines"]:
        raise ValueError("Ese cafetín no existe.")
    return vista_detalle(datos, m.group(1))


def r_pedidos(h, m, q, cuerpo):
    codigo = (q.get("codigo") or [""])[0]
    if not codigo_valido(codigo):
        raise ValueError("Código de alumno no válido.")
    return vista_pedidos(cargar(), codigo)


def r_precheck(h, m, q, cuerpo):
    codigo = str(cuerpo.get("codigo", ""))
    if not codigo_valido(codigo):
        raise ValueError("El código debe tener exactamente 10 dígitos numéricos (0-9).")
    err = comprobar_disponibilidad(cargar(), str(cuerpo.get("cafetin", "")), str(cuerpo.get("plato", "")),
                                   str(cuerpo.get("hora", "")), codigo)
    if err:
        raise ValueError(err)
    return {"ok": True}


def r_reservar(h, m, q, cuerpo):
    compra = hacer_reserva(str(cuerpo.get("cafetin", "")), str(cuerpo.get("plato", "")), str(cuerpo.get("hora", "")),
                           cuerpo.get("nombre", ""), str(cuerpo.get("codigo", "")), str(cuerpo.get("metodo", "")),
                           cuerpo.get("operacion", ""))
    return {"ok": True, "compra": compra}


def r_opinion(h, m, q, cuerpo):
    nombre, texto = limpiar_texto(cuerpo.get("alumno"), 40), limpiar_texto(cuerpo.get("texto"), 300)
    try:
        estrellas = int(cuerpo.get("estrellas"))
    except (TypeError, ValueError):
        estrellas = 0
    if len(nombre) < 2 or len(texto) < 3 or not 1 <= estrellas <= 5:
        raise ValueError("Escribe tu nombre, un comentario y elige de 1 a 5 estrellas.")
    with LOCK:
        datos = cargar()
        cid = str(cuerpo.get("cafetin", ""))
        if cid not in datos["cafetines"]:
            raise ValueError("Ese cafetín no existe.")
        datos["opiniones"].append({"cafetin": cid, "alumno": nombre, "estrellas": estrellas,
                                   "fecha": hoy(), "texto": texto})
        guardar(datos)
    return {"ok": True}


def r_login(h, m, q, cuerpo):
    token = iniciar_sesion(str(cuerpo.get("cafetin", "")), cuerpo.get("pin", ""))
    return {"ok": True, "token": token}


def r_panel(h, m, q, cuerpo, cid):
    return vista_panel(cargar(), cid)


def r_listo(h, m, q, cuerpo, cid):
    marcar_listo(cid, int(cuerpo.get("id", 0)))
    return {"ok": True}


def r_entregar(h, m, q, cuerpo, cid):
    try:
        entregar(cid, int(cuerpo.get("id", 0)), bool(cuerpo.get("forzar")))
    except PagoPendiente:
        return {"ok": False, "pago_pendiente": True,
                "error": "El pago de este pedido aún no está confirmado (pestaña Pagos)."}
    return {"ok": True}


def r_pago(h, m, q, cuerpo, cid):
    verificar_pago(cid, int(cuerpo.get("id", 0)), str(cuerpo.get("estado", "")))
    return {"ok": True}


def r_qr_subir(h, m, q, cuerpo, cid):
    guardar_qr(cid, str(cuerpo.get("metodo", "")), cuerpo.get("imagen"), cuerpo.get("titular"), cuerpo.get("numero"))
    return {"ok": True}


def r_qr_quitar(h, m, q, cuerpo, cid):
    metodo = str(cuerpo.get("metodo", ""))
    if metodo not in METODOS_PAGO:
        raise ValueError("Método de pago no válido.")
    quitar_qr(cid, metodo)
    return {"ok": True}


# (patron, funcion, requiere_sesion_de_cafetin)
GET = [(r"^/api/cafetines$", r_cafetines, False), (r"^/api/cafetines/([a-z0-9_]+)$", r_detalle, False),
       (r"^/api/pedidos$", r_pedidos, False), (r"^/api/cafetin/panel$", r_panel, True)]
POST = [(r"^/api/precheck$", r_precheck, False), (r"^/api/reservar$", r_reservar, False),
        (r"^/api/opinion$", r_opinion, False), (r"^/api/cafetin/login$", r_login, False),
        (r"^/api/cafetin/listo$", r_listo, True), (r"^/api/cafetin/entregar$", r_entregar, True),
        (r"^/api/cafetin/pago$", r_pago, True), (r"^/api/cafetin/qr$", r_qr_subir, True),
        (r"^/api/cafetin/qr/quitar$", r_qr_quitar, True)]


def token_de(h):
    return h.headers.get("Authorization", "").replace("Bearer ", "", 1).strip()


def r_plato(h, m, q, cuerpo, cid):
    guardar_plato(cid, str(cuerpo.get("original") or ""), cuerpo.get("plato"), cuerpo.get("precio"), cuerpo.get("stock"))
    return {"ok": True}


def r_plato_quitar(h, m, q, cuerpo, cid):
    quitar_plato(cid, str(cuerpo.get("plato", "")))
    return {"ok": True}


def r_ajustes(h, m, q, cuerpo, cid):
    guardar_ajustes(cid, cuerpo, token_de(h))
    return {"ok": True}


def r_nuevo(h, m, q, cuerpo):
    return {"ok": True, "token": crear_sesion(crear_cafetin(cuerpo))}


POST += [(r"^/api/cafetin/plato$", r_plato, True), (r"^/api/cafetin/plato/quitar$", r_plato_quitar, True),
         (r"^/api/cafetin/ajustes$", r_ajustes, True), (r"^/api/cafetin/nuevo$", r_nuevo, False)]

TIPOS = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
         ".webmanifest": "application/manifest+json", ".png": "image/png", ".jpg": "image/jpeg",
         ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon",
         ".apk": "application/vnd.android.package-archive"}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "TICAVI"

    def log_message(self, formato, *args):
        pass  # sin ruido en la consola

    def enviar(self, codigo, cuerpo, tipo, cache="no-cache"):
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(cuerpo)

    def enviar_json(self, obj, codigo=200):
        self.enviar(codigo, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", "no-store")

    def cafetin_de_sesion(self):
        token = self.headers.get("Authorization", "").replace("Bearer ", "", 1).strip()
        s = SESIONES.get(token)
        if not s or s[1] < time.time():
            SESIONES.pop(token, None)
            return None
        return s[0]

    def despachar(self, rutas, cuerpo, consulta):
        ruta = urlparse(self.path).path
        for patron, funcion, protegida in rutas:
            m = re.match(patron, ruta)
            if not m:
                continue
            try:
                if protegida:
                    cid = self.cafetin_de_sesion()
                    if cid is None:
                        return self.enviar_json({"error": "Sesión vencida. Ingresa de nuevo.", "sesion": False}, 401)
                    resultado = funcion(self, m, consulta, cuerpo, cid)
                else:
                    resultado = funcion(self, m, consulta, cuerpo)
                return self.enviar_json(resultado)
            except ValueError as e:
                return self.enviar_json({"ok": False, "error": str(e)}, 400)
            except Exception:
                traceback.print_exc()
                return self.enviar_json({"ok": False, "error": "Error interno del servidor."}, 500)
        return self.enviar_json({"error": "No encontrado"}, 404)

    def do_GET(self):
        url = urlparse(self.path)
        if url.path.startswith("/api/"):
            return self.despachar(GET, {}, parse_qs(url.query))
        if url.path.startswith("/qr/"):
            return self.servir_archivo(CARPETA_QR, unquote(url.path[4:]), solo=r"[a-z0-9_]+\.(png|jpg|gif|webp)")
        nombre = {"/": "inicio.html", "/alumno": "index.html", "/cafetin": "cafetin.html"}.get(url.path, unquote(url.path).lstrip("/"))
        return self.servir_archivo(CARPETA_WEB, nombre)

    do_HEAD = do_GET

    def servir_archivo(self, carpeta, nombre, solo=None):
        if solo and not re.fullmatch(solo, nombre):
            return self.enviar(404, b"No encontrado", "text/plain; charset=utf-8")
        ruta = os.path.normpath(os.path.join(carpeta, nombre))
        if not ruta.startswith(os.path.normpath(carpeta) + os.sep) or not os.path.isfile(ruta):
            return self.enviar(404, b"No encontrado", "text/plain; charset=utf-8")
        with open(ruta, "rb") as f:
            datos = f.read()
        tipo = TIPOS.get(os.path.splitext(ruta)[1].lower()) or mimetypes.guess_type(ruta)[0] or "application/octet-stream"
        return self.enviar(200, datos, tipo)

    def do_POST(self):
        try:
            largo = int(self.headers.get("Content-Length", 0))
        except ValueError:
            largo = 0
        if largo > MAX_CUERPO:
            return self.enviar_json({"ok": False, "error": "Archivo demasiado grande."}, 413)
        try:
            cuerpo = json.loads(self.rfile.read(largo) or b"{}")
            if not isinstance(cuerpo, dict):
                raise ValueError
        except ValueError:
            return self.enviar_json({"ok": False, "error": "Datos no válidos."}, 400)
        return self.despachar(POST, cuerpo, {})


# ------------------------------------------------------------------ ARRANQUE
def direcciones_locales():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))   # no envía nada: solo averigua la IP de la red activa
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    return sorted(i for i in ips if not i.startswith("127."))


def main():
    cargar()
    os.makedirs(CARPETA_QR, exist_ok=True)
    servidor = None
    for puerto in range(PUERTO, PUERTO + (1 if EN_NUBE else 10)):
        try:
            servidor = ThreadingHTTPServer(("0.0.0.0", puerto), Handler)
            break
        except OSError:
            continue
    if servidor is None:
        print("No se pudo abrir ningún puerto (8000-8009). Cierra otros programas e inténtalo de nuevo.")
        return
    servidor.daemon_threads = True
    if EN_NUBE:
        print(f"TICAVI en marcha en el puerto {puerto} (modo nube). Datos en: {CARPETA_DATOS}", flush=True)
        try:
            servidor.serve_forever()
        except KeyboardInterrupt:
            pass
        return
    print("=" * 62)
    print("  TICAVI WEB - Almuerzos UA  (servidor en marcha)")
    print("=" * 62)
    print(f"  En esta PC       :  http://localhost:{puerto}/")
    print(f"  Panel del cafetin:  http://localhost:{puerto}/cafetin")
    for ip in direcciones_locales():
        print(f"  En los celulares :  http://{ip}:{puerto}/      (misma red Wi-Fi)")
    print("-" * 62)
    print("  Si Windows pregunta por el Firewall, pulsa 'Permitir acceso'.")
    print("  Para cerrar el servidor, cierra esta ventana o pulsa Ctrl+C.")
    print("=" * 62)
    if "--sin-navegador" not in sys.argv:
        threading.Timer(1.0, lambda: webbrowser.open(f"http://localhost:{puerto}/")).start()
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor detenido.")


if __name__ == "__main__":
    main()
