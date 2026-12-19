const CallbackAttributeSubscriber = require("../../entities/CallbackAttributeSubscriber");
const ErrorStateValetudoEvent = require("../../valetudo_events/events/ErrorStateValetudoEvent");
const Logger = require("../../Logger");
const {rules} = require("./DreameHiddenRoomRecovery");
const {sleep} = require("../../utils/misc");
const {StatusStateAttribute} = require("../../entities/state/attributes");

class DreameMapChangeCleaningTaskMonitor {
    /**
     * @param {object} options
     * @param {import("./DreameValetudoRobot")} options.robot
     * @param {object} options.actions
     * @param {() => Promise<void>} options.actions.start
     * @param {() => Promise<void>} options.actions.stop
     * @param {() => Promise<void>} options.actions.home
     * @param {import("./capabilities/DreameSegmentPreferencesApplyControlCapability")} options.segmentPreferencesApplyControl
     * @param {(mapId: string) => Promise<void>} [options.selectMap]
     * @param {() => Promise<boolean>} [options.hasNoCleaningProgress]
     * @param {number} [options.pollIntervalMs]
     * @param {number} [options.stopTimeoutMs]
     * @param {number} [options.returnToDockTimeoutMs]
     * @param {number} [options.preferenceTimeoutMs]
     * @param {number} [options.maxFullCleanupMapChanges]
     */
    constructor(options) {
        this.robot = options.robot;
        this.actions = options.actions;
        this.selectMap = options.selectMap;
        this.hasNoCleaningProgress = options.hasNoCleaningProgress;
        this.segmentPreferencesApplyControl = options.segmentPreferencesApplyControl;
        this.pollIntervalMs = options.pollIntervalMs ?? 1_000;
        this.stopTimeoutMs = options.stopTimeoutMs ?? 120_000;
        this.returnToDockTimeoutMs = options.returnToDockTimeoutMs ?? 900_000;
        this.preferenceTimeoutMs = options.preferenceTimeoutMs ?? 30_000;
        this.maxFullCleanupMapChanges = options.maxFullCleanupMapChanges ?? 3;

        this.operation = null;
        this.commandGeneration = 0;
        this.startQueue = Promise.resolve();
        this.inFlightStartPromise = undefined;
        this.pendingTransition = Promise.resolve();
        this.pendingControlCommand = Promise.resolve();

        this.statusSubscriber = new CallbackAttributeSubscriber((eventType, status) => {
            if (status instanceof StatusStateAttribute) {
                this.handleStatusUpdate(status);
            }
        });
        this.robot.state.subscribe(this.statusSubscriber, {
            attributeClass: StatusStateAttribute.name
        });
        this.robot.onMapUpdated(() => {
            this.handleMapUpdate();
        });
    }

    /**
     * @returns {Promise<void>}
     */
    startOrResumeFullCleanup() {
        const commandGeneration = this.commandGeneration;
        const pendingControlCommand = this.pendingControlCommand;

        return this.enqueueStart(async () => {
            await pendingControlCommand;

            if (commandGeneration !== this.commandGeneration) {
                return;
            }

            this.cancelRouteFaultCheck();
            if (this.operation?.phase === DreameMapChangeCleaningTaskMonitor.PHASE.HANDLING_MAP_CHANGE) {
                if (this.operation.kind === DreameMapChangeCleaningTaskMonitor.OPERATION_KIND.FULL) {
                    return;
                }

                this.operation.fullStartRequested = true;
                await this.pendingTransition;

                if (
                    commandGeneration !== this.commandGeneration ||
                    this.operation?.phase === DreameMapChangeCleaningTaskMonitor.PHASE.HANDLING_MAP_CHANGE
                ) {
                    return;
                }
            }

            try {
                await this.robot.pollState();
            } catch (e) {
                Logger.debug("Unable to poll Dreame state before START", e);
            }

            if (commandGeneration !== this.commandGeneration) {
                return;
            }

            const status = this.getStatus();
            this.cancelRouteFaultCheck();

            if (this.operation?.phase === DreameMapChangeCleaningTaskMonitor.PHASE.HANDLING_MAP_CHANGE) {
                return;
            }

            if (status?.flag === StatusStateAttribute.FLAG.RESUMABLE || this.operation !== null) {
                await this.runStart(this.operation, this.actions.start);
                return;
            }

            const segmentPreferencesEnabled = await this.segmentPreferencesApplyControl.isEnabled();

            if (commandGeneration !== this.commandGeneration) {
                return;
            }

            const operation = this.fullCleanup(DreameMapChangeCleaningTaskMonitor.PHASE.AWAITING_ACTIVE, segmentPreferencesEnabled);
            await this.startOperation(operation, this.actions.start);
        });
    }

