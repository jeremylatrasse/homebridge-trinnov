"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.TrinnovClient = void 0;
exports.computeIpv4BroadcastAddress = computeIpv4BroadcastAddress;
exports.resolveWolTargets = resolveWolTargets;
exports.resolvePingPath = resolvePingPath;
exports.validateTrinnovHost = validateTrinnovHost;
const node_child_process_1 = require("node:child_process");
const dgram = __importStar(require("node:dgram"));
const node_events_1 = require("node:events");
const node_fs_1 = require("node:fs");
const net = __importStar(require("node:net"));
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
function parseIpv4Octets(address) {
    const trimmed = address.trim();
    if (!/^[0-9.]+$/.test(trimmed)) {
        return null;
    }
    const parts = trimmed.split('.');
    if (parts.length !== 4) {
        return null;
    }
    const nums = [];
    for (const part of parts) {
        if (part === '' || (part.length > 1 && part.startsWith('0'))) {
            return null;
        }
        const n = Number(part);
        if (!Number.isInteger(n) || n < 0 || n > 255) {
            return null;
        }
        nums.push(n);
    }
    return [nums[0], nums[1], nums[2], nums[3]];
}
/**
 * Computes the directed IPv4 subnet broadcast address from an interface IP and netmask
 * (e.g. `172.16.1.24` + `255.255.255.0` -> `172.16.1.255`).
 */
function computeIpv4BroadcastAddress(ip, netmask) {
    const ipOctets = parseIpv4Octets(ip);
    const maskOctets = parseIpv4Octets(netmask);
    if (!ipOctets || !maskOctets) {
        return null;
    }
    return ipOctets
        .map((octet, idx) => (octet | (~maskOctets[idx] & 0xff)) & 0xff)
        .join('.');
}
function isSameIpv4Subnet(ipA, ipB, netmask) {
    const a = parseIpv4Octets(ipA);
    const b = parseIpv4Octets(ipB);
    const mask = parseIpv4Octets(netmask);
    if (!a || !b || !mask) {
        return false;
    }
    return a.every((octet, idx) => (octet & mask[idx]) === (b[idx] & mask[idx]));
}
/**
 * Builds an ordered, deduplicated list of Wake-on-LAN broadcast targets across all active
 * non-internal IPv4 interfaces.
 *
 * Sending only to `255.255.255.255` from an unbound `0.0.0.0` socket frequently fails on
 * macOS (including Sequoia/Tahoe LaunchDaemons) and multi-homed hosts because the kernel
 * routes limited broadcasts only out the primary default-route interface or blocks them.
 * Binding to each active IPv4 interface and targeting its directed subnet broadcast
 * (e.g. `172.16.1.255`) ensures the L2 Ethernet broadcast reaches the Trinnov's LAN segment.
 */
