# Local-only Keycloak for AUTERRA customer identity.
# Start with `npm run auth:start`; stop with `npm run auth:stop`.
# Secrets are generated into data/keycloak.env and data/keycloak-realm.json, which git ignores.
#
# Realm: auterra
#   - public PKCE client `auterra-storefront` -> http://127.0.0.1:3000
#   - confidential service client `auterra-backend` with manage-users / view-users
#   - realm role `customer`, default role for every account
#
# This stack is development infrastructure. It uses `start-dev`, plain HTTP and no SMTP,
# so it must not be exposed beyond the loopback interface or used as production identity.
