FROM node:22-alpine
RUN apk add --no-cache openssl

EXPOSE 3000

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json* ./

RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# The app's public URL, needed at build time for React Router's action origin check
# (see react-router.config.ts). Pass with: docker build --build-arg SHOPIFY_APP_URL=https://...
ARG SHOPIFY_APP_URL
RUN npm run build

CMD ["npm", "run", "docker-start"]