function resolveWolTargets(targetHost, interfaces) {
    const ifaces = interfaces ?? (0, node_os_1.networkInterfaces)();
    const targetOctets = targetHost ? parseIpv4Octets(targetHost) : null;
    const sameSubnetTargets = [];
    const otherInterfaceTargets = [];
    const limitedBoundTargets = [];
    let hasSameSubnetInterface = false;
    for (const [ifaceName, entries] of Object.entries(ifaces)) {
        for (const info of entries || []) {
            const family = info.family;
            if ((family !== 'IPv4' && family !== 4) || info.internal) {
                continue;
            }
            const broadcast = computeIpv4BroadcastAddress(info.address, info.netmask);
            if (!broadcast) {
                continue;
            }
            const isLinkLocal = info.address.startsWith('169.254.');
            const sameSubnet = Boolean(targetHost && targetOctets && isSameIpv4Subnet(info.address, targetHost, info.netmask));
            const directedTarget = {
                broadcastAddress: broadcast,
                localAddress: info.address,
                interfaceName: ifaceName,
            };
            if (sameSubnet) {
                hasSameSubnetInterface = true;
                sameSubnetTargets.push(directedTarget);
                limitedBoundTargets.push({
                    broadcastAddress: '255.255.255.255',
                    localAddress: info.address,
                    interfaceName: ifaceName,
                });
            }
            else if (!isLinkLocal) {
                otherInterfaceTargets.push(directedTarget);
            }
        }
    }
    const ordered = [
        ...sameSubnetTargets,
        ...otherInterfaceTargets,
        ...limitedBoundTargets,
    ];
    // If targetHost is an IPv4 address on a subnet not directly attached to a local NIC,
    // also try its /24 directed broadcast via default routing.
    if (targetOctets && !hasSameSubnetInterface) {
        ordered.push({
            broadcastAddress: `${targetOctets[0]}.${targetOctets[1]}.${targetOctets[2]}.255`,
        });
    }
    // Always retain an unbound limited-broadcast fallback
    ordered.push({ broadcastAddress: '255.255.255.255' });
    const seen = new Set();
    const deduped = [];
    for (const target of ordered) {
        const key = `${target.localAddress ?? '*'}->${target.broadcastAddress}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        deduped.push(target);
    }
    return deduped;
}
const STANDARD_PING_SEARCH_DIRS = [
    '/sbin',
    '/bin',
    '/usr/sbin',
    '/usr/bin',
    '/opt/homebrew/bin',
    '/usr/local/bin',
];
function defaultIsExecutable(candidatePath) {
    try {
        (0, node_fs_1.accessSync)(candidatePath, node_fs_1.constants.X_OK);
        return true;
    }
    catch {
        return false;
    }
}
/**
 * Resolves the `ping` binary across `PATH` and standard macOS/Linux system directories
 * so ICMP checks continue to work when Homebridge runs inside a restricted Child Bridge,
 * launchd, systemd, or Docker environment.
 */
function resolvePingPath(options = {}) {
    const configured = (options.configuredPath ?? 'ping').trim() || 'ping';
    const checkExec = options.isExecutable ?? defaultIsExecutable;
    if ((0, node_path_1.isAbsolute)(configured) || configured.includes('/')) {
        return checkExec(configured) ? configured : null;
    }
    const envPath = options.envPath ?? process.env.PATH ?? '';
    const pathDirs = envPath
        .split(node_path_1.delimiter)
        .map((d) => d.trim())
        .filter((d) => d.length > 0);
    const seen = new Set();
    for (const dir of [...pathDirs, ...STANDARD_PING_SEARCH_DIRS]) {
        if (seen.has(dir)) {
            continue;
        }
        seen.add(dir);
        const candidate = (0, node_path_1.join)(dir, configured);
        if (checkExec(candidate)) {
            return candidate;
        }
    }
    return null;
}
/**
 * Validates that an IPv4 address has exactly 4 octets between 0 and 255.
 * Also permits standard RFC 1123 hostnames (e.g. altitude.local).
 */
function validateTrinnovHost(host) {
    if (typeof host !== 'string' || !host.trim()) {
        return { valid: false, reason: 'Host is empty or undefined.' };
    }
    const trimmed = host.trim();
    // If host contains only digits and dots, it is an IPv4 address attempt
    if (/^[0-9.]+$/.test(trimmed)) {
        const octets = trimmed.split('.');
        if (octets.length !== 4) {
            return {
                valid: false,
                reason: `Invalid IPv4 address '${trimmed}': an IPv4 address must contain exactly 4 octets (found ${octets.length}). Example: 172.16.1.66`,
            };
        }
        for (let i = 0; i < octets.length; i++) {
            const octet = octets[i];
            if (octet === '' || isNaN(Number(octet))) {
                return {
                    valid: false,
                    reason: `Invalid IPv4 address '${trimmed}': octet #${i + 1} is empty or non-numeric.`,
                };
            }
            const num = Number(octet);
            if (num < 0 || num > 255) {
                return {
                    valid: false,
                    reason: `Invalid IPv4 address '${trimmed}': octet #${i + 1} ('${octet}') is out of range 0-255.`,
                };
            }
            if (octet.length > 1 && octet.startsWith('0')) {
                return {
                    valid: false,
                    reason: `Invalid IPv4 address '${trimmed}': octet #${i + 1} ('${octet}') cannot have leading zeroes.`,
                };
            }
        }
        return { valid: true };
    }
    // Otherwise hostname / FQDN validation:
    const parts = trimmed.split('.');
    if (parts.some((p) => p.length === 0)) {
        return { valid: false, reason: `Invalid hostname '${trimmed}': consecutive or trailing dots.` };
    }
    const lastPart = parts[parts.length - 1];
    if (/^[0-9]+$/.test(lastPart)) {
        return {
            valid: false,
            reason: `Invalid host '${trimmed}': looks like an incomplete IPv4 address with ${parts.length} octets. IPv4 addresses must have exactly 4 octets.`,
        };
    }
    return { valid: true };
}
class TrinnovClient extends node_events_1.EventEmitter {
    log;
    socket = null;
    isConnecting = false;
    isDestroyed = false;
    buffer = '';
    reconnectTimer;
    heartbeatTimer;
    pingIntervalTimer;
    transitionTimer;
    powerOffDisconnectTimer;
    awaitingResponse = false;
    config;
    state = {
        power: false,
        volume: -40.0,
        mute: false,
        dim: false,
        currentProfileId: null,
        currentPresetId: null,
        bypass: false,
        profiles: new Map(),
        presets: new Map(),
        audiosync: false,
    };
    constructor(config, log) {
        super();
        this.log = log;
        this.config = {
            host: config.host,
            port: config.port || 44100,
            mac: config.mac || '',
            clientName: config.clientName || 'Homebridge',
            reconnectInterval: config.reconnectInterval || 5,
            heartbeatInterval: config.heartbeatInterval || 10,
            minVolumeDb: config.minVolumeDb !== undefined ? config.minVolumeDb : -90.0,
            maxVolumeDb: config.maxVolumeDb !== undefined ? config.maxVolumeDb : 0.0,
        };
        const validation = validateTrinnovHost(this.config.host);
        if (!validation.valid) {
            this.log.error(`[${this.config.host}] ${validation.reason}`);
            throw new Error(`[TrinnovClient] ${validation.reason}`);
        }
    }
    start() {
        this.isDestroyed = false;
        this.connect();
        this.startHeartbeat();
        this.startResponsivenessPolling('start');
    }
    stop() {
        this.isDestroyed = true;
        this.clearTimers();
        this.disconnect(true);
    }
    restart() {
        this.log.info(`[${this.config.host}] Restarting Trinnov client connection & checking if unit is responding...`);
        this.stop();
        this.start();
        this.startResponsivenessPolling('restart');
    }
    clearTimers() {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = undefined;
        }
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = undefined;
        }
        if (this.pingIntervalTimer) {
            clearInterval(this.pingIntervalTimer);
            this.pingIntervalTimer = undefined;
        }
        if (this.transitionTimer) {
            clearInterval(this.transitionTimer);
            this.transitionTimer = undefined;
        }
        if (this.powerOffDisconnectTimer) {
            clearTimeout(this.powerOffDisconnectTimer);
            this.powerOffDisconnectTimer = undefined;
        }
    }
    isConnected() {
        return this.socket !== null && !this.socket.destroyed && !this.isConnecting && this.state.power;
    }
    /**
     * Performs an ICMP ping against the Trinnov host.
     */
    pingHost(timeoutMs = 1500) {
        return new Promise((resolve) => {
            const pingBinary = resolvePingPath();
            if (!pingBinary) {
                resolve(false);
                return;
            }
            const isDarwin = process.platform === 'darwin';
            const args = isDarwin
                ? ['-c', '1', '-W', String(Math.max(1000, timeoutMs)), this.config.host]
                : ['-c', '1', '-W', String(Math.max(1, Math.ceil(timeoutMs / 1000))), this.config.host];
            let settled = false;
            let cp;
            try {
                cp = (0, node_child_process_1.spawn)(pingBinary, args, { stdio: 'ignore' });
            }
            catch {
                resolve(false);
                return;
            }
            const timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    try {
                        cp.kill('SIGKILL');
                    }
                    catch {
                        // ignore
                    }
                    resolve(false);
                }
            }, timeoutMs + 300);
            cp.on('close', (code) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(code === 0);
                }
            });
            cp.on('error', () => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(false);
                }
            });
        });
    }
    /**
     * Probes whether a TCP port (e.g. 44100 telnet or 80 http) connects.
     * When Trinnov is in standby, the processor OS is completely shut down and all TCP ports reject/timeout.
     */
    checkTcpPort(port, timeoutMs = 1500) {
        return new Promise((resolve) => {
            const probe = new net.Socket();
            let settled = false;
            const finish = (open) => {
                if (!settled) {
                    settled = true;
                    try {
                        probe.removeAllListeners();
                        probe.destroy();
                    }
                    catch {
                        // ignore
                    }
                    resolve(open);
                }
            };
            probe.setTimeout(timeoutMs);
            probe.on('connect', () => finish(true));
            probe.on('data', () => finish(true));
            probe.on('timeout', () => finish(false));
            probe.on('error', () => finish(false));
            probe.on('close', () => finish(false));
            probe.connect(port, this.config.host);
        });
    }
    /**
     * Actively checks whether the unit is responding via ICMP ping and HTTP (port 80),
     * without opening extra throwaway TCP connections to the automation port (44100).
     *
     * Trinnov Altitude's automation server enforces a strict concurrent-client limit and
     * can stall subsequent clients (such as companion plugins like homebridge-pulse8-appletv-cec)
     * if raw sockets connect to port 44100 and drop without a graceful `bye`.
     */
    async probeUnitReachability(timeoutMs = 1500) {
        const [ping, http] = await Promise.all([
            this.pingHost(timeoutMs),
            this.checkTcpPort(80, timeoutMs),
        ]);
        // If both ping and HTTP are silent, the Trinnov processor OS is offline.
        // Any remaining socket in memory is a half-open ghost connection from before standby.
        if (!ping && !http) {
            if (this.socket) {
                this.disconnect();
            }
            return { responding: false, ping: false, telnet: false, http: false };
        }
        const telnet = this.socket !== null && !this.socket.destroyed && !this.isConnecting;
        const responding = ping || http;
        return { responding, ping, telnet, http };
    }
    async checkIfResponding(timeoutMs = 1500) {
        const status = await this.probeUnitReachability(timeoutMs);
        return status.responding;
    }
    /**
     * Rapidly polls during start / stop / restart transitions to detect as soon as the unit
     * starts or stops responding.
     */
    startResponsivenessPolling(mode, maxDurationMs = 90000, intervalMs = 2000) {
        if (this.transitionTimer) {
            clearInterval(this.transitionTimer);
            this.transitionTimer = undefined;
        }
        const startedAt = Date.now();
        this.log.info(`[${this.config.host}] Checking if unit is responding (${mode})...`);
        this.transitionTimer = setInterval(async () => {
            try {
                if (this.isDestroyed) {
                    if (this.transitionTimer) {
                        clearInterval(this.transitionTimer);
                        this.transitionTimer = undefined;
                    }
                    return;
                }
                const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
                if (Date.now() - startedAt > maxDurationMs) {
                    if (mode === 'stop') {
                        this.log.warn(`[${this.config.host}] Timed out after ${elapsedSec}s waiting for unit to enter standby — unit is still responding to ping/telnet. Power off was not executed.`);
                        if (!this.state.power) {
                            this.state.power = true;
                            this.emit('powerChange', true);
                        }
                    }
                    else {
                        this.log.warn(`[${this.config.host}] Timed out after ${elapsedSec}s waiting for unit (${mode}).`);
                    }
                    if (this.transitionTimer) {
                        clearInterval(this.transitionTimer);
                        this.transitionTimer = undefined;
                    }
                    return;
                }
                if (mode === 'start' || mode === 'restart') {
                    if (this.isConnected()) {
                        this.log.info(`[${this.config.host}] Unit is now responding (${elapsedSec}s elapsed).`);
                        if (this.transitionTimer) {
                            clearInterval(this.transitionTimer);
                            this.transitionTimer = undefined;
                        }
                        return;
                    }
                    this.log.debug(`[${this.config.host}] Waiting for unit to respond (${elapsedSec}s elapsed)...`);
                    if (this.reconnectTimer) {
                        clearTimeout(this.reconnectTimer);
                        this.reconnectTimer = undefined;
                    }
                    this.connect();
                }
                else if (mode === 'stop') {
                    const probe = await this.probeUnitReachability(1500);
                    if (!probe.responding) {
                        this.log.info(`[${this.config.host}] Altitude is no longer responding (ping: no, telnet: closed, http: closed) — standby confirmed (${elapsedSec}s elapsed).`);
                        if (this.transitionTimer) {
                            clearInterval(this.transitionTimer);
                            this.transitionTimer = undefined;
                        }
                        if (this.socket) {
                            this.handleSocketClose();
                        }
                        else if (this.state.power) {
                            this.state.power = false;
                            this.emit('powerChange', false);
                        }
                    }
                    else {
                        this.log.info(`[${this.config.host}] Unit is still responding (ping: ${probe.ping ? 'yes' : 'no'}, telnet: ${probe.telnet ? 'open' : 'closed'}, http: ${probe.http ? 'open' : 'closed'}) (${elapsedSec}s elapsed)...`);
                    }
                }
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                this.log.debug(`[${this.config.host}] Responsiveness polling error: ${msg}`);
            }
        }, intervalMs);
    }
    // --- Connection Management ---
    connect() {
        if (this.isDestroyed || this.socket || this.isConnecting) {
            return;
        }
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = undefined;
        }
        this.isConnecting = true;
        this.awaitingResponse = true;
        this.log.debug(`[${this.config.host}] Connecting to Trinnov Altitude on ${this.config.host}:${this.config.port}...`);
        const socket = new net.Socket();
        this.socket = socket;
        socket.setKeepAlive(true, 10000);
        socket.setTimeout(15000);
        socket.on('connect', () => {
            this.isConnecting = false;
            this.awaitingResponse = true;
            this.log.info(`[${this.config.host}] TCP connected to Trinnov Altitude — checking if unit is responding...`);
            // Initial Trinnov handshake: announce client identifier
            this.sendRaw(`id ${this.config.clientName}`);
            // Query initial status to verify the automation server is responsive
            this.sendRaw('send_volume');
            this.sendRaw('send_profile');
            this.sendRaw('send_preset');
        });
        socket.on('data', (data) => {
            this.handleIncomingData(data.toString('utf8'));
        });
        socket.on('timeout', () => {
            if (this.isConnecting) {
                this.log.debug(`[${this.config.host}] TCP connect timed out — tearing down stalled socket to retry`);
                socket.destroy();
                return;
            }
            this.log.debug(`[${this.config.host}] Socket timeout - probing if unit is still responding...`);
            this.sendRaw('send_volume');
        });
        socket.on('error', (err) => {
            this.log.debug(`[${this.config.host}] Socket error: ${err.message}`);
        });
        socket.on('close', (hadError) => {
            this.log.debug(`[${this.config.host}] Socket closed (hadError: ${hadError})`);
            this.handleSocketClose();
        });
        socket.connect(this.config.port, this.config.host);
    }
    disconnect(sendBye = false) {
        if (this.socket) {
            const sock = this.socket;
            this.socket = null;
            try {
                sock.removeAllListeners();
                sock.on('error', () => { });
                if (sendBye && !sock.destroyed && !this.isConnecting && sock.writable) {
                    sock.end('bye\r\n');
                    const forceDestroy = setTimeout(() => {
                        if (!sock.destroyed) {
                            sock.destroy();
                        }
                    }, 150);
                    forceDestroy.unref();
                }
                else {
                    sock.end();
                    sock.destroy();
                }
            }
            catch {
                // ignore errors on tear-down
                try {
                    sock.destroy();
                }
                catch {
                    // ignore
                }
            }
        }
        this.isConnecting = false;
    }
    handleSocketClose() {
        this.disconnect();
        const prevPower = this.state.power;
        this.state.power = false;
        if (prevPower) {
            this.emit('powerChange', false);
        }
        this.emit('disconnected');
        if (!this.isDestroyed) {
            this.reconnectTimer = setTimeout(() => {
                this.connect();
            }, this.config.reconnectInterval * 1000);
        }
    }
    startHeartbeat() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
        }
        this.heartbeatTimer = setInterval(async () => {
            try {
                if (this.isDestroyed) {
                    return;
                }
                // Check reachability across ICMP ping, Telnet (44100), and HTTP (80)
                const probe = await this.probeUnitReachability(1500);
                if (probe.responding) {
                    // Processor is powered on and answering network probes
                    if (!this.state.power) {
                        this.state.power = true;
                        this.log.info(`[${this.config.host}] Altitude is online (ping: ${probe.ping ? 'yes' : 'no'}, telnet: ${probe.telnet ? 'open' : 'closed'}, http: ${probe.http ? 'open' : 'closed'}) — power active.`);
                        this.emit('powerChange', true);
                    }
                    if (!this.socket || this.socket.destroyed) {
                        if (!this.isConnecting) {
                            this.connect();
                        }
                    }
                    else if (!this.isConnecting) {
                        // Query status & profiles to keep HomeKit state refreshed
                        this.sendRaw('send_volume');
                        this.sendRaw('get_current_profile');
                        this.sendRaw('get_all_label');
                    }
                }
                else {
                    // All probes silent — unit is in standby / powered off
                    if (this.state.power) {
                        this.state.power = false;
                        this.log.info(`[${this.config.host}] Altitude is unreachable (ping, telnet, http silent) — in standby.`);
                        this.emit('powerChange', false);
                    }
                    if (this.socket) {
                        this.disconnect();
                    }
                }
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                this.log.debug(`[${this.config.host}] Heartbeat polling error: ${msg}`);
            }
        }, this.config.heartbeatInterval * 1000);
    }
    // --- Protocol Parsing ---
    markUnitResponding() {
        if (this.awaitingResponse) {
            this.awaitingResponse = false;
            this.log.info(`[${this.config.host}] Trinnov Altitude is responding and ready`);
        }
        if (!this.state.power) {
            this.state.power = true;
            this.emit('powerChange', true);
            this.emit('connected');
        }
    }
    handleIncomingData(chunk) {
        this.buffer += chunk;
        const lines = this.buffer.split(/\r?\n/);
        // Keep incomplete last segment in the buffer
        this.buffer = lines.pop() || '';
        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) {
                continue;
            }
            this.markUnitResponding();
            this.emit('lineReceived', line);
            this.parseLine(line);
        }
    }
    parseLine(line) {
        this.log.debug(`[Trinnov RX] ${line}`);
        // Volume notifications: VOLUME -35.25 or DISPLAY_VOLUME -35.3
        const volMatch = line.match(/^VOLUME\s+([-+]?\d+(?:\.\d+)?)/i);
        if (volMatch) {
            const db = parseFloat(volMatch[1]);
            if (!isNaN(db)) {
                this.state.volume = db;
                this.emit('volumeChange', db, this.dbToPercentage(db));
            }
            return;
        }
        // Mute notifications: MUTE 0 or MUTE 1
        const muteMatch = line.match(/^MUTE\s+([01])/i);
        if (muteMatch) {
            const isMuted = muteMatch[1] === '1';
            this.state.mute = isMuted;
            this.emit('muteChange', isMuted);
            return;
        }
        // Dim notifications: DIM 0 or DIM 1
        const dimMatch = line.match(/^DIM\s+([01])/i);
        if (dimMatch) {
            const isDim = dimMatch[1] === '1';
            this.state.dim = isDim;
            this.emit('dimChange', isDim);
            return;
        }
        // Profile catalog clear
        if (/^PROFILES_CLEAR/i.test(line)) {
            this.state.profiles.clear();
            this.emit('profilesCatalogClear');
            return;
        }
        // Profile item catalog: PROFILE <id>: <name>
        const profileItemMatch = line.match(/^PROFILE\s+(\d+):\s*(.*)$/i);
        if (profileItemMatch) {
            const id = parseInt(profileItemMatch[1], 10);
            const name = profileItemMatch[2].trim();
            this.state.profiles.set(id, name);
            this.emit('profileDiscovered', id, name);
            return;
        }
        // Current Profile active: CURRENT_PROFILE <id> or PROFILE <id>
        const currentProfileMatch = line.match(/^(?:CURRENT_)?PROFILE\s+(\d+)$/i);
        if (currentProfileMatch) {
            const id = parseInt(currentProfileMatch[1], 10);
            this.state.currentProfileId = id;
            this.emit('profileChange', id, this.state.profiles.get(id) || `Profile ${id}`);
            return;
        }
        // Preset catalog clear
        if (/^LABELS_CLEAR/i.test(line)) {
            this.state.presets.clear();
            this.emit('presetsCatalogClear');
            return;
        }
        // Preset catalog item: LABEL <id>: <name>
        const presetItemMatch = line.match(/^LABEL\s+(\d+):\s*(.*)$/i);
        if (presetItemMatch) {
            const id = parseInt(presetItemMatch[1], 10);
            const name = presetItemMatch[2].trim();
            this.state.presets.set(id, name);
            this.emit('presetDiscovered', id, name);
            return;
        }
        // Current Preset active: CURRENT_PRESET <id> or PRESET <id>
        const currentPresetMatch = line.match(/^(?:CURRENT_)?PRESET\s+(\d+)$/i);
        if (currentPresetMatch) {
            const id = parseInt(currentPresetMatch[1], 10);
            this.state.currentPresetId = id;
            this.emit('presetChange', id, this.state.presets.get(id) || `Preset ${id}`);
            return;
        }
        // Bypass mode
        const bypassMatch = line.match(/^BYPASS\s+([01])/i);
        if (bypassMatch) {
            const isBypassed = bypassMatch[1] === '1';
            this.state.bypass = isBypassed;
            this.emit('bypassChange', isBypassed);
            return;
        }
        // Audio sync state
        const syncMatch = line.match(/^AUDIOSYNC\s+([01])/i);
        if (syncMatch) {
            this.state.audiosync = syncMatch[1] === '1';
            this.emit('audioSyncChange', this.state.audiosync);
            return;
        }
    }
    // --- Commands ---
    sendRaw(command) {
        if (!this.socket || this.socket.destroyed || this.isConnecting || !this.socket.writable) {
            this.log.debug(`[${this.config.host}] Cannot send '${command}', socket not connected`);
            return;
        }
        this.log.debug(`[Trinnov TX] ${command}`);
        this.socket.write(`${command}\r\n`);
    }
    /**
     * Power On via Wake-on-LAN (UDP magic packet).
     * Trinnov Altitude hardware completely shuts down network listening in standby,
     * so a WOL magic packet is required to wake it.
     */
    async powerOn() {
        this.log.info(`[${this.config.host}] Powering on Altitude...`);
        if (this.powerOffDisconnectTimer) {
            clearTimeout(this.powerOffDisconnectTimer);
            this.powerOffDisconnectTimer = undefined;
        }
        if (this.config.mac) {
            try {
                const wolResult = await this.sendWakeOnLan(this.config.mac);
                this.log.info(`[${this.config.host}] Wake-on-LAN magic packet burst sent to ${this.config.mac} ` +
                    `(${wolResult.packetsSent} packets -> ${wolResult.targets.join(', ')} on ports ${wolResult.ports.join(', ')})`);
                if (wolResult.errors.length > 0) {
                    this.log.debug(`[${this.config.host}] Some Wake-on-LAN targets reported errors: ${wolResult.errors.join('; ')}`);
                }
            }
            catch (err) {
                const error = err;
                this.log.error(`[${this.config.host}] Failed to send WOL packet: ${error.message}`);
            }
        }
        else {
            this.log.warn(`[${this.config.host}] No MAC address provided in Homebridge config for Wake-on-LAN; sleeping processor cannot wake.`);
        }
        // Attempt connecting immediately and poll until the unit starts responding
        this.connect();
        this.startResponsivenessPolling('start');
    }
    /**
     * Transmits the secured shutdown sequence over telnet.
     */
    sendPowerOffCommand() {
        return new Promise((resolve) => {
            const shutdownCommands = [
                'power off SECURED FHZMCH48FE',
                'power_off SECURED FHZMCH48FE',
                'power_off_SECURED_FHZMCH48FE',
                'power_off',
            ];
            const payload = shutdownCommands.map((cmd) => `${cmd}\r\n`).join('');
            if (this.socket && !this.socket.destroyed && !this.isConnecting) {
                this.log.info(`[Trinnov TX] Sending shutdown commands (CRLF):\n${shutdownCommands.join('\n')}`);
                this.socket.write(`id ${this.config.clientName}\r\n${payload}`, () => {
                    resolve();
                });
                return;
            }
            this.log.info(`[${this.config.host}] Connecting direct socket to send shutdown commands...`);
            const directSocket = new net.Socket();
            let settled = false;
            const finish = () => {
                if (!settled) {
                    settled = true;
                    try {
                        directSocket.removeAllListeners();
                        directSocket.destroy();
                    }
                    catch {
                        // ignore
                    }
                    resolve();
                }
            };
            directSocket.setTimeout(5000);
            directSocket.on('connect', () => {
                directSocket.write(`id ${this.config.clientName}\r\n${payload}`, () => {
                    setTimeout(finish, 800);
                });
            });
            directSocket.on('timeout', () => finish());
            directSocket.on('error', () => finish());
            directSocket.on('close', () => finish());
            directSocket.connect(this.config.port, this.config.host);
        });
    }
    /**
     * Power Off / Standby over TCP automation connection.
     */
    async powerOff() {
        this.log.info(`[${this.config.host}] Sending power off / standby to Altitude...`);
        await this.sendPowerOffCommand();
        // Poll with ping and telnet to verify when the unit actually stops responding
        this.startResponsivenessPolling('stop', 60000, 2000);
    }
    /**
     * Set master volume in decibels (e.g. -35.5 dB)
     */
    setVolumeDb(db) {
        const clampedDb = Math.min(this.config.maxVolumeDb, Math.max(this.config.minVolumeDb, db));
        this.log.debug(`[${this.config.host}] Setting volume to ${clampedDb.toFixed(1)} dB`);
        this.sendRaw(`volume ${clampedDb.toFixed(1)}`);
    }
    /**
     * Adjust master volume delta in decibels (e.g. +1.0 or -1.0 dB)
     */
    adjustVolumeDb(delta) {
        const sign = delta >= 0 ? '+' : '';
        this.log.debug(`[${this.config.host}] Adjusting volume delta: ${sign}${delta.toFixed(1)} dB`);
        this.sendRaw(`dvolume ${sign}${delta.toFixed(1)}`);
    }
    /**
     * Set volume by HomeKit percentage 0 - 100%
     */
    setVolumePercentage(percentage) {
        const db = this.percentageToDb(percentage);
        this.setVolumeDb(db);
    }
    /**
     * Mute control
     */
    setMute(mute) {
        this.log.info(`[${this.config.host}] Setting mute: ${mute}`);
        this.sendRaw(`mute ${mute ? 1 : 0}`);
    }
    toggleMute() {
        this.sendRaw('mute 2');
    }
    /**
     * Dim control (-20 dB attenuation toggle)
     */
    setDim(dim) {
        this.sendRaw(`dim ${dim ? 1 : 0}`);
    }
    /**
     * Select Input / Profile by index
     */
    setProfile(profileIndex) {
        this.log.info(`[${this.config.host}] Switching to profile/input: ${profileIndex}`);
        this.sendRaw(`profile ${profileIndex}`);
    }
    /**
     * Recall Preset by index
     */
    setPreset(presetIndex) {
        this.log.info(`[${this.config.host}] Recalling preset: ${presetIndex}`);
        this.sendRaw(`loadp ${presetIndex}`);
        this.sendRaw(`preset ${presetIndex}`);
    }
    /**
     * Optimizer Bypass toggle
     */
    setBypass(bypass) {
        this.sendRaw(`bypass ${bypass ? 1 : 0}`);
    }
    // --- Math Utilities ---
    dbToPercentage(db) {
        const min = this.config.minVolumeDb;
        const max = this.config.maxVolumeDb;
        if (db <= min) {
            return 0;
        }
        if (db >= max) {
            return 100;
        }
        const percent = Math.round(((db - min) / (max - min)) * 100);
        return Math.min(100, Math.max(0, percent));
    }
    percentageToDb(percent) {
        const min = this.config.minVolumeDb;
        const max = this.config.maxVolumeDb;
        const clampedPercent = Math.min(100, Math.max(0, percent));
        const db = min + (clampedPercent / 100) * (max - min);
        return Math.round(db * 2) / 2; // round to nearest 0.5 dB
    }
    // --- Wake On Lan Implementation ---
    sendMagicPacketToTarget(magicPacket, target, ports) {
        return new Promise((resolve) => {
            const socket = dgram.createSocket('udp4');
            let settled = false;
            const targetLabel = target.localAddress
                ? `${target.broadcastAddress} via ${target.interfaceName ? `${target.interfaceName}/` : ''}${target.localAddress}`
                : target.broadcastAddress;
            const finish = (sent, errors) => {
                if (!settled) {
                    settled = true;
                    try {
                        socket.close();
                    }
                    catch {
                        // ignore
                    }
                    resolve({ sent, errors });
                }
            };
            socket.once('error', (err) => {
                finish(0, [`${targetLabel}: ${err.message}`]);
            });
            const onBound = () => {
                try {
                    socket.setBroadcast(true);
                }
                catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    finish(0, [`${targetLabel} (setBroadcast): ${msg}`]);
                    return;
                }
                let remaining = ports.length;
                let sent = 0;
                const errors = [];
                if (remaining === 0) {
                    finish(0, []);
                    return;
                }
                for (const port of ports) {
                    socket.send(magicPacket, 0, magicPacket.length, port, target.broadcastAddress, (err) => {
                        if (err) {
                            errors.push(`${targetLabel}:${port}: ${err.message}`);
                        }
                        else {
                            sent += 1;
                        }
                        remaining -= 1;
                        if (remaining === 0) {
                            finish(sent, errors);
                        }
                    });
                }
            };
            try {
                if (target.localAddress) {
                    socket.bind(0, target.localAddress, onBound);
                }
                else {
                    socket.bind(0, onBound);
                }
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                finish(0, [`${targetLabel} (bind): ${msg}`]);
            }
        });
    }
    async sendWakeOnLan(macAddress, options = {}) {
        const cleanMac = macAddress.replace(/[^0-9a-fA-F]/g, '');
        if (cleanMac.length !== 12) {
            throw new Error(`Invalid MAC address: "${macAddress}"`);
        }
        const macBuffer = Buffer.from(cleanMac, 'hex');
        // 6 bytes of 0xFF followed by 16 repetitions of target MAC (102 bytes)
        const magicPacket = Buffer.alloc(6 + 16 * 6);
        magicPacket.fill(0xff, 0, 6);
        for (let i = 0; i < 16; i++) {
            macBuffer.copy(magicPacket, 6 + i * 6);
        }
        const ports = options.ports && options.ports.length > 0 ? options.ports : [9, 7];
        const burstCount = Math.max(1, options.burstCount ?? 3);
        const burstIntervalMs = Math.max(0, options.burstIntervalMs ?? 150);
        const targets = options.targets && options.targets.length > 0
            ? options.targets
            : resolveWolTargets(this.config.host);
        let packetsSent = 0;
        const succeededTargets = new Set();
        const allErrors = new Set();
        for (let round = 0; round < burstCount; round++) {
            if (round > 0 && burstIntervalMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, burstIntervalMs));
            }
            const results = await Promise.all(targets.map(async (target) => {
                const res = await this.sendMagicPacketToTarget(magicPacket, target, ports);
                return { target, ...res };
            }));
            for (const res of results) {
                packetsSent += res.sent;
                if (res.sent > 0) {
                    const label = res.target.localAddress
                        ? `${res.target.broadcastAddress} (${res.target.interfaceName ? `${res.target.interfaceName}/` : ''}${res.target.localAddress})`
                        : res.target.broadcastAddress;
                    succeededTargets.add(label);
                }
                for (const errMsg of res.errors) {
                    allErrors.add(errMsg);
                }
            }
        }
        if (packetsSent === 0) {
            const detail = allErrors.size > 0 ? [...allErrors].join('; ') : 'no broadcast targets available';
            throw new Error(`All Wake-on-LAN broadcast attempts failed: ${detail}`);
        }
        return {
            mac: macAddress,
            targets: [...succeededTargets],
            ports,
            burstCount,
            packetsSent,
            errors: [...allErrors],
        };
    }
}
exports.TrinnovClient = TrinnovClient;
//# sourceMappingURL=trinnovClient.js.map