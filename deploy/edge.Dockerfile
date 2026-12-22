FROM nginx:alpine
COPY deploy/nginx.prod.conf /tmp/aitp.conf
# TLS is terminated by the host's Caddy instance. Trust only the bridge gateway.
RUN sed -e '/^server {$/,$d' /tmp/aitp.conf > /etc/nginx/conf.d/default.conf \
 && printf '%s\n' 'server {' '    listen 80;' '    set_real_ip_from 172.30.48.1;' '    real_ip_header X-Forwarded-For;' >> /etc/nginx/conf.d/default.conf \
 && sed -n '/^    root \/usr\/share\/nginx\/html;/,$p' /tmp/aitp.conf | sed 's/X-Forwarded-Proto $scheme/X-Forwarded-Proto https/' >> /etc/nginx/conf.d/default.conf
COPY frontend/dist/ /usr/share/nginx/html/
COPY eval/devflow/devflow-report.html /usr/share/nginx/html/assets/devflow-report.html
