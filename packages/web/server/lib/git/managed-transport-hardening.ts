export const MANAGED_TRANSPORT_ENV_NAMES = new Set([
  'GIT_ASKPASS', 'SSH_ASKPASS', 'SSH_ASKPASS_REQUIRE', 'GIT_CONFIG_COUNT',
  'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM',
  'GIT_ALLOW_PROTOCOL', 'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_SSH_VARIANT',
  'GIT_PROXY_COMMAND', 'SSH_AUTH_SOCK', 'PIALO_GIT_SSH_KEY', 'PIALO_GIT_SSH_PASSPHRASE',
  'PIALO_GIT_SSH_EXECUTABLE',
  'GIT_SSL_CERT', 'GIT_SSL_KEY', 'GIT_SSL_CAINFO', 'GIT_SSL_CAPATH',
  'GIT_SSL_CIPHER_LIST', 'GIT_SSL_VERSION', 'GIT_SSL_NO_VERIFY',
  'GIT_SSL_CERT_PASSWORD_PROTECTED', 'CURL_CA_BUNDLE', 'SSL_CERT_FILE',
  'SSL_CERT_DIR', 'SSLKEYLOGFILE', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY',
  'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'NETRC',
]);

export const managedTransportConfigArgs = (platform: NodeJS.Platform): string[] => [
  '-c', 'core.askPass=',
  '-c', 'credential.helper=',
  '-c', 'http.followRedirects=false',
  '-c', 'protocol.ext.allow=never',
  '-c', `core.hooksPath=${platform === 'win32' ? 'NUL' : '/dev/null'}`,
];

export const hasUrlRewriteConfig = (configuredKeys: readonly string[]): boolean => (
  configuredKeys.some((key) => /^url\./i.test(key))
);
