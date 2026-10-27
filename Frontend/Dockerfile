FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_API_URL=""
ARG VITE_BASEMAP_URL=""
ARG VITE_MAPBOX_ACCESS_TOKEN=""
ENV VITE_API_URL=$VITE_API_URL VITE_BASEMAP_URL=$VITE_BASEMAP_URL VITE_MAPBOX_ACCESS_TOKEN=$VITE_MAPBOX_ACCESS_TOKEN
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