    cancelRouteFaultCheck() {
        if (this.operation?.phase === DreameMapChangeCleaningTaskMonitor.PHASE.HANDLING_MAP_CHANGE &&
            this.operation.hiddenRooms && this.getStatus()?.metaData?.dreameRouteOnlyFault) {
            this.clearOperation(this.operation);
        }
    }

    async trackFirmwareFullCleanup() {
        if (this.operation !== null) {
            return;
        }

        const operation = this.fullCleanup(DreameMapChangeCleaningTaskMonitor.PHASE.RUNNING);
        Logger.info("Tracking firmware-initiated Dreame full cleanup", {mapId: operation.mapId});
        await this.startOperation(operation, async () => {
            operation.segmentPreferencesEnabled = await this.segmentPreferencesApplyControl.isEnabled();
        });
    }

    /**
     * @private
     * @param {string} phase
     * @param {boolean} [segmentPreferencesEnabled]
     */
    fullCleanup(phase, segmentPreferencesEnabled) {
        const mapId = this.robot.getCurrentDreameSavedMapId();
        const roomRules = Number.isSafeInteger(mapId) && this.selectMap ?
            rules(this.robot.config).filter(rule => rule.mapId === String(mapId)) :
            [];
        return {
            ...(roomRules.length > 0 ? {hiddenRooms: {
                rules: roomRules,
                startedAt: Date.now(),
                initialEpoch: this.robot.state.map?.metaData?.dreameMapId
            }} : {}),
            kind: DreameMapChangeCleaningTaskMonitor.OPERATION_KIND.FULL,
            phase: phase,
            segmentPreferencesEnabled: segmentPreferencesEnabled,
            mapId: mapId,
            targetMapId: undefined,
            seenActive: phase === DreameMapChangeCleaningTaskMonitor.PHASE.RUNNING,
            mapChangeCount: 0
        };
    }

    /**
     * @param {object} options
     * @param {"segment"|"zone"} options.taskType
     * @param {() => Promise<void>} options.start
     * @returns {Promise<void>}
     */
    startMapRelativeCleanup(options) {
        this.cancelRouteFaultCheck();
        if (this.operation?.phase === DreameMapChangeCleaningTaskMonitor.PHASE.HANDLING_MAP_CHANGE) {
            return Promise.reject(new Error("Cannot start a map-relative cleanup while handling a saved-map change."));
        }

        const pendingCommands = this.cancelAndWaitForCommands();
        const commandGeneration = this.commandGeneration;

        return this.enqueueStart(async () => {
            await pendingCommands;

            if (commandGeneration !== this.commandGeneration) {
                return;
            }

            await this.startOperation({
                kind: DreameMapChangeCleaningTaskMonitor.OPERATION_KIND.MAP_RELATIVE,
                taskType: options.taskType,
                phase: DreameMapChangeCleaningTaskMonitor.PHASE.AWAITING_ACTIVE,
                mapId: this.robot.getCurrentDreameSavedMapId(),
                targetMapId: undefined,
                seenActive: false
            }, options.start);
        });
    }

    /**
     * @returns {Promise<void>}
     */
    stop() {
        return this.sendControlCommand(() => this.actions.stop());
    }

    home() {
        return this.sendControlCommand(() => this.actions.home());
    }

    /**
     * @private
     * @param {() => Promise<void>} send
     */
    sendControlCommand(send) {
        const command = this.cancelAndWaitForCommands().then(send);
        this.pendingControlCommand = command.catch(() => undefined);
        return command;
    }

    /**
     * @returns {Promise<void>}
     */
    async awaitPendingTransition() {
        await this.pendingTransition;
    }

