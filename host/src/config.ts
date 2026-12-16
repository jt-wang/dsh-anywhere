import { createHash, createPrivateKey, X509Certificate } from 'node:crypto';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { HostError } from './errors.ts';
import type { HostConfiguration, PreparedHostConfiguration, TailcatRelayConfiguration, WorkspaceConfig } from './types.ts';
import { privateDirectory } from './private-files.ts';

export type LocalHostConfiguration = HostConfiguration & {
  /** Setup records the checked version; plugin YAML must still declare it explicitly. */
  dshVersion?: string;
  /** Operator-configured invitation URL. Never includes a credential or query. */
  publicUrl?: string;
  /** Explicitly include the leaf certificate as an invitation trust anchor. */
  includeCertificatePem?: boolean;
}
export type PreparedLocalHostConfiguration = LocalHostConfiguration & PreparedHostConfiguration;
export interface PreparedConfiguration {
  config: PreparedLocalHostConfiguration;
  tls?: { cert: string; key: string; minVersion: 'TLSv1.2' };
  pinSha256?: string;
  certificatePem?: string;
}
export function isLoopbackBind(bind: string): boolean { return bind === '127.0.0.1' || bind === 'localhost' || bind === '::1'; }
export function isHttpDevelopmentBind(bind: string): boolean { return bind === '127.0.0.1' || bind === 'localhost'; }
export function validOpaqueId(id: unknown): id is string { return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id); }

async function regularFile(path: string, maxBytes: number): Promise<string> {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new HostError('invalid_config');
  const canonical = await realpath(path);
  const info = await stat(canonical);
  if (!info.isFile() || info.size > maxBytes) throw new HostError('invalid_config');
  return canonical;
}

