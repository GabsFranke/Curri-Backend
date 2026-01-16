// Jest setup file to configure test environment
process.env.NODE_ENV = 'test';

// Set default test DATABASE_URL if not provided
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test_db';
}