    /**
     * @private
     * @param {() => Promise<void>} fn
     * @returns {Promise<void>}
     */
    enqueueStart(fn) {
        const result = this.startQueue.then(fn);

        this.startQueue = result.catch(() => undefined);

        return result;
    }

    /**
     * @private
     * @param {object|null} operation
     * @param {() => Promise<void>} start
     * @returns {Promise<void>}
     */
    async runStart(operation, start) {
        const startPromise = start();

        this.inFlightStartPromise = startPromise;

        if (operation) {
            operation.startPromise = startPromise;
        }

        try {
            await startPromise;
        } finally {
            if (this.inFlightStartPromise === startPromise) {
                this.inFlightStartPromise = undefined;
            }

            if (operation?.startPromise === startPromise) {
                operation.startPromise = undefined;
            }
        }
    }

    /**
     * @private
     * @param {object} operation
     * @param {() => Promise<void>} start
     */
    async startOperation(operation, start) {
        this.operation = operation;
        try {
            await this.runStart(operation, start);
        } catch (e) {
            this.clearOperation(operation);
            throw e;
        }
    }

    /**
     * @private
     */
    cancelAndWaitForCommands() {
        this.commandGeneration++;
        this.operation = null;
        return Promise.all([
            this.inFlightStartPromise?.catch(() => undefined),
            this.pendingTransition,
            this.pendingControlCommand
        ]);
    }

    /**
     * @private
     * @param {object} operation
     */
    clearOperation(operation) {
        if (this.isCurrentOperation(operation)) {
            this.operation = null;
        }
    }

    /**
     * @private
     * @param {object} operation
     * @returns {boolean}
     */
    isCurrentOperation(operation) {
        return this.operation === operation;
    }

    /**
     * @private
     * @returns {import("../../entities/state/attributes/StatusStateAttribute")|null}
     */
    getStatus() {
        return this.robot.state.getFirstMatchingAttributeByConstructor(StatusStateAttribute);
    }

    /**
     * @private
     * @param {import("../../entities/state/attributes/StatusStateAttribute")} status
     */
    handleStatusUpdate(status) {
        const operation = this.operation;

        if (operation === null) {
            return;
        }
        if (operation.phase === DreameMapChangeCleaningTaskMonitor.PHASE.HANDLING_MAP_CHANGE) {
            // Until we issue our own stop, a terminal status ends the original clean.
            if (operation.hiddenRooms &&
                !DreameMapChangeCleaningTaskMonitor.IS_HIDDEN_ROOM_CANDIDATE_FAULT(status) &&
                !DreameMapChangeCleaningTaskMonitor.IS_FULL_CLEANING_STATUS(status)) {
                this.clearOperation(operation);
            }
            return;
        }

        if (operation.phase === DreameMapChangeCleaningTaskMonitor.PHASE.RUNNING &&
            status.value === StatusStateAttribute.VALUE.RETURNING && status.flag !== StatusStateAttribute.FLAG.RESUMABLE) {
            this.clearOperation(operation);
            return;
        }

        if (status.isActiveState) {
            operation.seenActive = true;
            operation.phase = DreameMapChangeCleaningTaskMonitor.PHASE.RUNNING;
            return;
        }

        if (status.value === StatusStateAttribute.VALUE.ERROR) {
            if (
                operation.hiddenRooms &&
                operation.seenActive &&
                DreameMapChangeCleaningTaskMonitor.IS_HIDDEN_ROOM_CANDIDATE_FAULT(status)
            ) {
                operation.phase = DreameMapChangeCleaningTaskMonitor.PHASE.HANDLING_MAP_CHANGE;
                this.setPendingTransition(() => this.handleHiddenRoomFault(operation));
                return;
            }
            this.clearOperation(operation);
            return;
        }

        if (
            operation.phase === DreameMapChangeCleaningTaskMonitor.PHASE.RUNNING &&
            DreameMapChangeCleaningTaskMonitor.IS_NORMAL_COMPLETION_STATUS(status)
        ) {
            this.clearOperation(operation);
        }
    }

