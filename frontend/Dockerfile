# Current stable NGINX on Alpine, with the latest OS security patches applied
FROM nginx:stable-alpine
RUN apk upgrade --no-cache
COPY . /usr/share/nginx/html
EXPOSE 80
