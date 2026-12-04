ARG APP_VERSION=development
ARG GIT_COMMIT=unknown
ARG BUILD_TIME=unknown

FROM node:22-alpine AS build

ARG APP_VERSION
ARG GIT_COMMIT
ARG BUILD_TIME

ENV VITE_APP_VERSION="${APP_VERSION}" \
    VITE_GIT_COMMIT="${GIT_COMMIT}" \
    VITE_BUILD_TIME="${BUILD_TIME}" \
    VITE_DEPLOYMENT_MODE="container"

WORKDIR /app

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend ./
RUN npm run build

FROM nginx:1.27-alpine

ARG APP_VERSION
ARG GIT_COMMIT
ARG BUILD_TIME

LABEL org.opencontainers.image.source="https://github.com/AlfredZhao/trustedKnowledge" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_COMMIT}" \
      org.opencontainers.image.created="${BUILD_TIME}"

COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

