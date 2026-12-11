# Stage 1: build the React app.
# Node 24 ships npm 11, which generated package-lock.json; npm 10 (Node 22)
# rejects the lock file over an optional peer dependency (yaml@2).
FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY public ./public
COPY src ./src
# "/" makes the app call the API on its own origin (/api/...), which nginx
# proxies to the Monolith. Override with --build-arg to call another host.
ARG REACT_APP_API_URL=/
ENV REACT_APP_API_URL=$REACT_APP_API_URL
# Meeting Insights are read through the GraphQL Service, proxied by nginx.
ARG REACT_APP_GRAPHQL_URL=/graphql
ENV REACT_APP_GRAPHQL_URL=$REACT_APP_GRAPHQL_URL
# AI features call the AI Service through nginx at /ai.
ARG REACT_APP_AI_URL=/ai
ENV REACT_APP_AI_URL=$REACT_APP_AI_URL
RUN npm run build

# Stage 2: serve the static build with nginx.
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/build /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=5s --retries=10 \
  CMD wget -q -O /dev/null http://127.0.0.1/health || exit 1
