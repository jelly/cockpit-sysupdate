/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

const SOCKET = "/run/systemd/io.systemd.SysUpdate";

export function varlinkCall<T = Record<string, unknown>>(method: string, parameters = {}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const ch = cockpit.channel({ payload: "stream", unix: SOCKET, superuser: "require", binary: true });
        const decoder = new TextDecoder();
        let buf = "";
        let done = false;

        ch.addEventListener("message", (_ev, data) => {
            buf += decoder.decode(data, { stream: true });
            const nul = buf.indexOf("\0");

            if (nul < 0) return;

            const reply = JSON.parse(buf.slice(0, nul));
            done = true;
            ch.close();
            if (reply.error) {
                reject(Object.assign(new Error(reply.error), { name: reply.error, parameters: reply.parameters }));
            } else {
                resolve(reply.parameters ?? {});
            }
        });

        ch.addEventListener("close", (_ev, opts) => {
            if (!done)
                reject(new Error(opts.problem?.toString() || "connection closed without reply"));
        });
        ch.send(new TextEncoder().encode(JSON.stringify({ method, parameters }) + "\0"));
    });
}

const TARGET_IFACE = "org.freedesktop.sysupdate1.Target";

async function withHostTarget<T>(fn: (client: cockpit.DBusClient, path: string) => Promise<T>): Promise<T> {
    const client = cockpit.dbus("org.freedesktop.sysupdate1", { bus: "system", superuser: "require" });
    try {
        const [targets] = await client.call("/org/freedesktop/sysupdate1",
                                            "org.freedesktop.sysupdate1.Manager", "ListTargets", []) as [[string, string, string][]];
        const host = targets.find(([cls]) => cls === "host");

        if (!host)
            throw new Error("sysupdate has no host target");

        return await fn(client, host[2]);
    } finally {
        client.close();
    }
}

// Varlink has no method to enable features, so use sysupdated's D-Bus API
export function setFeatureEnabled(feature: string, enabled: boolean): Promise<void> {
    return withHostTarget(async (client, path) => {
        await client.call(path, TARGET_IFACE, "SetFeatureEnabled", [feature, enabled ? 1 : 0, 0]);
    });
}

// An installed version is "incomplete" when transfers are missing, e.g. of a just-enabled feature.
// Varlink has no equivalent, and CheckNew() doesn't report it either.
export function isVersionIncomplete(version: string): Promise<boolean> {
    return withHostTarget(async (client, path) => {
        const OFFLINE = 1; // don't contact the update server
        const [json] = await client.call(path, TARGET_IFACE, "Describe", [version, OFFLINE]) as [string];
        return JSON.parse(json).incomplete === true;
    });
}

// TODO: varlink ListTargets() reports currentVersionIsPending: false for the host even when
// `systemd-sysupdate pending` says a reboot is needed.
export async function isRebootPending(): Promise<boolean> {
    try {
        await cockpit.spawn(["/usr/lib/systemd/systemd-sysupdate", "pending"],
                            { superuser: "require", err: "ignore" });
        return true;
    } catch (ex) {
        if ((ex as cockpit.ProcessError).exit_status == null)
            console.warn("systemd-sysupdate pending failed:", ex);
        return false;
    }
}
