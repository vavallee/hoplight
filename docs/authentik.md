# Authentik setup

HopLight supports two ways to sign in through Authentik. Use **OIDC** unless you already front everything with Authentik's forward-auth outpost.

## Option A: OIDC (recommended)

1. **Applications → Providers → Create → OAuth2/OpenID Provider**
   - Name: `hoplight`
   - Authorization flow: your default (explicit or implicit consent)
   - Client type: **Confidential**
   - Redirect URIs: `https://hoplight.example.com/auth/oidc/callback` (strict). This must be `HOPLIGHT_BASE_URL` + `/auth/oidc/callback`.
   - Signing key: any certificate (RS256)
   - Scopes: keep `openid`, `email`, `profile`. Authentik's default `profile` mapping already includes `groups`.
   - Subject mode: *Based on the User's hashed ID* (the default) is fine.
2. **Applications → Create**
   - Name `HopLight`, slug `hoplight`, provider `hoplight`.
   - Launch URL `https://hoplight.example.com/`.
3. **Directory → Groups**: create `hoplight-admins`, `hoplight-operators` and `hoplight-viewers`, and add users to them. Users in none of the groups are refused unless you set `HOPLIGHT_OIDC_DEFAULT_ROLE`.
4. Configure HopLight:

   ```env
   HOPLIGHT_BASE_URL=https://hoplight.example.com
   HOPLIGHT_AUTH_MODE=oidc            # or oidc+local to keep a break-glass local admin
   HOPLIGHT_OIDC_ISSUER=https://auth.example.com/application/o/hoplight/
   HOPLIGHT_OIDC_CLIENT_ID=<client id>
   HOPLIGHT_OIDC_CLIENT_SECRET=<client secret>
   HOPLIGHT_OIDC_ADMIN_GROUPS=hoplight-admins
   HOPLIGHT_OIDC_OPERATOR_GROUPS=hoplight-operators
   HOPLIGHT_OIDC_VIEWER_GROUPS=hoplight-viewers
   ```

   The issuer is the provider's *OpenID Configuration Issuer* shown in Authentik, including the trailing slash.

Signing out of HopLight also ends the Authentik session through the provider's end-session endpoint.

### Troubleshooting

| Symptom | Cause |
|---|---|
| "your account is not in a group mapped to a HopLight role" | The user is in none of the mapped groups and no default role is set. |
| "login session expired" / "login session invalid" / "state mismatch" | The login took longer than 10 minutes, or the browser dropped the cookie. Check that `HOPLIGHT_BASE_URL` matches the URL in the browser exactly (scheme and host). |
| "id_token verification failed" | Wrong issuer URL (include the trailing slash), or the clocks are skewed. |
| Redirect URI error in Authentik | The redirect URI does not exactly equal `HOPLIGHT_BASE_URL/auth/oidc/callback`. |
| Groups missing | Your `profile` scope mapping was customised. Add a `groups` claim, or set `HOPLIGHT_OIDC_GROUPS_CLAIM`. |

## Option B: forward auth (proxy mode)

If an Authentik proxy outpost already protects the host (for example Traefik `forwardAuth` or nginx `auth_request`):

```env
HOPLIGHT_AUTH_MODE=proxy
HOPLIGHT_TRUSTED_PROXIES=<proxy-cidr>    # the proxy/ingress address range, nothing wider
HOPLIGHT_OIDC_ADMIN_GROUPS=hoplight-admins
HOPLIGHT_OIDC_OPERATOR_GROUPS=hoplight-operators
HOPLIGHT_OIDC_VIEWER_GROUPS=hoplight-viewers
```

HopLight reads `X-authentik-username`, `X-authentik-groups` (pipe-separated), `X-authentik-email` and `X-authentik-name`. It ignores these headers from any peer outside `HOPLIGHT_TRUSTED_PROXIES`. Make sure nothing else can reach the HopLight port directly, for example with a NetworkPolicy. Clients that call the API with personal API tokens need the proxy to let `Authorization: Bearer` requests through to `/api/`.
