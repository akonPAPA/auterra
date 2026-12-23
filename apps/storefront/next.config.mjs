// Keep browser requests same-origin; only the server reaches the private commerce service.
const canonical = new URL((process.env.STOREFRONT_ORIGIN || 'http://127.0.0.1:3000').split(',')[0].trim());
const escapedHostname = canonical.hostname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const config = {
  poweredByHeader: false,
  // Session cookies, the OIDC redirect URI and the mutation origin check are bound to one origin,
  // so a host alias such as localhost would render pages but fail every sign-in and form submit.
  async redirects() {
    return [{
      source: '/:path((?!_next/).*)',
      missing: [{ type: 'host', value: escapedHostname }],
      destination: `${canonical.origin}/:path`,
      permanent: false,
    }];
  },
};
export default config;