    /**
     * @private
     */
    handleMapUpdate() {
        const operation = this.operation;
        const mapId = this.robot.getCurrentDreameSavedMapId();

        if (operation === null || !Number.isSafeInteger(mapId)) {
            return;
        }

        if (!Number.isSafeInteger(operation.mapId)) {
            operation.mapId = mapId;
            return;
        }

        if (operation.phase === DreameMapChangeCleaningTaskMonitor.PHASE.HANDLING_MAP_CHANGE) {
            operation.targetMapId = mapId;
            return;
        }

        if (operation.mapId === mapId) {
            return;
        }

        delete operation.hiddenRooms;
        operation.targetMapId = mapId;

        operation.phase = DreameMapChangeCleaningTaskMonitor.PHASE.HANDLING_MAP_CHANGE;

        Logger.info("Handling saved-map change during Dreame cleanup", {
            taskKind: operation.kind === DreameMapChangeCleaningTaskMonitor.OPERATION_KIND.FULL ?
                operation.kind : operation.taskType,
            fromMapId: operation.mapId,
            toMapId: mapId
        });

        if (operation.kind === DreameMapChangeCleaningTaskMonitor.OPERATION_KIND.FULL) {
            operation.mapChangeCount++;
            this.setPendingTransition(() => {
                return this.handleFullCleanupMapChange(operation);
            });
        } else {
            this.setPendingTransition(() => {
                return this.handleMapRelativeCleanupMapChange(operation);
            });
        }
    }

    /**
     * @private
     * @param {() => Promise<void>} transition
     */
    setPendingTransition(transition) {
        const pendingTransition = Promise.resolve().then(transition).catch(e => {
            Logger.error("Unhandled Dreame cleanup map-change transition error", e);
        });

        this.pendingTransition = pendingTransition;
    }

    /**
     * @private
     * @param {number|undefined} previousMapId
     * @param {number|undefined} localizedMapId
     * @returns {string}
     */
    describeMapChange(previousMapId, localizedMapId) {
        const previousMapName = this.robot.getDreameSavedMapName(previousMapId);
        const localizedMapName = this.robot.getDreameSavedMapName(localizedMapId);
        const previousMapDescription = typeof previousMapName === "string" && previousMapName.trim().length > 0 ?
            `Previous map: ${previousMapName.trim()}` : "Previous map name unavailable";
        const localizedMapDescription = typeof localizedMapName === "string" && localizedMapName.trim().length > 0 ?
            `localized map: ${localizedMapName.trim()}` : "localized map name unavailable";

        return `${previousMapDescription}; ${localizedMapDescription}`;
    }

    /**
     * @private
     * @param {object} operation
     * @returns {Promise<void>}
     */
    async handleHiddenRoomFault(operation) {
        const {rules: roomRules, startedAt, initialEpoch} = operation.hiddenRooms;

        // Firmware may add 78 to 62 on the next poll, or return to the dock with only 62.
        let confirmedRouteDestination;
        const deadline = Date.now() + this.preferenceTimeoutMs;
        while (this.isCurrentOperation(operation) && Date.now() <= deadline) {
            const status = this.getStatus();
            if (!DreameMapChangeCleaningTaskMonitor.IS_HIDDEN_ROOM_CANDIDATE_FAULT(status)) {
                break;
            }

            const currentMapId = this.robot.getCurrentDreameSavedMapId();
            if (
                (Number.isSafeInteger(currentMapId) && currentMapId !== operation.mapId) ||
                this.robot.dreameMapState?.selectedMapId !== operation.mapId
            ) {
                break;
            }

            const destination = this.matchHiddenRoomDestination(
                operation,
                currentMapId,
                roomRules,
                startedAt,
                initialEpoch
            );
            if (destination !== undefined && (status.metaData.dreameHiddenRoomFault || destination === confirmedRouteDestination)) {
                if (operation.mapChangeCount >= this.maxFullCleanupMapChanges) {
                    this.robot.valetudoEventStore.raise(new ErrorStateValetudoEvent({
                        message: "Hidden-room recovery stopped: Full cleanup reached the saved-map change limit. " +
                            `${this.describeMapChange(operation.mapId, destination)}.`
                    }));
                    this.clearOperation(operation);
                    return;
                }
                Logger.info("Recovering full cleanup from a configured hidden room", {
                    mapId: currentMapId, destination: destination, fault: status.error?.vendorErrorCode,
                    hiddenRoomFault: status.metaData.dreameHiddenRoomFault === true
                });
                delete operation.hiddenRooms;
                operation.mapChangeCount++;
                await this.handleFullCleanupMapChange(operation, destination);
                return;
            }

            confirmedRouteDestination = undefined;
            if (status.metaData?.dreameHiddenRoomFault !== true) {
                try {
                    await this.robot.pollState();
                    if (destination !== undefined && this.isCurrentOperation(operation) &&
                        this.getStatus()?.metaData?.dreameRouteOnlyFault && this.hasNoCleaningProgress) {
                        confirmedRouteDestination = await this.hasNoCleaningProgress() ? destination : undefined;
                    }
                } catch (e) {
                    Logger.debug("Unable to poll Dreame state while waiting for hidden-room fault confirmation", e);
                }

                if (!this.isCurrentOperation(operation)) {
                    return;
                }
            }

            await sleep(this.pollIntervalMs);
        }

        if (!this.isCurrentOperation(operation)) {
            return;
        }

        const status = this.getStatus();
        if (DreameMapChangeCleaningTaskMonitor.IS_FULL_CLEANING_STATUS(status)) {
            const latestMapId = this.robot.getCurrentDreameSavedMapId();
            if (Number.isSafeInteger(latestMapId) && latestMapId !== operation.mapId) {
                delete operation.hiddenRooms;
                operation.targetMapId = latestMapId;
                operation.mapChangeCount++;
                await this.handleFullCleanupMapChange(operation);
                return;
            }
            operation.targetMapId = undefined;
            operation.phase = DreameMapChangeCleaningTaskMonitor.PHASE.RUNNING;
            return;
        }

        this.clearOperation(operation);
    }

