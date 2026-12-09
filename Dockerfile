# One file, three images: docker build --target api|worker|web
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/ai/package.json packages/ai/
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS api
WORKDIR /app
COPY --from=build /app/apps/api/dist/main.js ./main.js
USER node
EXPOSE 8080
CMD ["node", "main.js"]

FROM node:22-alpine AS worker
WORKDIR /app
COPY --from=build /app/apps/worker/dist/main.js ./main.js
USER node
CMD ["node", "main.js"]

FROM node:22-alpine AS migrate
WORKDIR /app
COPY --from=build /app /app
CMD ["npm", "run", "db:migrate"]

FROM nginx:1.29-alpine AS web
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
