/** Plain-language definitions of token claims, keyed by claim name. */
export const GLOSSARY: Record<string, string> = {
  iss: 'The issuer: who created and signed this token. A verifier only trusts tokens from issuers it has been configured to accept.',
  sub: 'The subject: who the token is about. For a delegated token this is the person the work is done for, not the software doing it.',
  aud: 'The audience: the service this token is meant for. A service should reject tokens whose audience is not itself.',
  exp: 'Expiry time, in seconds since 1970. After this moment the token must be refused.',
  iat: 'Issued-at time, in seconds since 1970. It records when the issuer minted the token.',
  nbf: 'Not-before time, in seconds since 1970. Before this moment the token must be refused.',
  jti: 'A unique token identifier. It lets a verifier recognise a replayed token and lets logs point at one exact token.',
  scope:
    'The permissions the token grants, as a space-separated list or an array. Each hop can keep or shrink this list but never widen it.',
  act: 'The actor claim: who is acting on behalf of the subject. Nested act claims record a chain of delegation, with the most recent actor outermost.',
  may_act:
    'States which actor is allowed to act on behalf of the subject. A token exchange checks it before issuing a delegated token.',
  client_id: 'The identifier of the OAuth client the token was issued to.',
  typ: 'The token type, such as an access token or an ID token. It stops one kind of token being accepted in place of another.',
  nonce:
    'A one-time value from the sign-in request, echoed back in the token so the client can tie the token to its own request.',
  auth_time:
    'When the user last actually authenticated, in seconds since 1970. It can be older than iat.',
  acr: 'The authentication context class: how strong the sign-in was, for example whether multi-factor authentication was used.',
  amr: 'The authentication methods used to sign in, such as a password or a one-time code.',
  resource:
    'The resource indicator: the specific service the client asks the token to be valid for.',
  cnf: 'The confirmation claim. It binds the token to a key held by the caller, so a stolen token is useless without that key.',
  wth: 'A hash of the Workload Identity Token that a proof is bound to. The receiver hashes the WIT sent with the proof and refuses the proof if the two differ.',
  oth: 'Hashes of the other tokens sent with a proof, keyed by the header that carries each, so none of them can be swapped without breaking the proof.',
  scp: 'The scopes the token grants, in Microsoft Entra ID and Okta tokens. It is their counterpart of scope.',
  tid: 'The tenant id: which Microsoft Entra ID directory issued the token and signed Joe in.',
  oid: 'The object id: the permanent identifier of the user in the Microsoft Entra ID directory. It is the same in every app, unlike sub.',
  ath: 'A hash of the access token, carried in a proof so the proof is only valid for that one token.',
  azp: 'The authorized party: the client the token was issued to. When aud names an API, azp names the app that called it.',
  cid: 'The client id in Okta access tokens: the OAuth client the token was issued to.',
  uid: "The user id in Okta access tokens: Okta's permanent identifier for the user, which does not change when the username does.",
  'istio.io':
    "Claims that istiod adds to a Workload Identity Token: the mesh trust domain, and the workload's name (its service account), namespace and pod.",
  'kubernetes.io':
    'Claims that Kubernetes adds to a service account token: the namespace, pod and service account it was issued to, with their unique ids.',
  uri_san:
    'The URI subject alternative name. In an X.509-SVID it holds the SPIFFE ID, and it is the only URI the certificate carries.',
  not_before:
    "The start of the certificate's validity period. Before this moment the certificate must be refused.",
  not_after:
    "The end of the certificate's validity period. SPIRE renews the SVID before then, so lifetimes can be short.",
  AccessKeyId:
    'The public half of a set of AWS credentials. A SigV4 signature names it and CloudTrail records it, while the secret access key that signs stays with the gateway.',
  AssumedRoleUser:
    'The ARN of an assumed-role session: the role and the RoleSessionName. CloudTrail records it as the caller of the requests signed with the session credentials.',
  Expiration: 'When a set of temporary AWS credentials stops working.',
  principal:
    'The Google Cloud principal identifier that the token stands for: a workload identity pool and a subject in it. IAM allow policies grant roles to it.',
  appid:
    'The application id in Microsoft Entra ID v1.0 access tokens: the client the token was issued to. It is the v1.0 counterpart of azp.',
  ext_key_usage:
    'Extended key usage: what the key may be used for. An X.509-SVID allows both TLS server and TLS client authentication, so one SVID serves either end of mutual TLS.',
};
