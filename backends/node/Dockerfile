FROM node:22-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY core ./core
COPY node ./node

ENV PORT=9000
ENV HOST=0.0.0.0
EXPOSE 9000

USER node
CMD ["node", "node/server.js"]
