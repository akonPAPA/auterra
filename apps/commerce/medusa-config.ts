// Keep Medusa as the commerce boundary; application-specific features live in a custom module.
import { defineConfig, loadEnv } from '@medusajs/framework/utils';
loadEnv(process.env.NODE_ENV || 'development', process.cwd());
export default defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    http: {
      storeCors: process.env.STORE_CORS || 'http://127.0.0.1:3000',
      adminCors: process.env.ADMIN_CORS || 'http://127.0.0.1:9000',
      authCors: process.env.AUTH_CORS || 'http://127.0.0.1:9000',
      jwtSecret: process.env.JWT_SECRET!, cookieSecret: process.env.COOKIE_SECRET!
    }
  },
  modules: [{ resolve: './src/modules/sales-request' }]
});
