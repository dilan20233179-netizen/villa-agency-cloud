# Small official Node.js image
FROM node:20-alpine
WORKDIR /app
# Install dependencies first so Docker can cache this layer
COPY package.json ./
RUN npm install --omit=dev
COPY index.js ./
# Run as the non-root "node" user (security best practice)
USER node
EXPOSE 3002
CMD ["node", "index.js"]
