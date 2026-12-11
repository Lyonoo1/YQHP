module.exports = {
  apps: [
    {
      name: 'yqhp',
      script: 'node_modules/.bin/tsx',
      args: 'server.ts',
      instances: 1, // 数据持久化在本地 SQLite WAL 双库（DATA_DIR/yqhp.db + analytics/analytics.db），必须单实例运行
      exec_mode: 'fork',
      env: {
        NODE_ENV: 'production',
        NODE_OPTIONS: '--disable-warning=ExperimentalWarning',
        PORT: 3108,
        BASE_PATH: '/yqhp',
      },
    },
  ],
};
