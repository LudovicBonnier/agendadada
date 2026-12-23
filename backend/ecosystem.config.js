// Configuration PM2 pour l'agenda familial en production
module.exports = {
  apps: [{
    name: 'agendadada',
    script: './server.js',
    cwd: '/var/www/agendadada/backend',
    env: {
      NODE_ENV: 'production',
      PORT: 3000
    },
    instances: 1,
    autorestart: true,
    max_memory_restart: '200M',
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    out_file: '/var/log/agendadada/out.log',
    error_file: '/var/log/agendadada/err.log'
  }]
};
