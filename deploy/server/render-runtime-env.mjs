#!/usr/bin/env node

import { createPrivateKey, createSign } from 'node:crypto';
import { chmod, writeFile } from 'node:fs/promises';

const [publicOrigin, outputPath] = process.argv.slice(2);
if (!publicOrigin || !outputPath) {
  throw new Error('Usage: render-runtime-env.mjs PUBLIC_ORIGIN OUTPUT_PATH');
}

const origin = new URL(publicOrigin);
if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash) {
  throw new Error('PUBLIC_ORIGIN must be a credential-free HTTPS origin');
}

const required = [
  'SHARED_SECRET',
  'ADMIN_ACCESS_TOKEN_SECRET',
  'CONFIG_SIGNING_PRIVATE_JWK',
  'POSTGRES_ROOT_PASSWORD',
  'UOA_APP_DB_PASSWORD',
  'UOA_ADMIN_DB_PASSWORD',
  'ADMIN_REGISTRATION_ENABLED',
];

for (const name of required) {
  const value = process.env[name];
  if (!value || value.includes('\n') || value.includes('\r')) {
    throw new Error(`${name} is missing or contains a newline`);
  }
}

const privateJwk = JSON.parse(process.env.CONFIG_SIGNING_PRIVATE_JWK);
if (
  privateJwk.kty !== 'RSA' ||
  !privateJwk.d ||
  !privateJwk.n ||
  !privateJwk.e ||
  !privateJwk.kid
) {
  throw new Error('CONFIG_SIGNING_PRIVATE_JWK must be a private RSA JWK with kid');
}

const publicJwk = {
  kty: privateJwk.kty,
  n: privateJwk.n,
  e: privateJwk.e,
  kid: privateJwk.kid,
  alg: 'RS256',
  use: 'sig',
};

if (!['true', 'false'].includes(process.env.ADMIN_REGISTRATION_ENABLED)) {
  throw new Error('ADMIN_REGISTRATION_ENABLED must be true or false');
}
const registrationEnabled = process.env.ADMIN_REGISTRATION_ENABLED === 'true';
const emailProvider = process.env.EMAIL_PROVIDER || 'disabled';
if (registrationEnabled && emailProvider === 'disabled') {
  throw new Error('Password registration requires an enabled email provider');
}
if (!['disabled', 'smtp', 'sendgrid'].includes(emailProvider)) {
  throw new Error('EMAIL_PROVIDER must be disabled, smtp or sendgrid');
}
if (emailProvider === 'smtp') {
  for (const name of [
    'EMAIL_FROM',
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_SECURE',
    'SMTP_USER',
    'SMTP_PASSWORD',
  ]) {
    if (!process.env[name]) throw new Error(`${name} is required for SMTP`);
  }
}
if (emailProvider === 'sendgrid' && (!process.env.EMAIL_FROM || !process.env.SENDGRID_API_KEY)) {
  throw new Error('EMAIL_FROM and SENDGRID_API_KEY are required for SendGrid');
}

const base64url = (value) => Buffer.from(value).toString('base64url');
const header = { alg: 'RS256', kid: privateJwk.kid, typ: 'JWT' };
const payload = {
  domain: origin.hostname,
  jwks_url: `${origin.origin}/.well-known/jwks.json`,
  contact_email: 'jeromej@cadeom.com',
  redirect_urls: [`${origin.origin}/admin/auth/callback`],
  enabled_auth_methods: ['email_password'],
  ui_theme: {
    colors: {
      bg: '#14161A',
      surface: '#20242B',
      text: '#FFFFFF',
      muted: '#A8B0BD',
      primary: '#F1682A',
      primary_text: '#14161A',
      border: '#3A414C',
      danger: '#DC2626',
      danger_text: '#FFFFFF',
    },
    radii: { card: '16px', button: '12px', input: '12px' },
    density: 'comfortable',
    typography: { font_family: 'sans', base_text_size: 'md' },
    button: { style: 'solid' },
    card: { style: 'bordered' },
    logo: { url: '', alt: 'cadeom' },
  },
  language_config: 'en',
  allow_registration: registrationEnabled,
  ...(registrationEnabled ? { allowed_registration_domains: ['cadeom.com'] } : {}),
  '2fa_enabled': true,
  user_scope: 'global',
};

const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
const signer = createSign('RSA-SHA256');
signer.update(signingInput);
signer.end();
const signature = signer
  .sign(createPrivateKey({ key: privateJwk, format: 'jwk' }))
  .toString('base64url');
const adminConfigJwt = `${signingInput}.${signature}`;
const configJwksJson = JSON.stringify({ keys: [publicJwk] });

const env = new Map([
  ['PUBLIC_BASE_URL', origin.origin],
  ['AUTH_SERVICE_IDENTIFIER', origin.hostname],
  ['ADMIN_AUTH_DOMAIN', origin.hostname],
  ['ADMIN_AUTH_METHOD', 'email_password'],
  ['ADMIN_BOOTSTRAP_EMAILS', 'jeromej@cadeom.com'],
  ['ADMIN_REGISTRATION_ENABLED', String(registrationEnabled)],
  ['CONFIG_JWKS_URL', `${origin.origin}/.well-known/jwks.json`],
  ['SHARED_SECRET', process.env.SHARED_SECRET],
  ['ADMIN_ACCESS_TOKEN_SECRET', process.env.ADMIN_ACCESS_TOKEN_SECRET],
  ['ADMIN_CONFIG_JWT', adminConfigJwt],
  ['CONFIG_JWKS_JSON', configJwksJson],
  ['POSTGRES_ROOT_PASSWORD', process.env.POSTGRES_ROOT_PASSWORD],
  ['UOA_APP_DB_PASSWORD', process.env.UOA_APP_DB_PASSWORD],
  ['UOA_ADMIN_DB_PASSWORD', process.env.UOA_ADMIN_DB_PASSWORD],
  ['EMAIL_PROVIDER', emailProvider],
  ['EMAIL_FROM', process.env.EMAIL_FROM || ''],
  ['EMAIL_REPLY_TO', process.env.EMAIL_REPLY_TO || ''],
  ['SMTP_HOST', process.env.SMTP_HOST || ''],
  ['SMTP_PORT', process.env.SMTP_PORT || ''],
  ['SMTP_SECURE', process.env.SMTP_SECURE || ''],
  ['SMTP_USER', process.env.SMTP_USER || ''],
  ['SMTP_PASSWORD', process.env.SMTP_PASSWORD || ''],
  ['SENDGRID_API_KEY', process.env.SENDGRID_API_KEY || ''],
]);

const unsafe = /[\r\n]/;
for (const [name, value] of env) {
  if (unsafe.test(value)) throw new Error(`${name} contains an unsafe newline`);
}

await writeFile(outputPath, [...env].map(([name, value]) => `${name}=${value}`).join('\n') + '\n', {
  encoding: 'utf8',
  mode: 0o600,
});
await chmod(outputPath, 0o600);
