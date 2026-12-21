function clean(value) {
  return String(value || '').trim();
}

function requireEnv(name) {
  const value = clean(process.env[name]);
  if (!value) {
    throw new Error(`${name} is required. Check your .env file.`);
  }
  return value;
}

function validateDatabaseName(dbName) {
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) {
    throw new Error('DB_NAME must contain only letters, numbers, and underscores.');
  }
  return dbName;
}

function getDatabaseConfig({ includeDatabase = true } = {}) {
  const dbName = validateDatabaseName(requireEnv('DB_NAME'));
  const config = {
    host: clean(process.env.DB_HOST) || 'localhost',
    user: requireEnv('DB_USER'),
    password: process.env.DB_PASSWORD || '',
    port: Number(clean(process.env.DB_PORT) || '3306'),
    multipleStatements: true,
    ...((process.env.VERCEL || process.env.DB_SSL === "true") ? {ssl: {rejectUnauthorized: true}} : {})
  };

  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error('DB_PORT must be a valid port number.');
  }

  if (includeDatabase) config.database = dbName;
  return { config, dbName };
}

function quoteIdentifier(identifier) {
  validateDatabaseName(identifier);
  return `\`${identifier}\``;
}

module.exports = {
  getDatabaseConfig,
  quoteIdentifier,
  validateDatabaseName
};
