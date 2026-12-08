import { EventEmitter } from 'node:events';
import { type NetworkInterfaceInfo } from 'node:os';
export interface TrinnovClientConfig {
    host: string;
    port?: number;
    mac?: string;
    clientName?: string;
    reconnectInterval?: number;
    heartbeatInterval?: number;
    minVolumeDb?: number;
    maxVolumeDb?: number;
}
export interface TrinnovSource {
    id: number;
    name: string;
}
export interface TrinnovPreset {
    id: number;
    name: string;
}
export interface TrinnovState {
    power: boolean;
    volume: number;
    mute: boolean;
    dim: boolean;
    currentProfileId: number | null;
    currentPresetId: number | null;
    bypass: boolean;
    profiles: Map<number, string>;
    presets: Map<number, string>;
    audiosync: boolean;
}
export interface LoggerLike {
    info(message: string, ...parameters: unknown[]): void;
    warn(message: string, ...parameters: unknown[]): void;
    error(message: string, ...parameters: unknown[]): void;
    debug(message: string, ...parameters: unknown[]): void;
}
export interface ResolvePingPathOptions {
    configuredPath?: string;
    envPath?: string;
    isExecutable?: (candidatePath: string) => boolean;
}
export interface WolTarget {
    broadcastAddress: string;
    localAddress?: string;
    interfaceName?: string;
}
export interface SendWakeOnLanOptions {
    ports?: number[];
    burstCount?: number;
    burstIntervalMs?: number;
    targets?: WolTarget[];
}
export interface SendWakeOnLanResult {
    mac: string;
    targets: string[];
    ports: number[];
    burstCount: number;
    packetsSent: number;
    errors: string[];
}
/**
 * Computes the directed IPv4 subnet broadcast address from an interface IP and netmask
 * (e.g. `172.16.1.24` + `255.255.255.0` -> `172.16.1.255`).
 */
export declare function computeIpv4BroadcastAddress(ip: string, netmask: string): string | null;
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
export declare function resolveWolTargets(targetHost?: string, interfaces?: NodeJS.Dict<NetworkInterfaceInfo[]>): WolTarget[];
/**
 * Resolves the `ping` binary across `PATH` and standard macOS/Linux system directories
 * so ICMP checks continue to work when Homebridge runs inside a restricted Child Bridge,
 * launchd, systemd, or Docker environment.
 */
export declare function resolvePingPath(options?: ResolvePingPathOptions): string | null;
/**
 * Validates that an IPv4 address has exactly 4 octets between 0 and 255.
 * Also permits standard RFC 1123 hostnames (e.g. altitude.local).
 */
export declare function validateTrinnovHost(host: string): {
    valid: boolean;
    reason?: string;
};
export declare class TrinnovClient extends EventEmitter {
    private readonly log;
    private socket;
    private isConnecting;
    private isDestroyed;
    private buffer;
    private reconnectTimer?;
    private heartbeatTimer?;
    private pingIntervalTimer?;
    private transitionTimer?;
    private powerOffDisconnectTimer?;
    private awaitingResponse;
    readonly config: Required<TrinnovClientConfig>;
    state: TrinnovState;
    constructor(config: TrinnovClientConfig, log: LoggerLike);
    start(): void;
    stop(): void;
    restart(): void;
    private clearTimers;
    isConnected(): boolean;
    /**
     * Performs an ICMP ping against the Trinnov host.
     */
    pingHost(timeoutMs?: number): Promise<boolean>;
    /**
     * Probes whether a TCP port (e.g. 44100 telnet or 80 http) connects.
     * When Trinnov is in standby, the processor OS is completely shut down and all TCP ports reject/timeout.
     */
    checkTcpPort(port: number, timeoutMs?: number): Promise<boolean>;
    /**
     * Actively checks whether the unit is responding via ICMP ping and HTTP (port 80),
     * without opening extra throwaway TCP connections to the automation port (44100).
     *
     * Trinnov Altitude's automation server enforces a strict concurrent-client limit and
     * can stall subsequent clients (such as companion plugins like homebridge-pulse8-appletv-cec)
     * if raw sockets connect to port 44100 and drop without a graceful `bye`.
     */
    probeUnitReachability(timeoutMs?: number): Promise<{
        responding: boolean;
        ping: boolean;
        telnet: boolean;
        http: boolean;
    }>;
    checkIfResponding(timeoutMs?: number): Promise<boolean>;
    /**
     * Rapidly polls during start / stop / restart transitions to detect as soon as the unit
     * starts or stops responding.
     */
    private startResponsivenessPolling;
    private connect;
    private disconnect;
    private handleSocketClose;
    private startHeartbeat;
    private markUnitResponding;
    private handleIncomingData;
    private parseLine;
    sendRaw(command: string): void;
    /**
     * Power On via Wake-on-LAN (UDP magic packet).
     * Trinnov Altitude hardware completely shuts down network listening in standby,
     * so a WOL magic packet is required to wake it.
     */
    powerOn(): Promise<void>;
    /**
     * Transmits the secured shutdown sequence over telnet.
     */
    sendPowerOffCommand(): Promise<void>;
    /**
     * Power Off / Standby over TCP automation connection.
     */
    powerOff(): Promise<void>;
    /**
     * Set master volume in decibels (e.g. -35.5 dB)
     */
    setVolumeDb(db: number): void;
    /**
     * Adjust master volume delta in decibels (e.g. +1.0 or -1.0 dB)
     */
    adjustVolumeDb(delta: number): void;
    /**
     * Set volume by HomeKit percentage 0 - 100%
     */
    setVolumePercentage(percentage: number): void;
    /**
     * Mute control
     */
    setMute(mute: boolean): void;
    toggleMute(): void;
    /**
     * Dim control (-20 dB attenuation toggle)
     */
    setDim(dim: boolean): void;
    /**
     * Select Input / Profile by index
     */
    setProfile(profileIndex: number): void;
    /**
     * Recall Preset by index
     */
    setPreset(presetIndex: number): void;
    /**
     * Optimizer Bypass toggle
     */
    setBypass(bypass: boolean): void;
    dbToPercentage(db: number): number;
    percentageToDb(percent: number): number;
    private sendMagicPacketToTarget;
    sendWakeOnLan(macAddress: string, options?: SendWakeOnLanOptions): Promise<SendWakeOnLanResult>;
}
