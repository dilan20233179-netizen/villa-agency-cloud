# Small official Node.js image
FROM node:24-alpine
# Apply the latest Alpine security patches to the base image
RUN apk upgrade --no-cache
WORKDIR /app
# Install dependencies first so Docker can cache this layer
COPY package.json ./
# Install only production dependencies, then remove npm itself (not needed at runtime -> smaller attack surface)
RUN npm install --omit=dev && npm cache clean --force \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY index.js ./
# Run as the non-root "node" user (security best practice)
USER node
EXPOSE 3002
CMD ["node", "index.js"]