    /**
     * @private
     * @param {object} operation
     * @param {number|undefined} currentMapId
     * @param {Array<import("./DreameHiddenRoomRecovery").RecoveryRule>} roomRules
     * @param {number} startedAt
     * @param {number|undefined} initialEpoch
     * @returns {number|undefined}
     */
    matchHiddenRoomDestination(operation, currentMapId, roomRules, startedAt, initialEpoch) {
        if (currentMapId !== operation.mapId) {
            return undefined;
        }

        const mapMetaData = this.robot.state.map?.metaData;
        const pose = mapMetaData?.dreameHiddenRoomPose;
        if (
            !pose ||
            !Number.isSafeInteger(initialEpoch) ||
            !Number.isSafeInteger(mapMetaData.dreameMapId) ||
            mapMetaData.dreameMapId === initialEpoch ||
            !Number.isSafeInteger(pose.timestamp) ||
            pose.timestamp < startedAt ||
            pose.timestamp > Date.now() + DreameMapChangeCleaningTaskMonitor.MAX_POSE_CLOCK_SKEW_MS
        ) {
            return undefined;
        }

        const rule = roomRules.find(candidate => candidate.segmentId === pose.segmentId);
        const destination = rule ? Number(rule.destinationMapId) : undefined;
        if (
            !Number.isSafeInteger(destination) ||
            destination === operation.mapId ||
            !this.robot.dreameMapState?.knownMapIds?.includes(destination)
        ) {
            return undefined;
        }

        return destination;
    }

    /**
     * @private
     * @param {object} operation
     * @param {number} destination
     * @returns {Promise<boolean>}
     */
    async selectAndConfirmRecoveryFloor(operation, destination) {
        if (
            this.robot.getCurrentDreameSavedMapId() !== operation.mapId ||
            this.robot.dreameMapState?.selectedMapId !== operation.mapId
        ) {
            throw new Error("The source floor changed before recovery");
        }

        await this.selectMap(String(destination));

        const deadline = Date.now() + this.stopTimeoutMs;
        while (this.isCurrentOperation(operation)) {
            if (
                this.robot.dreameMapState?.selectedMapId !== destination ||
                !DreameMapChangeCleaningTaskMonitor.IS_MAP_SELECTABLE_STATUS(this.getStatus()) ||
                Date.now() >= deadline
            ) {
                throw new Error("The requested recovery floor could not be confirmed");
            }

            if (this.robot.getCurrentDreameSavedMapId() === destination) {
                operation.targetMapId = destination;
                return true;
            }

            await sleep(this.pollIntervalMs);
        }

        return false;
    }

