# ─── Shiyos Media Backend — Docker Image ────────────────────────────────────────
# Base: Node.js 20 on Debian Bookworm (has apt, python3, pip)
FROM node:20-bookworm-slim

# Install system dependencies: Python, pip, ffmpeg, curl
RUN apt-get update && apt-get install -y \
    python3 \
    python3-pip \
    ffmpeg \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Install yt-dlp via pip (latest stable)
RUN pip3 install yt-dlp --break-system-packages

# Verify installs
RUN yt-dlp --version && ffmpeg -version | head -1

# Set working directory
WORKDIR /app

# Copy package files first (better layer caching)
COPY package*.json ./

# Install Node dependencies (production only)
RUN npm install --omit=dev

# Copy backend source code
COPY . .

# Expose port
EXPOSE 3001

# Start the server
CMD ["node", "server.js"]
