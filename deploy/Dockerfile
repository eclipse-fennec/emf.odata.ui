# The standalone OData query app behind nginx — which is at the same time a
# TSM plugin repository: /bundles/ serves the bundles with CORS, so Gene and
# the XDP UI can load them straight from this container.
#
#   docker build -f deploy/Dockerfile -t emf.odata.ui .
#   docker run -p 8080:80 emf.odata.ui

FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json .npmrc ./
COPY app/package.json app/
COPY packages/odata.core/package.json packages/odata.core/
COPY packages/odata.query/package.json packages/odata.query/
COPY packages/odata.diagram/package.json packages/odata.diagram/
COPY packages/odata.gene/package.json packages/odata.gene/
COPY packages/odata.xdp/package.json packages/odata.xdp/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm test && npm run build

FROM nginx:alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/app/dist /usr/share/nginx/html
