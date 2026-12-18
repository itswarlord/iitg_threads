FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/
RUN npm install

COPY tsconfig.base.json ./
COPY shared ./shared
COPY frontend ./frontend

EXPOSE 5173

CMD ["npm", "--workspace", "frontend", "run", "dev", "--", "--host", "0.0.0.0"]
