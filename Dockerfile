# Optional. The default Sprite image works too; scripts/deploy-sprite.sh installs Node there.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY --from=build /app/dist ./dist
COPY server ./server
COPY src ./src
ENV HOST=0.0.0.0 PORT=8080
USER node
EXPOSE 8080
CMD ["node", "server/main.ts"]
