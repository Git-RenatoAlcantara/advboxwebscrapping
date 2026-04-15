module.exports = {
  apps: [
    {
      name: 'advbox-scraper',
      script: 'dist/index.js',
      interpreter: 'node',
      cwd: __dirname,

      // Reinicia automaticamente se o processo cair com erro
      autorestart: true,
      // Não reinicia se encerrar com código 0 (conclusão normal)
      stop_exit_codes: [0],
      // Máximo de reinícios antes de marcar como "errored"
      max_restarts: 5,
      // Espera 5 segundos entre reinícios
      restart_delay: 5000,

      // Variáveis de ambiente (carregadas do .env pelo dotenv)
      env: {
        NODE_ENV: 'production',
      },

      // Logs
      out_file: 'logs/out.log',
      error_file: 'logs/error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
    },
  ],
};