    /**
     * @private
     * @param {object} operation
     * @param {number} [destination]
     * @returns {Promise<void>}
     */
    async handleFullCleanupMapChange(operation, destination) {
        const isHiddenRoomRecovery = destination !== undefined;

        if (operation.startPromise) {
            try {
                await operation.startPromise;
            } catch (e) {
                if (!this.isCurrentOperation(operation)) {
                    return;
                }
            }
        }

        if (!this.isCurrentOperation(operation)) {
            return;
        }

        if (operation.mapChangeCount > this.maxFullCleanupMapChanges) {
            await this.failClosed(
                operation,
                "Full cleanup was stopped after too many saved-map changes. " +
                `${this.describeMapChange(operation.mapId, operation.targetMapId)}.`
            );
            return;
        }

        try {
            await this.actions.stop();

            if (!this.isCurrentOperation(operation)) {
                return;
            }

            const stopped = await this.waitForStatus(
                operation,
                isHiddenRoomRecovery ?
                    DreameMapChangeCleaningTaskMonitor.IS_MAP_SELECTABLE_STATUS :
                    DreameMapChangeCleaningTaskMonitor.IS_STOPPED_STATUS,
                this.stopTimeoutMs,
                isHiddenRoomRecovery ?
                    DreameMapChangeCleaningTaskMonitor.IS_HIDDEN_ROOM_CANDIDATE_FAULT :
                    undefined
            );

            if (!stopped || !this.isCurrentOperation(operation)) {
                return;
            }

            if (isHiddenRoomRecovery && !(await this.selectAndConfirmRecoveryFloor(operation, destination))) {
                return;
            }

            if (operation.segmentPreferencesEnabled) {
                await this.segmentPreferencesApplyControl.enable();
            } else {
                await this.segmentPreferencesApplyControl.disable();
            }

            if (!this.isCurrentOperation(operation)) {
                return;
            }

            const preferenceApplied = await this.waitForPreferenceSource(
                operation,
                operation.segmentPreferencesEnabled
            );

            if (!preferenceApplied || !this.isCurrentOperation(operation)) {
                return;
            }

            const targetMapId = operation.targetMapId;

            if (!Number.isSafeInteger(targetMapId)) {
                throw new Error("The localized saved map is unavailable");
            }

            if (isHiddenRoomRecovery && (destination !== targetMapId ||
                this.robot.dreameMapState?.selectedMapId !== destination ||
                this.robot.getCurrentDreameSavedMapId() !== destination ||
                !DreameMapChangeCleaningTaskMonitor.IS_MAP_SELECTABLE_STATUS(this.getStatus()))) {
                throw new Error("The robot or floor changed before recovery could restart");
            }

            operation.mapId = targetMapId;
            operation.targetMapId = undefined;
            operation.seenActive = false;

            if (!this.isCurrentOperation(operation)) {
                return;
            }

            const restartingWithRouteFault = isHiddenRoomRecovery && this.getStatus()?.metaData?.dreameStoppedWithRouteFault;
            await this.runStart(operation, this.actions.start);

            if (restartingWithRouteFault) {
                await this.waitForStatus(
                    operation,
                    DreameMapChangeCleaningTaskMonitor.IS_FULL_CLEANING_STATUS,
                    this.preferenceTimeoutMs,
                    status => status.metaData?.dreameRouteOnlyFault === true
                );
            }
            if (!this.isCurrentOperation(operation)) {
                return;
            }

            const latestMapId = operation.targetMapId;

            if (Number.isSafeInteger(latestMapId) && latestMapId !== operation.mapId) {
                operation.mapChangeCount++;

                Logger.info("Handling saved-map change during Dreame cleanup", {
                    taskKind: operation.kind,
                    fromMapId: operation.mapId,
                    toMapId: latestMapId
                });

                await this.handleFullCleanupMapChange(operation);
                return;
            }

            operation.targetMapId = undefined;
            operation.phase = DreameMapChangeCleaningTaskMonitor.PHASE.AWAITING_ACTIVE;

            const status = this.getStatus();

            if (status) {
                this.handleStatusUpdate(status);
            }

            Logger.info("Restarted Dreame full cleanup after saved-map change", {
                mapId: targetMapId,
                segmentPreferencesEnabled: operation.segmentPreferencesEnabled,
                mapChangeCount: operation.mapChangeCount
            });
        } catch (e) {
            operation.startPromise = undefined;

            if (this.isCurrentOperation(operation) && isHiddenRoomRecovery) {
                this.robot.valetudoEventStore.raise(new ErrorStateValetudoEvent({
                    message: `Hidden-room recovery stopped: ${e.message}`
                }));
                this.clearOperation(operation);
            } else if (this.isCurrentOperation(operation)) {
                await this.failClosed(
                    operation,
                    `Full cleanup could not restart after localization changed saved maps: ${e.message}`
                );
            }
        }
    }

