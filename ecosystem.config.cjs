module.exports = {
  apps: [
    {
      name: "ira-whatsapp-worker",
      script: "node",
      args: "--import tsx src/worker/index.ts",
      cwd: __dirname,
      instances: 1, // CRITICAL (Anti-Ban): NEVER run >1 instance for the same WhatsApp account
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "350M",
      min_uptime: "15s",
      max_restarts: 15,
      restart_delay: 5000,
      env: {
        NODE_ENV: "production",
        PORT: 4000,
      },
    },
  ],
};
