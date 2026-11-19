FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_API_URL=""
ARG VITE_APP_URL=""
# "/site/" on the cloud server, where the landing page shares one address with the app (Platform/deploy/cloud)
ARG VITE_BASE="/"
ENV VITE_API_URL=$VITE_API_URL VITE_APP_URL=$VITE_APP_URL
RUN npx tsc -b && npx vite build --base "$VITE_BASE"

FROM nginx:1.27-alpine
COPY --from=build /app/dist /usr/share/nginx/html
RUN printf 'server { listen 80; root /usr/share/nginx/html; location /assets/ { expires 1y; } location / { try_files $uri /index.html; } }' > /etc/nginx/conf.d/default.conf
EXPOSE 80
