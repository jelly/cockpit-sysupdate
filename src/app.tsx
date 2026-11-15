/*
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import React, { useCallback, useEffect, useState } from 'react';

import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Button } from "@patternfly/react-core/dist/esm/components/Button/index.js";
import { Card, CardHeader, CardTitle, CardBody } from "@patternfly/react-core/dist/esm/components/Card";
import { Icon } from "@patternfly/react-core/dist/esm/components/Icon/index.js";
import { Page, PageSection, } from "@patternfly/react-core/dist/esm/components/Page";
import { Spinner } from "@patternfly/react-core/dist/esm/components/Spinner/index.js";
import { Gallery } from "@patternfly/react-core/dist/esm/layouts/Gallery/index.js";
import { ArrowCircleUpIcon } from '@patternfly/react-icons/dist/esm/icons/arrow-circle-up-icon.js';
import { CheckIcon } from '@patternfly/react-icons/dist/esm/icons/check-icon.js';
import { ExclamationCircleIcon } from '@patternfly/react-icons/dist/esm/icons/exclamation-circle-icon.js';
import { ExclamationTriangleIcon } from '@patternfly/react-icons/dist/esm/icons/exclamation-triangle-icon.js';
import { InfoCircleIcon } from '@patternfly/react-icons/dist/esm/icons/info-circle-icon.js';
import { LockIcon } from '@patternfly/react-icons/dist/esm/icons/lock-icon.js';
import { Flex, FlexItem } from "@patternfly/react-core/dist/esm/layouts/Flex/index.js";
import { List, ListItem } from "@patternfly/react-core/dist/esm/components/List";

import cockpit from 'cockpit';

import { EmptyStatePanel } from "cockpit-components-empty-state";
import { ShutdownModal } from "cockpit-components-shutdown";
import { ListingTable } from "cockpit-components-table";
import { useDialogs } from "dialogs";
import { useEvent } from "hooks";
import { superuser } from "superuser";

import { isRebootPending, isVersionIncomplete, setFeatureEnabled, varlinkCall } from './client';

const _ = cockpit.gettext;

interface TargetIdentifier {
    class: "machine" | "portable" | "sysext" | "confext" | "host" | "component";
    name?: string;
}

interface Target {
    id: TargetIdentifier;
    currentVersion?: string;
    currentVersionIsPending?: boolean;
}

interface CheckNewReply {
    available: string;
}

interface Feature {
    id: string;
    description?: string;
    documentation?: string[];
    appStream?: string[];
    enabled: boolean;
    suggested?: boolean;
    transfers?: string[];
}

type UpdateCheck =
    | { state: "loading" }
    | { state: "failed", message: string }
    | { state: "done", available: string | null };

const EmptyStatePage = (props: React.ComponentProps<typeof EmptyStatePanel>) => (
    <Page className='pf-m-no-sidebar'>
        <PageSection hasBodyWrapper={false}>
            <EmptyStatePanel {...props} />
        </PageSection>
    </Page>
);

interface StatusItem {
    key: string;
    icon: React.ReactNode;
    message: string;
    action?: React.ReactNode;
}

const SysUpdateStatus = ({ target }: { target: Target }) => {
    const Dialogs = useDialogs();
    const [check, setCheck] = useState<UpdateCheck>({ state: "loading" });
    const [rebootPending, setRebootPending] = useState(false);
    const [incomplete, setIncomplete] = useState(false);

    useEffect(() => {
        isRebootPending().then(setRebootPending);
    }, []);

    useEffect(() => {
        if (target.currentVersion) {
            isVersionIncomplete(target.currentVersion)
                    .then(setIncomplete)
                    .catch(err => console.warn("Describe failed:", err));
        }
    }, [target.currentVersion]);

    useEffect(() => {
        varlinkCall<CheckNewReply>('io.systemd.SysUpdate.CheckNew', { target: target.id })
                .then(reply => setCheck({ state: "done", available: reply.available }))
                .catch(err => {
                    if (err?.name === "io.systemd.SysUpdate.NoUpdateNeeded") {
                        setCheck({ state: "done", available: null });
                    } else {
                        console.error("CheckNew failed:", err.name, err.parameters);
                        setCheck({ state: "failed", message: err.message });
                    }
                });
    }, [target.id]);

    const statusItems: StatusItem[] = [];

    if (target.currentVersionIsPending || rebootPending) {
        const message = target.currentVersion
            ? cockpit.format(_("Reboot required to activate version $0"), target.currentVersion)
            : _("Reboot required to activate the installed update");
        statusItems.push({
            key: "reboot-required",
            icon: <Icon status="warning"><ExclamationTriangleIcon /></Icon>,
            message,
            action: (
                <Button variant="link" isInline id="sysupdate-reboot" onClick={() => Dialogs.show(<ShutdownModal />)}>
                    {_("Reboot")}
                </Button>
            ),
        });
    }

    if (incomplete) {
        statusItems.push({
            key: "incomplete",
            icon: <Icon status="info"><InfoCircleIcon /></Icon>,
            message: _("Some enabled features are not installed yet"),
        });
    }

    if (check.state === "loading") {
        statusItems.push({
            key: "checking",
            icon: <Spinner size="md" />,
            message: _("Checking for updates…"),
        });
    } else if (check.state === "failed") {
        statusItems.push({
            key: "check-failed",
            icon: <Icon status="danger"><ExclamationCircleIcon /></Icon>,
            message: cockpit.format(_("Checking for updates failed: $0"), check.message),
        });
    } else if (check.available) {
        statusItems.push({
            key: "update-available",
            icon: <Icon status="info"><ArrowCircleUpIcon /></Icon>,
            message: cockpit.format(_("Update $0 available"), check.available),
        });
    } else {
        statusItems.push({
            key: "up-to-date",
            icon: <Icon status="success"><CheckIcon /></Icon>,
            message: _("System is up to date"),
        });
    }

    return (
        <Card className="ct-card-info" id="sysupdate-status">
            <CardHeader>
                <CardTitle component="h2">{_("Status")}</CardTitle>
            </CardHeader>
            <CardBody>
                <List isPlain>
                    {statusItems.map(item => (
                        <ListItem key={item.key}>
                            <Flex flexWrap={{ default: 'nowrap' }}>
                                <FlexItem>{item.icon}</FlexItem>
                                <FlexItem>{item.message}</FlexItem>
                                {item.action && <FlexItem>{item.action}</FlexItem>}
                            </Flex>
                        </ListItem>
                    ))}
                </List>
            </CardBody>
        </Card>
    );
};

const SysUpdateConfiguration = () => {
    // Allow configuring auto updates https://handbook.teamsbc.org/maintenance/makalu/updating.html#automatic-updates
    return (
        <Card className="ct-card-info" id="sysupdate-configuration">
            <CardHeader>
                <CardTitle component="h2">{_("Configuration")}</CardTitle>
            </CardHeader>
            <CardBody>
                <p>Unsupported</p>
            </CardBody>
        </Card>
    );
};

const SysUpdateFeatureList = ({ target, onApplied }: { target: TargetIdentifier, onApplied: () => void }) => {
    const [features, setFeatures] = useState<Feature[] | null>(null);
    // feature id → wanted enabled state, only for features whose checkbox differs from the current state
    const [pending, setPending] = useState<Map<string, boolean>>(new Map());
    const [applying, setApplying] = useState(false);
    const [error, setError] = useState<{ title: string, details: string } | null>(null);

    const loadFeatures = useCallback(() => {
        varlinkCall<{ features: Feature[] }>('io.systemd.SysUpdate.ListFeatures', { target })
                .then(({ features }) => setFeatures(features))
                .catch(err => {
                    console.error("ListFeatures failed:", err.name, err.parameters);
                    setFeatures([]);
                    setError({ title: _("Failed to load features"), details: err.message });
                });
    }, [target]);

    useEffect(loadFeatures, [loadFeatures]);

    const onSelect = (_event: unknown, isSelected: boolean, rowIndex: number) => {
        const feature = features?.[rowIndex];
        if (!feature)
            return;
        setPending(prev => {
            const next = new Map(prev);
            if (isSelected === feature.enabled)
                next.delete(feature.id);
            else
                next.set(feature.id, isSelected);
            return next;
        });
    };

    const apply = async () => {
        setApplying(true);
        setError(null);
        try {
            for (const [id, enabled] of pending)
                await setFeatureEnabled(id, enabled);
            setPending(new Map());
            onApplied();
        } catch (err) {
            console.error("Changing features failed:", err);
            setError({
                title: _("Failed to apply feature changes"),
                details: (err as { message?: string }).message || String(err),
            });
        } finally {
            setApplying(false);
            loadFeatures();
        }
    };

    const applyButton = (
        <Button
                variant="primary"
                id="features-apply"
                isDisabled={pending.size === 0 || applying}
                isLoading={applying}
                onClick={apply}
        >
            {_("Apply")}
        </Button>
    );

    return (
        <Card id="features">
            <CardHeader actions={{ actions: applyButton }}>
                <CardTitle component="h2">{_("Features")}</CardTitle>
            </CardHeader>
            {error &&
                <CardBody>
                    <Alert variant="danger" isInline title={error.title}>{error.details}</Alert>
                </CardBody>}
            {features && features.length > 0 &&
                <CardBody>
                    <p id="features-hint">{_("Changes take effect with the next system update.")}</p>
                </CardBody>}
            <ListingTable
                aria-label={_("Features")}
                {...(features === null && { loading: _("Loading features…") })}
                emptyCaption={_("No features available")}
                columns={[_("Name"), _("Description"), _("State")]}
                onSelect={onSelect}
                rows={(features ?? []).map(f => ({
                    props: { key: f.id, "data-feature": f.id },
                    selected: pending.get(f.id) ?? f.enabled,
                    columns: [
                        { title: f.id },
                        { title: f.description },
                        { title: f.enabled ? _("Enabled") : _("Disabled") },
                    ],
                }))}
            />
        </Card>
    );
};

const SysUpdateOverview = () => {
    // undefined: still loading; null: no host target configured
    const [host, setHost] = useState<Target | null | undefined>(undefined);
    const [error, setError] = useState<string | null>(null);
    // bumped after features changed, to re-check the status
    const [generation, setGeneration] = useState(0);

    useEffect(() => {
        varlinkCall<{ targets: Target[] }>('io.systemd.SysUpdate.ListTargets')
                .then(({ targets }) => setHost(targets.find(t => t.id.class === "host") ?? null))
                .catch(err => {
                    console.error("ListTargets failed:", err.name, err.parameters);
                    setError(err.message);
                });
    }, []);

    if (error)
        return <EmptyStatePage icon={ExclamationCircleIcon} title={_("Failed to load update information")} paragraph={error} />;
    if (host === undefined)
        return <EmptyStatePage loading />;
    if (host === null) {
        return (
            <EmptyStatePage
                title={_("System updates are not configured")}
                paragraph={_("There is no update configuration for the host system in /usr/lib/sysupdate.d.")}
            />
        );
    }

    return (
        <Page className='pf-m-no-sidebar'>
            <PageSection hasBodyWrapper={false} variant="secondary">
                <Gallery hasGutter className="ct-cards-grid">
                    <SysUpdateStatus key={generation} target={host} />
                    <SysUpdateConfiguration />
                    <SysUpdateFeatureList target={host.id} onApplied={() => setGeneration(g => g + 1)} />
                </Gallery>
            </PageSection>
        </Page>
    );
};

export const Application = () => {
    useEvent(superuser, "changed");

    if (superuser.allowed)
        return <SysUpdateOverview />;

    if (superuser.allowed === null)
        return <EmptyStatePage loading />;

    return (
        <EmptyStatePage
            icon={LockIcon}
            title={_("Administrative access required")}
            paragraph={_("Viewing and changing system updates requires administrative access.")}
        />
    );
};
