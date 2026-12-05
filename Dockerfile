FROM python:3.12-slim
WORKDIR /app
COPY servidor.py .
COPY alumno.js cafetin.html cafetin.js comun.js estilos.css icon-192-maskable.png icon-192.png icon-512-maskable.png icon-512.png index.html inicio.html logo.png manifest-cafetin.webmanifest manifest.webmanifest sw.js ticavi.apk* ./web/
# Carpeta donde se guardan datos.json y los QR (en la nube se monta un disco persistente aqui)
# TZ=PET5 = hora de Peru (UTC-5). Sin esto la nube usaria hora UTC y las reservas saldrian 5 horas adelantadas
ENV TICAVI_DATOS=/datos PYTHONUNBUFFERED=1 TZ=PET5
RUN mkdir -p /datos
EXPOSE 8000
CMD ["python", "servidor.py", "--sin-navegador"]
