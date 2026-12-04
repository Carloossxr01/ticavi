FROM python:3.12-slim
WORKDIR /app
COPY servidor.py .
COPY web ./web
# Carpeta donde se guardan datos.json y los QR (en la nube se monta un disco persistente aqui)
# TZ=PET5 = hora de Peru (UTC-5). Sin esto la nube usaria hora UTC y las reservas saldrian 5 horas adelantadas
ENV TICAVI_DATOS=/datos PYTHONUNBUFFERED=1 TZ=PET5
RUN mkdir -p /datos
EXPOSE 8000
CMD ["python", "servidor.py", "--sin-navegador"]