    /**
     * @private
     * @param {object} operation
     * @returns {Promise<void>}
     */
    async handleMapRelativeCleanupMapChange(operation) {
        if (operation.startPromise) {
            try {
                await operation.startPromise;
            } catch (e) {
                return;
            }
        }

        if (!this.isCurrentOperation(operation)) {
            return;
        }

        if (operation.targetMapId === operation.mapId) {
            operation.targetMapId = undefined;
            operation.phase = operation.seenActive ?
                DreameMapChangeCleaningTaskMonitor.PHASE.RUNNING :
                DreameMapChangeCleaningTaskMonitor.PHASE.AWAITING_ACTIVE;

            const status = this.getStatus();

            if (status) {
                this.handleStatusUpdate(status);
            }
            return;
        }

        const taskName = DreameMapChangeCleaningTaskMonitor.MAP_RELATIVE_TASK_NAMES[operation.taskType];

        await this.failClosed(
            operation,
            `${taskName} cleanup was aborted because localization changed the saved map. ` +
            `${this.describeMapChange(operation.mapId, operation.targetMapId)}.`
        );
    }

    /**
     * @private
     * @param {object} operation
     * @param {string} message
     * @returns {Promise<void>}
     */
    async failClosed(operation, message) {
        const failures = [];

        if (!this.isCurrentOperation(operation)) {
            return;
        }

        try {
            await this.actions.stop();

            if (!this.isCurrentOperation(operation)) {
                return;
            }

            const stopped = await this.waitForStatus(
                operation,
                DreameMapChangeCleaningTaskMonitor.IS_STOPPED_STATUS,
                this.stopTimeoutMs
            );

            if (!stopped || !this.isCurrentOperation(operation)) {
                return;
            }
        } catch (e) {
            failures.push(`Stopping cleanup failed: ${e.message}`);
        }

        if (!this.isCurrentOperation(operation)) {
            return;
        }

        const status = this.getStatus();

        if (!status || !DreameMapChangeCleaningTaskMonitor.IS_DOCKED_STATUS(status)) {
            try {
                if (!this.isCurrentOperation(operation)) {
                    return;
                }

                await this.actions.home();

                if (!this.isCurrentOperation(operation)) {
                    return;
                }

                const finished = await this.waitForStatus(
                    operation,
                    state => operation.fullStartRequested || DreameMapChangeCleaningTaskMonitor.IS_DOCKED_STATUS(state),
                    this.returnToDockTimeoutMs
                );

                if (!finished || !this.isCurrentOperation(operation)) {
                    return;
                }
            } catch (e) {
                failures.push(`Returning to the dock failed: ${e.message}`);
            }
        }

        if (!this.isCurrentOperation(operation)) {
            return;
        }

        if (failures.length > 0) {
            message += ` ${failures.join(" ")}`;
        }

        Logger.warn(message);
        this.robot.valetudoEventStore.raise(new ErrorStateValetudoEvent({
            message: message
        }));
        this.clearOperation(operation);
    }

    /**
     * @private
     * @param {object} operation
     * @param {boolean} expected
     * @returns {Promise<boolean>}
     */
    async waitForPreferenceSource(operation, expected) {
        const deadline = Date.now() + this.preferenceTimeoutMs;

        while (Date.now() <= deadline) {
            if (!this.isCurrentOperation(operation)) {
                return false;
            }

            try {
                if (await this.segmentPreferencesApplyControl.isEnabled() === expected) {
                    return true;
                }
            } catch (e) {
                Logger.debug("Unable to read the Dreame full-clean preference source after writing it", e);
            }

            await sleep(this.pollIntervalMs);
        }

        throw new Error("Timed out while waiting for the full-clean preference source");
    }