/** Preparation performs no listeners, OS trust changes, or networking changes. */
export async function prepareConfiguration(input: HostConfiguration, options: { administrationOnly?: boolean } = {}): Promise<PreparedConfiguration> {
  try {
    const raw = input as LocalHostConfiguration;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HostError('invalid_config');
    const hostName = raw.hostName;
    const bind = raw.bind ?? '127.0.0.1';
    const port = raw.port ?? 9443;
    if (typeof hostName !== 'string' || !hostName.trim() || Buffer.byteLength(hostName) > 128 || /[\x00-\x1f\x7f]/.test(hostName)) throw new HostError('invalid_config');
    if (typeof bind !== 'string' || (!isIP(bind) && bind !== 'localhost') || !Number.isInteger(port) || port < 0 || port > 65535) throw new HostError('invalid_config');
    if (raw.allowInsecureLoopback !== undefined && typeof raw.allowInsecureLoopback !== 'boolean') throw new HostError('invalid_config');
    if (!raw.tls && !(raw.allowInsecureLoopback === true && isHttpDevelopmentBind(bind))) throw new HostError('invalid_config');
    if (raw.allowInsecureLoopback && !isHttpDevelopmentBind(bind)) throw new HostError('invalid_config');
    if (typeof raw.statePath !== 'string' || !isAbsolute(raw.statePath)) throw new HostError('invalid_config');
    if (raw.workspaceSource !== undefined && raw.workspaceSource !== 'explicit' && raw.workspaceSource !== 'dsh-registry') throw new HostError('invalid_config');
    const registryMode = raw.workspaceSource === 'dsh-registry';
    if (registryMode ? raw.workspaces !== undefined && (!Array.isArray(raw.workspaces) || raw.workspaces.length !== 0) : !Array.isArray(raw.workspaces) || raw.workspaces.length > 100 || raw.workspaces.length < 1) throw new HostError('invalid_config');
    const ids = new Set<string>(), paths = new Set<string>();
    const workspaces: WorkspaceConfig[] = [];
    for (const workspace of raw.workspaces ?? []) {
      if (!workspace || !validOpaqueId(workspace.id) || ids.has(workspace.id) || typeof workspace.name !== 'string' || !workspace.name.trim() || Buffer.byteLength(workspace.name) > 128 || /[\x00-\x1f\x7f]/.test(workspace.name) || typeof workspace.path !== 'string' || !isAbsolute(workspace.path)) throw new HostError('invalid_config');
      const path = await realpath(workspace.path);
      if (!(await stat(path)).isDirectory() || paths.has(path)) throw new HostError('invalid_config');
      ids.add(workspace.id); paths.add(path); // Exact realpath identity, matching DSH even on case-sensitive Windows directories.
      workspaces.push({ id: workspace.id, name: workspace.name.trim(), path });
    }
    // Refuse state symlinks and canonicalize its parent before creating private state.
    // A new state directory gets owner-only ACLs on Windows as well; existing installs are left as configured.
    try { await lstat(dirname(raw.statePath)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; await privateDirectory(dirname(raw.statePath), 'local-setup'); }
    const statePath = join(await realpath(dirname(raw.statePath)), basename(raw.statePath));
    try { const info = await lstat(statePath); if (!info.isFile() || info.isSymbolicLink()) throw new HostError('invalid_config'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const config: PreparedLocalHostConfiguration = { hostName: hostName.trim(), bind, port, statePath, workspaces, ...(raw.workspaceSource ? { workspaceSource: raw.workspaceSource } : {}) };
    if (raw.allowInsecureLoopback === true) config.allowInsecureLoopback = true;
    if (raw.publicUrl !== undefined) config.publicUrl = validateBaseUrl(raw.publicUrl, raw.allowInsecureLoopback === true).href.replace(/\/$/, '');
    if (raw.includeCertificatePem !== undefined) {
      if (typeof raw.includeCertificatePem !== 'boolean') throw new HostError('invalid_config');
      config.includeCertificatePem = raw.includeCertificatePem;
    }
    // Relay v2 (the Node relay) was retired in favour of TailPocket's opaque relay under tailcat.relay.
    if ((raw as unknown as Record<string, unknown>).relay !== undefined) throw new HostError('invalid_config');
    if (raw.tailcat !== undefined) {
      const tailcat = raw.tailcat as unknown as Record<string, unknown>;
      // The helper forwards Tailcat streams only to this fixed loopback TLS listener.
      if (!tailcat || typeof tailcat !== 'object' || Array.isArray(tailcat) || Object.keys(tailcat).some(key => !['enabled', 'hostId', 'helperPath', 'relay', 'lan', 'tailcatOnly'].includes(key)) ||
          (tailcat.lan !== undefined && typeof tailcat.lan !== 'boolean') || (tailcat.tailcatOnly !== undefined && typeof tailcat.tailcatOnly !== 'boolean') ||
          (tailcat.tailcatOnly === true && tailcat.relay !== undefined) ||
          tailcat.enabled !== true || typeof tailcat.hostId !== 'string' || !/^[a-f0-9]{32}$/.test(tailcat.hostId) ||
          (tailcat.helperPath !== undefined && (typeof tailcat.helperPath !== 'string' || !isAbsolute(tailcat.helperPath))) ||
          bind !== '127.0.0.1' || port < 1024 || port > 65534 || !raw.tls || raw.allowInsecureLoopback) throw new HostError('invalid_config');
      config.tailcat = { enabled: true, hostId: tailcat.hostId, ...(typeof tailcat.helperPath === 'string' ? { helperPath: resolve(tailcat.helperPath) } : {}),
        ...(tailcat.relay !== undefined ? { relay: tailcatRelay(tailcat.relay) } : {}),
        ...(tailcat.lan === false ? { lan: false } : {}), ...(tailcat.tailcatOnly === true ? { tailcatOnly: true } : {}) };
      const innerUrl = `https://h-${tailcat.hostId}.dsh.invalid`;
      if (config.publicUrl && config.publicUrl !== innerUrl) throw new HostError('invalid_config');
      config.publicUrl = innerUrl; config.includeCertificatePem = true;
    }
    if (options.administrationOnly) return { config };
    if (!raw.tls) {
      if (config.publicUrl && new URL(config.publicUrl).protocol !== 'http:') throw new HostError('invalid_config');
      return { config };
    }
    const certPath = await regularFile(raw.tls.certPath, 1_048_576);
    const keyPath = await regularFile(raw.tls.keyPath, 65_536);
    const cert = await readFile(certPath, 'utf8'), key = await readFile(keyPath, 'utf8');
    const leafPem = cert.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)?.[0];
    if (!leafPem) throw new HostError('invalid_config');
    const x509 = new X509Certificate(leafPem);
    if (Date.parse(x509.validFrom) > Date.now() || Date.parse(x509.validTo) <= Date.now() || !x509.checkPrivateKey(createPrivateKey(key))) throw new HostError('invalid_config');
    const pinSha256 = 'sha256/' + createHash('sha256').update(x509.publicKey.export({ format: 'der', type: 'spki' })).digest('base64');
    config.tls = { certPath, keyPath };
    if (config.publicUrl) {
      const url = new URL(config.publicUrl);
      if (url.protocol !== 'https:') throw new HostError('invalid_config');
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (!(isIP(host) ? x509.checkIP(host) : x509.checkHost(host))) throw new HostError('invalid_config');
      if (config.tailcat && x509.checkHost(host, { wildcards: false, partialWildcards: false, multiLabelWildcards: false, subject: 'never' }) !== host) throw new HostError('invalid_config');
    }
    return { config, tls: { cert, key, minVersion: 'TLSv1.2' }, pinSha256, certificatePem: leafPem + '\n' };
  } catch { throw new HostError('invalid_config'); }
}

export function validateBaseUrl(value: string, allowInsecureLoopback: boolean): URL {
  try {
    if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x20\\]/.test(value)) throw new Error();
    // Reject raw userinfo, even empty query/fragment, and normalized dot paths before URL parsing.
    const syntax = /^(https|http):\/\/(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::([0-9]{1,5}))?\/?$/.exec(value);
    if (!syntax || (syntax[3] !== undefined && (Number(syntax[3]) < 1 || Number(syntax[3]) > 65535))) throw new Error();
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw new Error();
    if (url.protocol === 'https:') return url;
    // Inspect the original hostname too: WHATWG normalization must not permit 127.1/hex aliases.
    const literalAuthority = /^http:\/\/([^/:]+)(?::[0-9]+)?\/?$/.exec(value)?.[1];
    if (url.protocol === 'http:' && allowInsecureLoopback && (literalAuthority === '127.0.0.1' || literalAuthority === 'localhost')) return url;
    throw new Error();
  } catch { throw new HostError('invalid_config'); }
}
/** tailcat.relay, the same rule as TailPocket's connectrelay.ValidURL: wss://, or ws:// to loopback (tests); no path, query or userinfo. */
export function tailcatRelay(value: unknown): TailcatRelayConfiguration {
  const relay = value as Record<string, unknown>;
  if (!relay || typeof relay !== 'object' || Array.isArray(relay) || Object.keys(relay).some(key => !['url', 'tokenFile'].includes(key)) ||
      typeof relay.url !== 'string' || relay.url.length > 2048 || typeof relay.tokenFile !== 'string' || !isAbsolute(relay.tokenFile)) throw new HostError('invalid_config');
  const syntax = /^(wss|ws):\/\/(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::([0-9]{1,5}))?\/?$/.exec(relay.url);
  if (!syntax || (syntax[3] !== undefined && (Number(syntax[3]) < 1 || Number(syntax[3]) > 65535)) ||
      (syntax[1] === 'ws' && !['127.0.0.1', 'localhost', '[::1]'].includes(syntax[2]!))) throw new HostError('invalid_config');
  return { url: relay.url.replace(/\/$/, ''), tokenFile: resolve(relay.tokenFile) };
}

