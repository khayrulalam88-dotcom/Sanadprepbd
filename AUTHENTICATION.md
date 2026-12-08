# Authentication and Session Security

## Authentication model

Sanad Prep BD uses Firebase Authentication for identity, the Cloudflare Worker as the API trust boundary, D1 for application sessions, and restrictive Firestore Security Rules.

### Student sign-in

1. The client signs in with Firebase Email/Password.
2. New accounts must verify their email before the app initializes a student profile.
3. The client obtains a Firebase ID token from the Firebase SDK and sends it as `Authorization: Bearer <ID_TOKEN>`.
4. Authenticated API requests that require an application session also send `X-Session-Id`.
5. The Worker verifies the Firebase JWT signature and required claims before accepting the request.
6. D1 validates the application session, including ownership, active-session status, idle lifetime, and absolute lifetime.

### Owner Admin sign-in

1. The client uses Google sign-in.
2. The client asks the Worker endpoint `GET /api/admin/verify` to verify access.
3. The Worker requires the exact production Owner UID and email, verified email, and `google.com` provider.
4. The Worker, not the browser, makes the authorization decision. A client-side role or profile field cannot grant Owner Admin access.

The `/admins/{id}` Firestore collection is explicitly denied and is not an authority source.

## Firebase ID token verification

The Worker validates:

- JWT structure and `RS256` algorithm.
- Google Secure Token public key ID and signature.
- Firebase project audience (`aud`) and issuer (`iss`).
- UID consistency (`sub` and optional `user_id`).
- Expiration (`exp`), issued-at (`iat`), and a required, valid authentication time (`auth_time`).
- Verified email before authenticated API access.

Google's public signing keys are cached according to their cache headers. The Worker does not store a user's password and does not need a Firebase service-account private key to verify the JWT signature.

## Application sessions

The Worker issues a separate random application session ID after verifying the Firebase ID token. D1 stores the session and enforces one active application session per UID. A later login revokes the prior session. Logout revokes the current D1 session.

This security-hardening branch additionally:
- Uses only cryptographically secure randomness for session IDs (Web Crypto); there is no `Math.random` fallback.
- Requires a valid `auth_time` claim and rejects missing, malformed, future, or post-issuance authentication times.
- Revokes sessions after 30 days of inactivity or 90 days after creation.
- Fails closed when session timestamps are malformed or implausibly in the future.

## Firestore authorization

The checked-in `firestore.rules` has a default-deny catch-all. Student profile creation is constrained to the authenticated user's own UID, verified email, `student` role, and `free` subscription state. Owner-only data and answer keys remain restricted to the verified Owner account. The legacy `/admins` path is denied.

## Important operational note: Firebase token revocation

The Worker currently verifies Firebase ID-token signatures and JWT time claims locally. That does **not**, by itself, query Firebase Authentication to discover whether an administrator has disabled an account or revoked refresh tokens after the ID token was issued. A stolen, otherwise-valid ID token can remain usable until its normal expiration unless an additional revocation/account-status check is implemented.

Before claiming immediate Firebase token revocation support, add and test a server-side Firebase Authentication account-status/revocation lookup using a supported credential/configuration, with fail-closed behavior and carefully controlled caching. Do not put service-account private keys in the browser or commit secrets to Git.

## Production deployment checklist

1. Review and merge the security branch only after CI passes.
2. Confirm production Owner UID/email remain the intended values in Worker code and Firestore rules.
3. Confirm the production Worker uses `wrangler.production.jsonc` and the production D1 binding; never deploy staging rules/configuration to production.
4. Confirm `ALLOWED_ORIGIN` includes only the intended production site origins.
5. Deploy the production Worker and Firestore rules through the established production procedure.
6. Test student login, email verification, Owner Google login, rejected non-owner admin login, concurrent-login revocation, logout, and session expiry.
7. Verify that a student cannot write privileged profile fields or read raw answer-key collections.

## Files

- `src/lib/firebase.ts`: Firebase client initialization.
- `src/context/AppContext.tsx`: student and Owner sign-in flows.
- `src/lib/api.ts`: Firebase ID token and D1 session headers.
- `worker/firebaseAuth.ts`: Firebase JWT and Owner identity verification.
- `worker/index.ts`: API routing and application session creation.
- `worker/d1Store.ts`: D1 session validation and revocation.
- `worker/paymentsAndAdmin.ts`: server-side Owner verification endpoint.
- `firestore.rules`: Firestore access controls.