    /**
     * @private
     * @param {object} operation
     * @param {(status: import("../../entities/state/attributes/StatusStateAttribute")) => boolean} predicate
     * @param {number} timeoutMs
     * @param {(status: import("../../entities/state/attributes/StatusStateAttribute")) => boolean} [isAllowedFault]
     * @returns {Promise<boolean>}
     */
    async waitForStatus(operation, predicate, timeoutMs, isAllowedFault) {
        const deadline = Date.now() + timeoutMs;

        while (Date.now() <= deadline) {
            if (!this.isCurrentOperation(operation)) {
                return false;
            }

            const status = this.getStatus();

            if (status?.value === StatusStateAttribute.VALUE.ERROR && !isAllowedFault?.(status)) {
                throw new Error(status.error?.message ?? "The robot entered an error state");
            }

            if (status && predicate(status)) {
                return true;
            }

            try {
                await this.robot.pollState();
            } catch (e) {
                Logger.debug("Unable to poll Dreame state while handling a cleanup map change", e);
            }

            if (!this.isCurrentOperation(operation)) {
                return false;
            }

            const polledStatus = this.getStatus();

            if (polledStatus?.value === StatusStateAttribute.VALUE.ERROR && !isAllowedFault?.(polledStatus)) {
                throw new Error(polledStatus.error?.message ?? "The robot entered an error state");
            }

            if (polledStatus && predicate(polledStatus)) {
                return true;
            }

            await sleep(this.pollIntervalMs);
        }

        throw new Error("Timed out while waiting for robot state");
    }
}

DreameMapChangeCleaningTaskMonitor.MAX_POSE_CLOCK_SKEW_MS = 5_000;

DreameMapChangeCleaningTaskMonitor.OPERATION_KIND = Object.freeze({
    FULL: "full",
    MAP_RELATIVE: "map_relative"
});

DreameMapChangeCleaningTaskMonitor.MAP_RELATIVE_TASK_NAMES = Object.freeze({
    segment: "Segment",
    zone: "Zone"
});

DreameMapChangeCleaningTaskMonitor.PHASE = Object.freeze({
    AWAITING_ACTIVE: "awaiting_active",
    RUNNING: "running",
    HANDLING_MAP_CHANGE: "handling_map_change"
});

DreameMapChangeCleaningTaskMonitor.IS_HIDDEN_ROOM_CANDIDATE_FAULT = status => {
    return status?.value === StatusStateAttribute.VALUE.ERROR &&
        (status.metaData?.dreameHiddenRoomFault === true || status.metaData?.dreameRouteOnlyFault === true);
};

DreameMapChangeCleaningTaskMonitor.IS_FULL_CLEANING_STATUS = status => {
    return status?.value === StatusStateAttribute.VALUE.CLEANING && status.flag === StatusStateAttribute.FLAG.NONE;
};

DreameMapChangeCleaningTaskMonitor.IS_MAP_SELECTABLE_STATUS = status => {
    return status?.metaData?.dreameStoppedWithRouteFault === true ||
        ((status?.value === StatusStateAttribute.VALUE.IDLE || status?.value === StatusStateAttribute.VALUE.DOCKED) &&
            status.flag !== StatusStateAttribute.FLAG.RESUMABLE);
};

DreameMapChangeCleaningTaskMonitor.IS_STOPPED_STATUS = status => {
    return !status.isActiveState &&
        status.value !== StatusStateAttribute.VALUE.ERROR &&
        status.flag !== StatusStateAttribute.FLAG.RESUMABLE;
};

DreameMapChangeCleaningTaskMonitor.IS_DOCKED_STATUS = status => {
    return status.value === StatusStateAttribute.VALUE.DOCKED &&
        status.flag !== StatusStateAttribute.FLAG.RESUMABLE;
};

DreameMapChangeCleaningTaskMonitor.IS_NORMAL_COMPLETION_STATUS = status => {
    return [
        StatusStateAttribute.VALUE.IDLE,
        StatusStateAttribute.VALUE.DOCKED
    ].includes(status.value) && status.flag !== StatusStateAttribute.FLAG.RESUMABLE;
};

module.exports = DreameMapChangeCleaningTaskMonitor;
