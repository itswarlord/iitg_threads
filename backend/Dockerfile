FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/
RUN npm install

COPY tsconfig.base.json ./
COPY shared ./shared
COPY backend ./backend

EXPOSE 5000

CMD ["npm", "--workspace", "backend", "run", "dev"]
