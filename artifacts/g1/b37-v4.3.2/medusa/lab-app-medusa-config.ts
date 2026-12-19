// AUTERRA G1 isolated runtime probe only: Medusa 2.25.0 with external Redis-compatible infrastructure.
// The dependencies are resolved from the repository node_modules through the temporary junction created by the test.
import { defineConfig } from '@medusajs/framework/utils'

const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:56379'

export default defineConfig({
  admin: { disable: true },
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    http: {
      storeCors: 'http://127.0.0.1:3000',
      adminCors: 'http://127.0.0.1:7000',
      authCors: 'http://127.0.0.1:7000',
      jwtSecret: process.env.JWT_SECRET || 'auterra-g1-redis-lab-jwt-secret-not-production',
      cookieSecret: process.env.COOKIE_SECRET || 'auterra-g1-redis-lab-cookie-secret-not-production'
    }
  },
  modules: [
    { resolve: '@medusajs/medusa/cache-redis', options: { redisUrl } },
    { resolve: '@medusajs/medusa/event-bus-redis', options: { redisUrl } },
    { resolve: '@medusajs/medusa/workflow-engine-redis', options: { redis: { redisUrl } } },
    {
      resolve: '@medusajs/medusa/locking',
      options: { providers: [{ id: 'locking-redis', resolve: '@medusajs/medusa/locking-redis', options: { redisUrl } }] }
    }
  ]
})