export async function loadConfiguration(path: string, options: { administrationOnly?: boolean } = {}): Promise<PreparedLocalHostConfiguration> {
  try {
    const file = await regularFile(resolve(path), 65_536);
    const raw = JSON.parse(await readFile(file, 'utf8')) as LocalHostConfiguration;
    if (!raw || typeof raw !== 'object') throw new Error();
    const base = dirname(file);
    if (typeof raw.statePath !== 'string' || (raw.workspaces !== undefined && !Array.isArray(raw.workspaces))) throw new Error();
    raw.statePath = resolve(base, raw.statePath);
    if (raw.workspaces) raw.workspaces = raw.workspaces.map(workspace => ({ ...workspace, path: resolve(base, workspace.path) }));
    if (raw.tls) raw.tls = { certPath: resolve(base, raw.tls.certPath), keyPath: resolve(base, raw.tls.keyPath) };
    return (await prepareConfiguration(raw, options)).config;
  } catch { throw new HostError('invalid_config'); }
}

export function pairingInvitation(prepared: PreparedConfiguration, pairingToken: string, baseUrl?: string) {
  const base = validateBaseUrl(baseUrl ?? prepared.config.publicUrl ?? `${prepared.tls ? 'https' : 'http'}://${prepared.config.bind === '::1' ? '[::1]' : prepared.config.bind}:${prepared.config.port}`, prepared.config.allowInsecureLoopback === true);
  if ((base.protocol === 'https:') !== Boolean(prepared.tls)) throw new HostError('invalid_config');
  if (prepared.certificatePem && base.protocol === 'https:') {
    const certificate = new X509Certificate(prepared.certificatePem), host = base.hostname.replace(/^\[|\]$/g, '');
    if (!(isIP(host) ? certificate.checkIP(host) : certificate.checkHost(host))) throw new HostError('invalid_config');
  }
  return {
    version: 1,
    baseUrl: base.href.replace(/\/$/, ''),
    pairingToken,
    ...(prepared.pinSha256 ? { pinSha256: prepared.pinSha256 } : {}),
    ...(prepared.config.includeCertificatePem && prepared.certificatePem ? { certificatePem: prepared.certificatePem } : {}),
  };
}
