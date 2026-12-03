// Legacy normalization rules copied from core/content-store. Only the supplied
// transaction snapshot is mutated; no filesystem, global store or startup effects.
import { randomBytes } from 'node:crypto';
// @ts-ignore Shared JavaScript engine has no declarations; golden fixtures cover its contract.
import { cloneCourseScript, createTrainingPanel, courseScriptUsesAction, legacyCourseToScript as convertCourseToScript, normalizeCoursePlan, summarizeCourseScript, validateCourseScript } from '../../../../../packages/shared/src/course-script.js';
import { sortByNewest } from '../../utils/record-order.js';
import { CoursePackageScope } from '../course-catalog/scope.js';
import type { ContentSnapshot, ContentRecord, ContentRules } from './model.js';
export function createContentRules(state: ContentSnapshot, nowIso: any = () => new Date().toISOString(), allocateId: ((list: ContentRecord[]) => number) | null = null): ContentRules {
    const DEFAULT_COURSE_PACKAGE_NAME: any = '默认课程包';
    const persist: any = () => { };
    const templateUid: any = (prefix: any) => prefix + '-' + randomBytes(4).toString('hex');
    const nextId: any = (list: any) => allocateId ? allocateId(list) : list.reduce((max: any, item: any) => Math.max(max, Number(item.id) || 0), 0) + 1;
    const scope: any = () => new CoursePackageScope(state.coursePackages, state.courses);
    const getUserVisibleCoursePackageIdSet: any = (...args: any[]) => scope().getUserVisibleCoursePackageIdSet(...args);
    const getUserVisibleCourseIdSet: any = (...args: any[]) => scope().getUserVisibleCourseIdSet(...args);
    const coursePackageHasGlobalAccess: any = (...args: any[]) => scope().coursePackageHasGlobalAccess(...args);
    const userCanAccessCoursePackage: any = (...args: any[]) => scope().userCanAccessCoursePackage(...args);
    const requestUsesGlobalCoursePackage: any = (...args: any[]) => scope().requestUsesGlobalCoursePackage(...args);
    const getCoursePackageCourseIdSet: any = (...args: any[]) => scope().getCoursePackageCourseIdSet(...args);
    function listActionTypes(user: any = null, options: any = {}): any {
        return clone(state.actionTypes
            .map(normalizeActionTypeRecord)
            .filter((type: any) => actionTypeAllowsUser(type, user, options))
            .filter((type: any) => actionTypeMatchesCoursePackageScope(type, options)));
    }
    function clone(value: any): any {
        return JSON.parse(JSON.stringify(value));
    }
    function normalizeActionTypeRecord(type: any = {}): any {
        const raw: any = type && typeof type === "object" ? type : {};
        return {
            ...raw,
            id: Number(raw.id) || 0,
            name: stripMediaSuffix(raw.name),
            coursePackageIds: numberList(raw.coursePackageIds)
        };
    }
    function stripMediaSuffix(value: any): any {
        let next: any = trimText(value);
        const mediaExtensionPattern: any = /\.(mp4|mov|m4v|webm|avi|mkv|mpeg|mpg|wmv)$/i;
        while (mediaExtensionPattern.test(next)) {
            next = next.replace(mediaExtensionPattern, "").trim();
        }
        return next;
    }
    function trimText(value: any): any {
        return typeof value === "string" ? value.trim() : "";
    }
    function numberList(input: any): any {
        if (!Array.isArray(input)) {
            return [];
        }
        return [...new Set(input.map((value: any) => Number(value)).filter((value: any) => Number.isFinite(value) && value > 0))];
    }
    function actionTypeAllowsUser(type: any = {}, user: any = null, options: any = {}): any {
        const visiblePackageIds: any = getUserVisibleCoursePackageIdSet(user, options?.coursePackageId);
        if (!visiblePackageIds) {
            return true;
        }
        const packageIds: any = numberList(type.coursePackageIds);
        if (!packageIds.length) {
            return visiblePackageIds.has(getDefaultCoursePackageId());
        }
        return packageIds.some((id: any) => visiblePackageIds.has(id));
    }
    function getDefaultCoursePackageId(): any {
        const packages: any = Array.isArray(state.coursePackages) ? state.coursePackages : [];
        return normalizeCoursePackageId(packages.find((item: any) => item.isDefault)?.id || packages[0]?.id || 1);
    }
    function normalizeCoursePackageId(value: any, fallback: any = 1): any {
        const numeric: any = Number(value);
        return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
    }
    function actionTypeMatchesCoursePackageScope(type: any = {}, options: any = {}): any {
        return scopedRecordBelongsToCoursePackage(type, options?.coursePackageId);
    }
    function scopedRecordBelongsToCoursePackage(record: any = {}, coursePackageId: any = 0): any {
        const scopedPackageId: any = normalizeCoursePackageId(coursePackageId, 0);
        if (scopedPackageId <= 0) {
            return true;
        }
        if (coursePackageHasGlobalAccess(scopedPackageId)) {
            return true;
        }
        const packageIds: any = numberList(record.coursePackageIds);
        if (!packageIds.length) {
            return scopedPackageId === getDefaultCoursePackageId();
        }
        return packageIds.includes(scopedPackageId);
    }
    function addActionType(payload: any, user: any = null, options: any = {}): any {
        const source: any = typeof payload === "string" ? { name: payload } : payload || {};
        const name: any = stripMediaSuffix(source.name);
        const requestedPackageIds: any = numberList(source.coursePackageIds);
        const packageIds: any = resolveWriteCoursePackageIds(user, requestedPackageIds, [], options);
        const existing: any = state.actionTypes
            .map(normalizeActionTypeRecord)
            .find((type: any) => {
            const typePackageIds: any = numberList(type.coursePackageIds);
            return (stripMediaSuffix(type.name).toLowerCase() === name.toLowerCase()
                && typePackageIds.some((id: any) => packageIds.includes(id)));
        });
        if (existing) {
            return existing;
        }
        const next: any = { id: nextId(state.actionTypes), name, coursePackageIds: packageIds };
        state.actionTypes.push(next);
        persist();
        return next;
    }
    function resolveWriteCoursePackageIds(user: any = null, requestedIds: any = [], existingIds: any = [], options: any = {}): any {
        const requestCoursePackageId: any = normalizeCoursePackageId(options?.coursePackageId, 0);
        const visiblePackageIds: any = getUserVisibleCoursePackageIdSet(user, requestCoursePackageId);
        const requested: any = sanitizeCoursePackageIds(requestedIds);
        const existing: any = sanitizeCoursePackageIds(existingIds);
        if (requestCoursePackageId > 0) {
            if (!userCanAccessCoursePackage(user, requestCoursePackageId)) {
                throw new Error("当前账号不能访问这个课程包。");
            }
            if (requestUsesGlobalCoursePackage(user, requestCoursePackageId)) {
                return existing.length ? existing : [requestCoursePackageId];
            }
            if (existing.length) {
                if (!existing.includes(requestCoursePackageId)) {
                    throw new Error("当前账号不能保存其它课程包的数据。");
                }
                return existing;
            }
            return [requestCoursePackageId];
        }
        if (!visiblePackageIds) {
            if (requested.length)
                return requested;
            if (existing.length)
                return existing;
            return [getDefaultCoursePackageId()];
        }
        const visible: any = [...visiblePackageIds].filter(Boolean);
        if (!visible.length) {
            throw new Error("当前账号没有绑定课程包。");
        }
        if (visible.length === 1) {
            return [visible[0]];
        }
        const candidates: any = requested.length ? requested : existing;
        if (!candidates.length) {
            throw new Error("请选择课程包。");
        }
        if (candidates.some((id: any) => !visiblePackageIds.has(id))) {
            throw new Error("当前账号不能保存其它课程包的数据。");
        }
        return candidates;
    }
    function sanitizeCoursePackageIds(value: any): any {
        const validIds: any = validCoursePackageIdSet();
        return [...new Set(numberList(value).filter((id: any) => validIds.has(id)))];
    }
    function validCoursePackageIdSet(): any {
        return new Set((state.coursePackages || []).map((item: any) => normalizeCoursePackageId(item.id, 0)).filter(Boolean));
    }
    function listLessonTypes(user: any = null, options: any = {}): any {
        return clone(state.lessonTypes
            .map(normalizeActionTypeRecord)
            .filter((type: any) => lessonTypeAllowsUser(type, user, options))
            .filter((type: any) => lessonTypeMatchesCoursePackageScope(type, options)));
    }
    function lessonTypeAllowsUser(type: any = {}, user: any = null, options: any = {}): any {
        return actionTypeAllowsUser(type, user, options);
    }
    function lessonTypeMatchesCoursePackageScope(type: any = {}, options: any = {}): any {
        return scopedRecordBelongsToCoursePackage(type, options?.coursePackageId);
    }
    function addLessonType(payload: any, user: any = null, options: any = {}): any {
        const source: any = typeof payload === "string" ? { name: payload } : payload || {};
        const name: any = stripMediaSuffix(source.name);
        const requestedPackageIds: any = numberList(source.coursePackageIds);
        const packageIds: any = resolveWriteCoursePackageIds(user, requestedPackageIds, [], options);
        const existing: any = state.lessonTypes
            .map(normalizeActionTypeRecord)
            .find((type: any) => {
            const typePackageIds: any = numberList(type.coursePackageIds);
            return (stripMediaSuffix(type.name).toLowerCase() === name.toLowerCase()
                && typePackageIds.some((id: any) => packageIds.includes(id)));
        });
        if (existing) {
            return existing;
        }
        const next: any = { id: nextId(state.lessonTypes), name, coursePackageIds: packageIds };
        state.lessonTypes.push(next);
        persist();
        return next;
    }
    function listActions(user: any = null, options: any = {}): any {
        return sortByNewest(state.actions
            .map(normalizeActionRecord)
            .filter((action: any) => actionAllowsUser(action, user, options))
            .filter((action: any) => actionMatchesCoursePackageScope(action, options)), "updateTime");
    }
    function normalizeActionRecord(action: any = {}): any {
        const raw: any = action && typeof action === "object" ? action : {};
        const ownerUsername: any = trimText(raw.ownerUsername || raw.author);
        return {
            ...raw,
            id: Number(raw.id) || 0,
            name: trimText(raw.name),
            description: trimText(raw.description),
            typeIds: numberList(raw.typeIds),
            media: raw.media ?? null,
            courseTags: normalizeCourseTags(raw.courseTags),
            coursePackageIds: numberList(raw.coursePackageIds),
            author: trimText(raw.author) || ownerUsername,
            ownerUsername,
            createTime: trimText(raw.createTime),
            updateTime: trimText(raw.updateTime)
        };
    }
    function normalizeCourseTags(value: any): any {
        const source: any = Array.isArray(value)
            ? value
            : typeof value === "string"
                ? value.split(/[,/]+/)
                : [];
        return [...new Set(source.map(normalizeCourseTag).filter(Boolean))];
    }
    function normalizeCourseTag(value: any): any {
        return stripMediaSuffix(value).toLowerCase().replace(/\s+/g, "-");
    }
    function actionAllowsUser(action: any = {}, user: any = null, options: any = {}): any {
        const visiblePackageIds: any = getUserVisibleCoursePackageIdSet(user, options?.coursePackageId);
        if (!visiblePackageIds) {
            return true;
        }
        const actionPackageIds: any = numberList(action.coursePackageIds);
        if (!actionPackageIds.length) {
            return visiblePackageIds.has(getDefaultCoursePackageId());
        }
        return actionPackageIds.some((id: any) => visiblePackageIds.has(id));
    }
    function actionMatchesCoursePackageScope(action: any = {}, options: any = {}): any {
        return scopedRecordBelongsToCoursePackage(action, options?.coursePackageId);
    }
    function getActionById(actionId: any): any {
        const action: any = state.actions.find((item: any) => item.id === Number(actionId)) ?? null;
        return action ? normalizeActionRecord(action) : null;
    }
    function saveAction(payload: any, user: any = null, options: any = {}): any {
        const existing: any = payload.id ? getActionById(payload.id) : null;
        if (existing && !actionAllowsUser(existing, user, options)) {
            throw new Error("当前账号不能修改其它课程包下的动作。");
        }
        const next: any = normalizeActionPayload(prepareActionOwnerPayload(payload, existing, user, options), existing);
        const index: any = state.actions.findIndex((item: any) => item.id === next.id);
        if (index >= 0) {
            state.actions[index] = next;
        }
        else {
            state.actions.push(next);
        }
        persist();
        return next;
    }
    function normalizeActionPayload(payload: any = {}, existing: any = null): any {
        const timestamp: any = nowIso();
        const ownerUsername: any = trimText(payload.ownerUsername ?? payload.author ?? existing?.ownerUsername ?? existing?.author);
        return {
            id: existing?.id ?? nextId(state.actions),
            name: trimText(payload.name),
            description: trimText(payload.description ?? existing?.description),
            typeIds: numberList(payload.typeIds),
            media: payload.media ?? existing?.media ?? null,
            courseTags: normalizeCourseTags(payload.courseTags ?? existing?.courseTags),
            coursePackageIds: numberList(payload.coursePackageIds ?? existing?.coursePackageIds),
            author: trimText(payload.author ?? existing?.author) || ownerUsername,
            ownerUsername,
            createTime: existing?.createTime ?? timestamp,
            updateTime: timestamp
        };
    }
    function prepareActionOwnerPayload(payload: any = {}, existing: any = null, user: any = null, options: any = {}): any {
        const ownerUsername: any = userIdentityText(user) || trimText(existing?.ownerUsername || existing?.author);
        const coursePackageIds: any = resolveWriteCoursePackageIds(user, payload.coursePackageIds, existing?.coursePackageIds, options);
        return {
            ...payload,
            coursePackageIds,
            ownerUsername,
            author: ownerUsername || trimText(payload.author || existing?.author)
        };
    }
    function userIdentityText(user: any = null): any {
        return trimText(user?.username || user?.nickname || user?.accountNamespace);
    }
    function deleteAction(actionId: any, user: any = null, options: any = {}): any {
        const numericId: any = Number(actionId);
        const existing: any = getActionById(numericId);
        if (!existing || !actionAllowsUser(existing, user, options)) {
            return { ok: false, message: "动作不存在。" };
        }
        const usedByCourse: any = state.courses.some((course: any) => courseScriptUsesAction(coerceCourseScript(course), numericId));
        if (usedByCourse) {
            return { ok: false, message: "动作已被课程引用，暂时不能删除。" };
        }
        state.actions = state.actions.filter((item: any) => item.id !== numericId);
        persist();
        return { ok: true };
    }
    function coerceCourseScript(source: any = {}): any {
        const script: any = source?.script
            ? cloneCourseScript(source.script)
            : convertCourseToScript(source, { actionLookup: state.actions });
        const metadataFields: any = deriveCourseMetadataFields(source, script);
        script.metadata = {
            ...script.metadata,
            rotationType: metadataFields.rotationType
        };
        const stationRules: any = normalizeCourseStationRules(source, script);
        script.metadata = {
            ...script.metadata,
            name: trimText(source.name) || script.metadata?.name || "新课程",
            version: trimText(source.version) || script.metadata?.version || "v1.0.0",
            creator: trimText(source.creator) || script.metadata?.creator || "",
            description: metadataFields.description,
            topic: metadataFields.topic,
            rotationType: metadataFields.rotationType,
            defaultHydrateSeconds: defaultHydrateSecondsFromCourse(source),
            readyDurations: normalizeReadyDurations(source?.script?.metadata?.readyDurations || script.metadata?.readyDurations),
            trainingPanel: deriveTrainingPanel(source, script),
            stationRules
        };
        script.plan = normalizeCoursePlan(source?.script?.plan || source?.plan || script.plan);
        return script;
    }
    function deriveCourseMetadataFields(source: any = {}, script: any = {}): any {
        const description: any = pickTextField(source, "description");
        const topic: any = pickTextField(source, "topic");
        const rotationType: any = pickTextField(source, "rotationType");
        const typeIds: any = source.typeIds ?? script?.typeIds ?? [];
        return {
            description: description ?? "",
            topic: topic ?? deriveCourseTopicFromTypeIds(typeIds),
            rotationType: normalizeCourseRotationType(rotationType ?? script?.metadata?.rotationType)
        };
    }
    function pickTextField(source: any = {}, field: any): any {
        if (Object.prototype.hasOwnProperty.call(source, field)) {
            return trimText(source[field]);
        }
        if (Object.prototype.hasOwnProperty.call(source?.metadata || {}, field)) {
            return trimText(source.metadata[field]);
        }
        if (Object.prototype.hasOwnProperty.call(source?.script?.metadata || {}, field)) {
            return trimText(source.script.metadata[field]);
        }
        return null;
    }
    function deriveCourseTopicFromTypeIds(typeIds: any = []): any {
        const firstTypeId: any = numberList(typeIds)[0];
        if (!firstTypeId || !Array.isArray(state.lessonTypes)) {
            return "";
        }
        return trimText(state.lessonTypes.find((item: any) => Number(item.id) === firstTypeId)?.name);
    }
    function normalizeCourseRotationType(value: any): any {
        const text: any = trimText(value).toUpperCase();
        return ["REGION", "LANE", "SNAKE"].includes(text) ? text : "REGION";
    }
    function normalizeCourseStationRules(...sources: any[]): any {
        const rules: any = courseStationRuleFields().reduce((current: any, field: any) => {
            current[field] = "";
            return current;
        }, {});
        const switchRule: any = deriveCourseSwitchRuleFromSources(sources);
        for (const source of sources) {
            Object.assign(rules, collectCourseStationRules(source));
        }
        if (hasCourseStationRuleValues(rules)) {
            return {
                ...rules,
                switch: switchRule
            };
        }
        for (const source of sources) {
            const derived: any = deriveCourseStationRules(source);
            if (hasCourseStationRuleValues(derived)) {
                return {
                    ...rules,
                    ...derived,
                    switch: switchRule
                };
            }
        }
        return {
            ...rules,
            switch: switchRule
        };
    }
    function courseStationRuleFields(): any {
        return ["set", "work", "rest", "switch", "port", "leader"];
    }
    function deriveCourseSwitchRuleFromSources(sources: any = []): any {
        for (const source of sources) {
            const script: any = resolveCourseRuleScript(source);
            const rotationType: any = script?.metadata?.rotationType
                ?? source?.rotationType
                ?? source?.metadata?.rotationType
                ?? source?.script?.metadata?.rotationType;
            if (rotationType) {
                return deriveCourseSwitchRule(rotationType);
            }
        }
        return deriveCourseSwitchRule();
    }
    function resolveCourseRuleScript(source: any): any {
        if (source?.training?.pods && source?.training?.videoGroups) {
            return source;
        }
        if (source?.script?.training?.pods && source?.script?.training?.videoGroups) {
            return source.script;
        }
        return null;
    }
    function deriveCourseSwitchRule(rotationType?: any): any {
        const normalized: any = normalizeCourseRotationType(rotationType);
        if (normalized === "LANE") {
            return "range";
        }
        if (normalized === "SNAKE") {
            return "follow the leader";
        }
        return "pod";
    }
    function collectCourseStationRules(source: any = {}): any {
        return courseStationRuleFields().reduce((rules: any, field: any) => {
            const value: any = pickCourseStationRuleValue(source, field);
            if (value !== null) {
                rules[field] = value;
            }
            return rules;
        }, {});
    }
    function pickCourseStationRuleValue(source: any = {}, field: any): any {
        const aliases: any = courseStationRuleAliases(field);
        const containers: any = [
            source,
            source?.stationRules,
            source?.siteRules,
            source?.metadata,
            source?.metadata?.stationRules,
            source?.metadata?.siteRules,
            source?.script?.metadata,
            source?.script?.metadata?.stationRules,
            source?.script?.metadata?.siteRules
        ];
        for (const container of containers) {
            if (!isPlainObject(container)) {
                continue;
            }
            for (const alias of aliases) {
                if (Object.prototype.hasOwnProperty.call(container, alias)) {
                    return trimText(container[alias]);
                }
            }
        }
        return null;
    }
    function courseStationRuleAliases(field: any): any {
        const aliases: any = {
            set: ["set", "Set"],
            work: ["work", "Work"],
            rest: ["rest", "Rest"],
            switch: ["switch", "Switch"],
            port: ["port", "Port"],
            leader: ["leader", "Leader"]
        };
        return aliases[field] || [field];
    }
    function isPlainObject(value: any): any {
        return Boolean(value) && typeof value === "object" && !Array.isArray(value);
    }
    function hasCourseStationRuleValues(rules: any = {}): any {
        return courseStationRuleFields().some((field: any) => Boolean(trimText(rules[field])));
    }
    function deriveCourseStationRules(source: any = {}): any {
        const script: any = resolveCourseRuleScript(source);
        if (!script) {
            return normalizeCourseStationRules();
        }
        const videoGroups: any = Array.isArray(script.training?.videoGroups) ? script.training.videoGroups : [];
        const groupById: any = new Map(videoGroups.map((group: any) => [group?.id, group]));
        const pods: any = Array.isArray(script.training?.pods) ? script.training.pods : [];
        const threeScreenPods: any = pods.filter((pod: any) => Number(groupById.get(pod?.videoGroupId)?.screenCount) === 3);
        const workSeconds: any = [];
        const restSeconds: any = [];
        const setCount: any = threeScreenPods.reduce((total: any, pod: any) => {
            const screens: any = Array.isArray(pod?.screens) ? pod.screens : [];
            const firstScreen: any = screens.find((screen: any) => Number(screen?.screenIndex) === 1) || screens[0] || null;
            for (const screen of screens) {
                addUniqueCourseSeconds(restSeconds, screen?.stationRestSeconds);
                for (const setConfig of Array.isArray(screen?.setConfigs) ? screen.setConfigs : []) {
                    addUniqueCourseSeconds(workSeconds, setConfig?.workSeconds);
                    addUniqueCourseSeconds(restSeconds, setConfig?.restSeconds);
                }
            }
            return total + Math.max(Number(firstScreen?.loopCount) || 0, 0);
        }, 0);
        return {
            set: setCount > 0 ? String(setCount) : "",
            work: formatCourseSecondsList(workSeconds),
            rest: formatCourseSecondsList(restSeconds),
            switch: deriveCourseSwitchRule(script.metadata?.rotationType || source?.rotationType),
            port: "",
            leader: ""
        };
    }
    function addUniqueCourseSeconds(values: any, value: any): any {
        const seconds: any = Number(value);
        if (Number.isFinite(seconds) && seconds > 0 && !values.includes(seconds)) {
            values.push(seconds);
        }
    }
    function formatCourseSecondsList(values: any = []): any {
        return values.length ? values.map((seconds: any) => `${seconds}s`).join("/") : "";
    }
    function defaultHydrateSecondsFromCourse(course: any): any {
        const rawValue: any = course?.script?.metadata?.defaultHydrateSeconds ?? course?.metadata?.defaultHydrateSeconds;
        const value: any = Number(rawValue);
        return Number.isFinite(value) && value >= 0 ? value : 0;
    }
    function normalizeReadyDurations(overrides: any = {}): any {
        return {
            warmupSeconds: safeNumber(overrides?.warmupSeconds, 15),
            workoutSeconds: safeNumber(overrides?.workoutSeconds, 15),
            cooldownSeconds: safeNumber(overrides?.cooldownSeconds, 10)
        };
    }
    function safeNumber(value: any, fallback: any = 0): any {
        const numeric: any = Number(value);
        return Number.isFinite(numeric) && numeric >= 0 ? numeric : fallback;
    }
    function deriveTrainingPanel(source: any = {}, script: any): any {
        const incoming: any = source?.script?.metadata?.trainingPanel || source?.metadata?.trainingPanel || {};
        const podCount: any = Array.isArray(script?.training?.pods) ? script.training.pods.length : 0;
        const breakCount: any = Array.isArray(script?.training?.pods)
            ? script.training.pods.filter((pod: any) => pod?.ending === "HYDRATE").length
            : 0;
        return createTrainingPanel({
            setCount: podCount || Number(incoming.setCount) || Number(source?.totalTime) || 1,
            breakCount,
            workSeconds: Number(incoming.workSeconds) || Number(source?.trainingTime) || 40,
            restSeconds: Number.isFinite(Number(incoming.restSeconds)) && Number(incoming.restSeconds) >= 0
                ? Number(incoming.restSeconds)
                : Math.max(Number(source?.restTime) || 20, 0)
        });
    }
    function listCourses(user: any = null, options: any = {}): any {
        const allowedCourseIds: any = getUserVisibleCourseIdSet(user, options?.coursePackageId);
        return sortByNewest(state.courses, "updateTime")
            .filter((course: any) => !allowedCourseIds || allowedCourseIds.has(Number(course.id)))
            .map((course: any) => serializeCourse(course));
    }
    function serializeCourse(course: any, includeSummary = true): any {
        const script: any = coerceCourseScript(course);
        const stationRules: any = normalizeCourseStationRules(course, script);
        const metadata: any = normalizeCourseTopLevelMetadata(course, stationRules);
        script.metadata = {
            ...script.metadata,
            stationRules
        };
        return {
            ...course,
            name: trimText(course.name) || script.metadata.name,
            creator: trimText(course.creator) || script.metadata.creator,
            author: trimText(course.author || course.ownerUsername),
            ownerUsername: trimText(course.ownerUsername || course.author),
            version: trimText(course.version) || script.metadata.version,
            description: script.metadata.description,
            topic: script.metadata.topic,
            rotationType: script.metadata.rotationType,
            typeIds: numberList(course.typeIds),
            logoMedia: course.logoMedia ?? null,
            metadata,
            stationRules,
            script,
            // Summary is derived data. Recompute it so historical SWITCH courses adopt
            // the current loopCount semantics without mutating their stored scripts.
            ...(includeSummary ? { summary: courseSummaryFromScript(script) } : {})
        };
    }
    function normalizeCourseTopLevelMetadata(source: any = {}, stationRules: any = normalizeCourseStationRules(source)): any {
        return {
            ...(isPlainObject(source?.metadata) ? clone(source.metadata) : {}),
            stationRules
        };
    }
    function courseSummaryFromScript(script: any): any {
        const summary: any = summarizeCourseScript(script);
        const videoCards: any = (script.training?.videoGroups || []).reduce((total: any, group: any) => total +
            (group.screens || []).reduce((screenTotal: any, screen: any) => screenTotal + (screen.videoCards || []).length, 0), 0);
        return {
            ...summary,
            warmupActionCount: script.sections?.warmup?.items?.length || 0,
            cooldownActionCount: script.sections?.cooldown?.items?.length || 0,
            trainingCardCount: videoCards
        };
    }
    function listCourseSummaries(user: any = null, options: any = {}): any {
        const allowedCourseIds: any = getUserVisibleCourseIdSet(user, options?.coursePackageId);
        return sortByNewest(state.courses, "updateTime")
            .filter((course: any) => !allowedCourseIds || allowedCourseIds.has(Number(course.id)))
            .map(serializeCourseSummary);
    }
    function serializeCourseSummary(course: any): any {
        const serialized: any = serializeCourse(course);
        return {
            id: serialized.id,
            name: serialized.name,
            creator: serialized.creator,
            author: serialized.author,
            ownerUsername: serialized.ownerUsername,
            version: serialized.version,
            description: serialized.description,
            topic: serialized.topic,
            rotationType: serialized.rotationType,
            stationRules: serialized.stationRules,
            typeIds: serialized.typeIds,
            logoMedia: serialized.logoMedia,
            summary: serialized.summary,
            updateTime: serialized.updateTime,
            coursePackageId: normalizeCoursePackageId(serialized.coursePackageId, 0)
        };
    }
    function getCourseById(courseId: any): any {
        const course: any = state.courses.find((item: any) => item.id === Number(courseId)) ?? null;
        return course ? serializeCourse(course) : null;
    }
    function getCourseBasicsById(courseId: any): any {
        const course: any = state.courses.find((item: any) => item.id === Number(courseId)) ?? null;
        if (!course) return null;
        const serialized: any = serializeCourse(course, false);
        return { id: serialized.id, coursePackageId: Number(serialized.coursePackageId) || 0,
            name: serialized.name, version: serialized.version, description: serialized.description,
            topic: serialized.topic, rotationType: serialized.rotationType, stationRules: serialized.stationRules };
    }
    function saveCourse(payload: any, user: any = null, options: any = {}): any {
        const existing: any = payload.id ? getCourseById(payload.id) : null;
        if (existing && !courseAllowsUser(existing, user, options)) {
            throw new Error("当前账号不能修改其它课程包下的课程。");
        }
        const targetCoursePackageId: any = resolveWriteCoursePackageId(user, payload?.coursePackageId, existing?.coursePackageId, options);
        const next: any = normalizeCoursePayload(prepareCourseOwnerPayload({ ...payload, coursePackageId: targetCoursePackageId }, existing, user), existing);
        const index: any = state.courses.findIndex((item: any) => item.id === next.id);
        const targetCoursePackage: any = targetCoursePackageId > 0
            ? state.coursePackages.find((item: any) => normalizeCoursePackageId(item.id, 0) === targetCoursePackageId)
            : null;
        if (targetCoursePackageId > 0 && !targetCoursePackage) {
            throw new Error("课程包不存在。");
        }
        const nextName: any = normalizeCourseIdentityText(next.name);
        const nextVersion: any = normalizeCourseIdentityText(next.version);
        const hasSameNameAndVersion: any = state.courses.some((course: any) => {
            if (Number(course.id) === Number(next.id))
                return false;
            return (normalizeCourseIdentityText(course.name) === nextName &&
                normalizeCourseIdentityText(course.version) === nextVersion);
        });
        if (hasSameNameAndVersion) {
            throw new Error("课程已有相同版本。");
        }
        if (index >= 0) {
            state.courses[index] = next;
        }
        else {
            state.courses.push(next);
        }
        state.coursePackages = (state.coursePackages || []).map((coursePackage: any) => {
            const containsCourse: any = (coursePackage.courseIds || []).some((id: any) => Number(id) === Number(next.id));
            if (normalizeCoursePackageId(coursePackage.id, 0) === targetCoursePackageId) {
                return containsCourse
                    ? coursePackage
                    : {
                        ...coursePackage,
                        courseIds: [...(coursePackage.courseIds || []), Number(next.id)],
                        updateTime: nowIso()
                    };
            }
            if (!containsCourse) {
                return coursePackage;
            }
            return {
                ...coursePackage,
                courseIds: (coursePackage.courseIds || []).filter((id: any) => Number(id) !== Number(next.id)),
                updateTime: nowIso()
            };
        });
        if (targetCoursePackage) {
            const updatedTargetCoursePackage: any = state.coursePackages.find((item: any) => normalizeCoursePackageId(item.id, 0) === targetCoursePackageId);
            const nextCourseIds: any = new Set((updatedTargetCoursePackage?.courseIds || []).map(Number));
            if (!nextCourseIds.has(Number(next.id))) {
                updatedTargetCoursePackage.courseIds = [...(updatedTargetCoursePackage.courseIds || []), Number(next.id)];
                updatedTargetCoursePackage.updateTime = nowIso();
            }
        }
        syncActionCourseTagsForCourse(next);
        persist();
        return next;
    }
    function courseAllowsUser(course: any = {}, user: any = null, options: any = {}): any {
        const visiblePackageIds: any = getUserVisibleCoursePackageIdSet(user, options?.coursePackageId);
        if (!visiblePackageIds) {
            return true;
        }
        const coursePackageId: any = normalizeCoursePackageId(course.coursePackageId, 0);
        if (coursePackageId > 0) {
            return visiblePackageIds.has(coursePackageId);
        }
        return [...visiblePackageIds].some((packageId: any) => Boolean(getCoursePackageCourseIdSet(packageId)?.has(Number(course.id))));
    }
    function resolveWriteCoursePackageId(user: any = null, requestedId: any = 0, existingId: any = 0, options: any = {}): any {
        return resolveWriteCoursePackageIds(user, [requestedId].filter(Boolean), [existingId].filter(Boolean), options)[0] || 0;
    }
    function normalizeCoursePayload(payload: any = {}, existing: any = null): any {
        const timestamp: any = nowIso();
        const source: any = {
            ...(existing || {}),
            ...payload
        };
        const stationRules: any = normalizeCourseStationRules(existing || {}, payload || {});
        const metadata: any = normalizeCourseTopLevelMetadata(source, stationRules);
        const script: any = coerceCourseScript({
            ...source,
            metadata,
            stationRules
        });
        const issues: any = validateCourseScript(script);
        if (issues.length) {
            throw new Error(issues.join("\n"));
        }
        const ownerUsername: any = trimText(payload.ownerUsername ?? payload.author ?? existing?.ownerUsername ?? existing?.author);
        return {
            id: existing?.id ?? nextId(state.courses),
            name: trimText(payload.name) || script.metadata.name,
            creator: trimText(payload.creator) || script.metadata.creator,
            author: trimText(payload.author ?? existing?.author) || ownerUsername,
            ownerUsername,
            version: trimText(payload.version) || script.metadata.version,
            description: script.metadata.description,
            topic: script.metadata.topic,
            rotationType: script.metadata.rotationType,
            typeIds: numberList(payload.typeIds ?? existing?.typeIds),
            coursePackageId: normalizeCoursePackageId(payload.coursePackageId ?? existing?.coursePackageId, 0),
            logoMedia: payload.logoMedia ?? existing?.logoMedia ?? null,
            metadata,
            stationRules,
            script,
            summary: courseSummaryFromScript(script),
            updateTime: timestamp
        };
    }
    function prepareCourseOwnerPayload(payload: any = {}, existing: any = null, user: any = null): any {
        const ownerUsername: any = userIdentityText(user) || trimText(existing?.ownerUsername || existing?.author);
        const creator: any = trimText(payload.creator) || trimText(existing?.creator) || ownerUsername;
        return {
            ...payload,
            creator,
            ownerUsername,
            author: ownerUsername || trimText(payload.author || existing?.author)
        };
    }
    function normalizeCourseIdentityText(value: any): any {
        return trimText(value).toLocaleLowerCase();
    }
    function syncActionCourseTagsForCourse(course: any = {}): any {
        const tags: any = courseTypeTagsFromTypeIds(course.typeIds);
        if (!tags.length) {
            return false;
        }
        const actionIds: any = collectActionIdsFromCourseScript(coerceCourseScript(course));
        if (!actionIds.size) {
            return false;
        }
        let changed: any = false;
        state.actions = state.actions.map((action: any) => {
            const normalized: any = normalizeActionRecord(action);
            if (!actionIds.has(String(normalized.id))) {
                return normalized;
            }
            const nextTags: any = normalizeCourseTags([...normalized.courseTags, ...tags]);
            if (JSON.stringify(nextTags) === JSON.stringify(normalized.courseTags)) {
                return normalized;
            }
            changed = true;
            return {
                ...normalized,
                courseTags: nextTags
            };
        });
        return changed;
    }
    function courseTypeTagsFromTypeIds(typeIds: any = []): any {
        const ids: any = new Set(numberList(typeIds));
        return normalizeCourseTags((state.lessonTypes || [])
            .filter((type: any) => ids.has(Number(type.id)))
            .map((type: any) => type.name));
    }
    function collectActionIdsFromCourseScript(script: any = {}): any {
        const ids: any = new Set<string>();
        const add: any = (value: any) => {
            const id: any = trimText(String(value ?? ""));
            if (id) {
                ids.add(id);
            }
        };
        for (const item of script?.sections?.warmup?.items || []) {
            add(item?.actionId);
        }
        for (const item of script?.sections?.cooldown?.items || []) {
            add(item?.actionId);
        }
        for (const group of script?.training?.videoGroups || []) {
            for (const screen of group?.screens || []) {
                for (const card of screen?.videoCards || []) {
                    add(card?.actionId);
                }
            }
        }
        return ids;
    }
    function deleteCourse(courseId: any, user: any = null, options: any = {}): any {
        const numericId: any = Number(courseId);
        const existing: any = state.courses.find((item: any) => Number(item.id) === numericId) ?? null;
        if (!existing || !courseAllowsUser(existing, user, options)) {
            return { ok: false, message: "课程不存在。" };
        }
        const today: any = formatCalendarDate(new Date(nowIso()), "Asia/Shanghai");
        const activeOrFutureSchedules: any = state.schedules.filter((item: any) => {
            if (Number(item.courseId) !== numericId) {
                return false;
            }
            const scheduleDate: any = item.beginTime ? formatCalendarDate(item.beginTime, "Asia/Shanghai") : "";
            return !scheduleDate || scheduleDate >= today;
        });
        if (activeOrFutureSchedules.length) {
            return { ok: false, message: "课程已排在今天或未来日期，暂时不能删除。" };
        }
        state.courses = state.courses.filter((item: any) => item.id !== numericId);
        state.coursePackages = (state.coursePackages || []).map((coursePackage: any) => ({
            ...coursePackage,
            courseIds: (coursePackage.courseIds || []).filter((id: any) => Number(id) !== numericId),
            updateTime: (coursePackage.courseIds || []).some((id: any) => Number(id) === numericId) ? nowIso() : coursePackage.updateTime
        }));
        persist();
        return { ok: true };
    }
    function formatCalendarDate(dateValue: any, timeZone: any = "Asia/Shanghai"): any {
        return new Intl.DateTimeFormat("en-CA", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).format(new Date(dateValue));
    }
    function listTemplates(user: any = null, options: any = {}): any {
        return {
            warmup: listTemplatesByKind("warmup", user, options),
            cooldown: listTemplatesByKind("cooldown", user, options),
            training: listTemplatesByKind("training", user, options),
            course: listTemplatesByKind("course", user, options)
        };
    }
    function listTemplatesByKind(kind: any, user: any = null, options: any = {}): any {
        return sortByNewest(state.templates.filter((item: any) => item.kind === kind && templateAllowsUser(item, user, options)), "updateTime").map(serializeTemplate);
    }
    function templateAllowsUser(template: any = {}, user: any = null, options: any = {}): any {
        if (!user) {
            return false;
        }
        const visiblePackageIds: any = getUserVisibleCoursePackageIdSet(user, options?.coursePackageId);
        if (!visiblePackageIds) {
            return true;
        }
        const templatePackageIds: any = getCourseTemplatePackageIds(template);
        return templatePackageIds.some((id: any) => visiblePackageIds.has(id));
    }
    function getCourseTemplatePackageIds(template: any = {}): any {
        const packageIds: any = numberList(template.coursePackageIds !== undefined
            ? template.coursePackageIds
            : template.coursePackageId !== undefined
                ? [template.coursePackageId]
                : []);
        return packageIds.length ? packageIds : getTemplateFallbackCoursePackageIds(template);
    }
    function getTemplateFallbackCoursePackageIds(template: any = {}, coursePackages: any = null, fallbackId: any = 0): any {
        const normalizedName: any = normalizeCoursePackageLookupText(template.name);
        const packageId: any = template.kind === "warmup" && (normalizedName.includes("boxing") || normalizedName.includes("box warmup"))
            ? getTwelveRoundCoursePackageId(coursePackages, fallbackId)
            : getDefaultOrHybridCoursePackageId(coursePackages, fallbackId);
        return packageId ? [packageId] : [];
    }
    function normalizeCoursePackageLookupText(value: any = ""): any {
        return trimText(value).toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    }
    function getTwelveRoundCoursePackageId(coursePackages: any = null, fallbackId: any = 0): any {
        return (findCoursePackageIdByNameCandidates(["12round", "12 round"], coursePackages)
            || getDefaultOrHybridCoursePackageId(coursePackages, fallbackId));
    }
    function findCoursePackageIdByNameCandidates(candidates: any = [], coursePackages: any = null): any {
        const packages: any = Array.isArray(coursePackages) ? coursePackages : state.coursePackages || [];
        const normalizedCandidates: any = candidates.map(normalizeCoursePackageLookupText).filter(Boolean);
        const compactCandidates: any = candidates.map(compactCoursePackageLookupText).filter(Boolean);
        for (const coursePackage of packages) {
            const id: any = normalizeCoursePackageId(coursePackage?.id, 0);
            const name: any = normalizeCoursePackageLookupText(coursePackage?.name);
            const compactName: any = compactCoursePackageLookupText(coursePackage?.name);
            if (!id || !name) {
                continue;
            }
            if (normalizedCandidates.includes(name) || compactCandidates.includes(compactName)) {
                return id;
            }
        }
        for (const coursePackage of packages) {
            const id: any = normalizeCoursePackageId(coursePackage?.id, 0);
            const name: any = normalizeCoursePackageLookupText(coursePackage?.name);
            const compactName: any = compactCoursePackageLookupText(coursePackage?.name);
            if (!id || !name) {
                continue;
            }
            if (normalizedCandidates.some((candidate: any) => name.includes(candidate))
                || compactCandidates.some((candidate: any) => compactName.includes(candidate))) {
                return id;
            }
        }
        return 0;
    }
    function compactCoursePackageLookupText(value: any = ""): any {
        return normalizeCoursePackageLookupText(value).replace(/\s+/g, "");
    }
    function getDefaultOrHybridCoursePackageId(coursePackages: any = null, fallbackId: any = 0): any {
        return (findCoursePackageIdByNameCandidates(["Hybrid", "default", DEFAULT_COURSE_PACKAGE_NAME], coursePackages)
            || normalizeCoursePackageId(fallbackId, 0)
            || getDefaultCoursePackageId());
    }
    function serializeTemplate(template: any): any {
        const next: any = clone(template);
        const packageIds: any = getCourseTemplatePackageIds(next);
        next.coursePackageIds = packageIds;
        next.coursePackageId = packageIds[0] || null;
        if (next.kind === "course") {
            next.courseName = normalizeCourseTemplateName(next, next) || next.name || "";
            const typeIds: any = numberList(next.typeIds);
            next.description = trimText(next.script?.metadata?.description ?? next.description);
            next.topic = trimText(next.script?.metadata?.topic ?? next.topic) || deriveCourseTopicFromTypeIds(typeIds);
            next.rotationType = normalizeCourseRotationType(next.script?.metadata?.rotationType ?? next.rotationType);
            next.script = cloneCourseScript(next.script || {});
            next.script.metadata = {
                ...next.script.metadata,
                name: next.courseName,
                description: next.description,
                topic: next.topic,
                rotationType: next.rotationType
            };
        }
        return next;
    }
    function normalizeCourseTemplateName(payload: any = {}, existing: any = null): any {
        const source: any = payload.courseName
            ?? existing?.courseName
            ?? payload.script?.metadata?.name
            ?? existing?.script?.metadata?.name
            ?? payload.name
            ?? existing?.name;
        return trimText(source);
    }
    function getTemplateById(templateId: any, user: any = null, options: any = {}): any {
        const template: any = state.templates.find((item: any) => item.id === Number(templateId)) ?? null;
        if (!template || !templateAllowsUser(template, user, options)) {
            return null;
        }
        return template ? serializeTemplate(template) : null;
    }
    function saveTemplate(payload: any, user: any = null, options: any = {}): any {
        const existing: any = payload.id ? getTemplateById(payload.id, user, options) : null;
        const next: any = normalizeTemplatePayload(payload, existing);
        const requestedPackageIds: any = normalizeTemplateCoursePackageIds(payload);
        if (requestedPackageIds.length) {
            assertCanSaveTemplate({ ...next, coursePackageIds: requestedPackageIds }, user, options);
        }
        next.coursePackageIds = resolveWriteCoursePackageIds(user, next.coursePackageIds, existing?.coursePackageIds, options);
        assertCanSaveTemplate(next, user, options);
        const index: any = state.templates.findIndex((item: any) => item.id === next.id);
        if (index >= 0) {
            state.templates[index] = next;
        }
        else {
            state.templates.push(next);
        }
        persist();
        return serializeTemplate(next);
    }
    function normalizeTemplatePayload(payload: any = {}, existing: any = null): any {
        const kind: any = ["warmup", "cooldown", "training", "course"].includes(payload.kind) ? payload.kind : existing?.kind;
        if (!kind) {
            throw new Error("模板类型无效。");
        }
        const timestamp: any = nowIso();
        const base: any = {
            id: existing?.id ?? nextId(state.templates),
            kind,
            name: trimText(payload.name),
            coursePackageIds: normalizeTemplateCoursePackageIds(payload, existing),
            createTime: existing?.createTime ?? timestamp,
            updateTime: timestamp
        };
        const next: any = kind === "course"
            ? normalizeCourseTemplatePayload(payload, existing, base)
            : kind === "training"
                ? {
                    ...base,
                    videoGroup: normalizeTemplateVideoGroup(payload.videoGroup ?? existing?.videoGroup ?? {})
                }
                : {
                    ...base,
                    section: normalizeWaterfallTemplateSection(kind, payload.section ?? existing?.section ?? {})
                };
        const issues: any = validateTemplatePayload(next);
        if (issues.length) {
            throw new Error(issues.join("\n"));
        }
        return next;
    }
    function normalizeTemplateCoursePackageIds(payload: any = {}, existing: any = null): any {
        return normalizeCourseTemplatePackageIds(payload, existing);
    }
    function normalizeCourseTemplatePackageIds(payload: any = {}, existing: any = null): any {
        const source: any = payload.coursePackageIds !== undefined
            ? payload.coursePackageIds
            : payload.coursePackageId !== undefined
                ? [payload.coursePackageId]
                : existing?.coursePackageIds !== undefined
                    ? existing.coursePackageIds
                    : existing?.coursePackageId !== undefined
                        ? [existing.coursePackageId]
                        : [];
        return numberList(source);
    }
    function normalizeCourseTemplatePayload(payload: any = {}, existing: any = null, base: any = {}): any {
        const script: any = cloneCourseScript(payload.script ?? existing?.script ?? {});
        const typeIds: any = numberList(payload.typeIds ?? existing?.typeIds);
        const description: any = trimText(payload.description ?? script.metadata?.description ?? existing?.description);
        const topic: any = trimText(payload.topic ?? script.metadata?.topic ?? existing?.topic)
            || deriveCourseTopicFromTypeIds(typeIds);
        const rotationType: any = normalizeCourseRotationType(payload.rotationType ?? script.metadata?.rotationType ?? existing?.rotationType);
        const courseName: any = normalizeCourseTemplateName(payload, existing);
        script.metadata = {
            ...script.metadata,
            name: courseName || script.metadata?.name || trimText(payload.name) || existing?.name || "新课程",
            description,
            topic,
            rotationType
        };
        return {
            ...(existing?.kind === "course" ? existing : {}),
            ...base,
            description: script.metadata.description,
            topic: script.metadata.topic,
            rotationType: script.metadata.rotationType,
            courseName,
            coursePackageIds: normalizeCourseTemplatePackageIds(payload, existing),
            typeIds,
            logoMedia: payload.logoMedia !== undefined ? clone(payload.logoMedia) : existing?.logoMedia ?? null,
            script,
            summary: clonePlainObject(payload.summary ?? existing?.summary),
            sourceCourseId: normalizeTemplateSourceCourseId(payload.sourceCourseId, existing?.sourceCourseId)
        };
    }
    function clonePlainObject(value: any, fallback: any = {}): any {
        return value && typeof value === "object" && !Array.isArray(value) ? clone(value) : clone(fallback);
    }
    function normalizeTemplateSourceCourseId(value: any, fallback: any = null): any {
        const source: any = value !== undefined ? value : fallback;
        const numeric: any = Number(source);
        return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
    }
    function normalizeTemplateVideoGroup(videoGroup: any = {}): any {
        const screenCount: any = Number(videoGroup.screenCount) === 1 ? 1 : 3;
        const rawScreens: any = Array.isArray(videoGroup.screens) ? videoGroup.screens : [];
        const normalizeRowLayouts: any = (rowLayouts: any) => {
            if (screenCount === 1)
                return [];
            const source: any = Array.isArray(rowLayouts) ? rowLayouts : [];
            if (!source.length)
                return [1, 1, 1];
            const rows: any = source.map((columns: any) => (Number(columns) === 2 ? 2 : 1));
            return rows.slice(0, 5);
        };
        const fitCardsForRows: any = (cards: any, rowLayouts: any) => {
            if (screenCount === 1)
                return cards.length ? cards : [{}];
            const capacity: any = rowLayouts.reduce((total: any, columns: any) => total + columns, 0);
            const nextCards: any = cards.slice(0, capacity);
            while (nextCards.length < capacity) {
                nextCards.push({});
            }
            return nextCards;
        };
        return {
            id: videoGroup.id || templateUid("template-group"),
            name: trimText(videoGroup.name) || (screenCount === 1 ? "单屏瀑布组" : "三屏视频组"),
            screenCount,
            screens: Array.from({ length: screenCount }, (_: any, index: any) => {
                const screenIndex: any = index + 1;
                const rawScreen: any = rawScreens.find((item: any) => Number(item.screenIndex) === screenIndex) || {};
                const rawCards: any = Array.isArray(rawScreen.videoCards) && rawScreen.videoCards.length ? rawScreen.videoCards : [{}];
                const rowLayouts: any = normalizeRowLayouts(rawScreen.rowLayouts);
                const videoCards: any = fitCardsForRows(rawCards, rowLayouts);
                return {
                    id: rawScreen.id || templateUid("template-group-screen"),
                    screenIndex,
                    stationLabel: screenCount === 1 ? "瀑布流屏幕" : `屏幕 ${screenIndex}`,
                    layout: screenCount === 1 ? "WATERFALL" : "STATIONS",
                    rowLayouts,
                    videoCards: videoCards.map((card: any) => ({
                        id: card.id || templateUid("template-video-card"),
                        actionId: String(card.actionId || ""),
                        actionName: resolveActionName(card.actionId, card.actionName),
                        stationNumber: screenCount === 1 ? "" : trimText(card.stationNumber),
                        target: trimText(card.target)
                    }))
                };
            })
        };
    }
    function resolveActionName(actionId: any, fallbackName: any = ""): any {
        const text: any = trimText(fallbackName);
        if (text) {
            return text;
        }
        return state.actions.find((item: any) => String(item.id) === String(actionId))?.name || "";
    }
    function normalizeWaterfallTemplateSection(kind: any, section: any = {}): any {
        const title: any = kind === "cooldown" ? "冷身" : "热身";
        const items: any = Array.isArray(section.items) && section.items.length ? section.items : [{}];
        return {
            id: section.id || templateUid("template-section"),
            title,
            layout: "WATERFALL",
            items: items.map((item: any) => ({
                id: item.id || templateUid("template-waterfall"),
                actionId: String(item.actionId || ""),
                actionName: resolveActionName(item.actionId, item.actionName),
                seconds: Math.max(Number(item.seconds) || 0, 0),
                cue: ""
            }))
        };
    }
    function validateTemplatePayload(template: any): any {
        const issues: any = [];
        if (!trimText(template.name)) {
            issues.push("模板名称不能为空。");
        }
        if (template.kind === "course") {
            if (!numberList(template.coursePackageIds).length) {
                issues.push("整节课程模板至少需要选择一个课程包。");
            }
            if (!trimText(template.courseName)) {
                issues.push("整节课程模板必须包含默认课程名称。");
            }
            if (!template.script || typeof template.script !== "object") {
                issues.push("整节课程模板必须包含课程脚本。");
            }
            return issues;
        }
        if (template.kind === "warmup" || template.kind === "cooldown") {
            const section: any = template.section;
            if (!section?.items?.length) {
                issues.push("模板至少需要一个动作。");
                return issues;
            }
            section.items.forEach((item: any, index: any) => {
                if (!item.actionId) {
                    issues.push(`模板第 ${index + 1} 个动作还没有选择动作。`);
                }
                if (Number(item.seconds) <= 0) {
                    issues.push(`模板第 ${index + 1} 个动作时长必须大于 0。`);
                }
            });
            return issues;
        }
        const videoGroup: any = template.videoGroup;
        if (!videoGroup) {
            issues.push("正式组模板不能为空。");
            return issues;
        }
        let videoGroupActiveCardCount: any = 0;
        videoGroup.screens.forEach((screen: any) => {
            const activeCards: any = screen.videoCards.filter((card: any) => card.actionId || card.actionName || trimText(card.stationNumber));
            videoGroupActiveCardCount += activeCards.length;
            if (videoGroup.screenCount === 1 && !activeCards.length) {
                issues.push(`屏幕 ${screen.screenIndex} 至少需要一个动作卡片。`);
            }
            if (videoGroup.screenCount !== 1) {
                const stationCodes: any = activeCards.map((card: any) => trimText(card.stationNumber));
                if (stationCodes.some((code: any) => !code)) {
                    issues.push(`屏幕 ${screen.screenIndex} 的站点标签不能为空。`);
                }
                if (new Set(stationCodes).size !== stationCodes.length) {
                    issues.push(`屏幕 ${screen.screenIndex} 的站点标签不能重复。`);
                }
            }
        });
        if (videoGroup.screenCount !== 1 && videoGroupActiveCardCount <= 0) {
            issues.push("三屏模板至少需要一个屏幕有动作卡片。");
        }
        return issues;
    }
    function assertCanSaveTemplate(template: any = {}, user: any = null, options: any = {}): any {
        if (!user) {
            throw new Error("登录后才能保存模板。");
        }
        const templatePackageIds: any = getCourseTemplatePackageIds(template);
        const existingPackageIds: any = new Set((state.coursePackages || []).map((item: any) => normalizeCoursePackageId(item.id, 0)));
        const missingPackageIds: any = templatePackageIds.filter((id: any) => !existingPackageIds.has(id));
        if (missingPackageIds.length) {
            throw new Error("课程包不存在。");
        }
        const visiblePackageIds: any = getUserVisibleCoursePackageIdSet(user, options?.coursePackageId);
        if (visiblePackageIds && templatePackageIds.some((id: any) => !visiblePackageIds.has(id))) {
            throw new Error("当前账号不能保存其它课程包下的模板。");
        }
    }
    function deleteTemplate(templateId: any, user: any = null, options: any = {}): any {
        const numericId: any = Number(templateId);
        const existing: any = state.templates.find((item: any) => item.id === numericId) ?? null;
        if (!existing || !templateAllowsUser(existing, user, options)) {
            return { ok: false, message: "模板不存在。" };
        }
        state.templates = state.templates.filter((item: any) => item.id !== numericId);
        persist();
        return { ok: true };
    }
    function listCourseOptions(coursePackageId: any = "", user: any = null): any {
        const packageCourseIds: any = getCoursePackageCourseIdSet(coursePackageId);
        const userCourseIds: any = getUserVisibleCourseIdSet(user, coursePackageId);
        return sortByNewest(state.courses, "updateTime")
            .filter((course: any) => !packageCourseIds || packageCourseIds.has(Number(course.id)))
            .filter((course: any) => !userCourseIds || userCourseIds.has(Number(course.id)))
            .map((course: any) => {
            const serialized: any = serializeCourse(course, false);
            return {
                id: serialized.id,
                name: serialized.name,
                version: serialized.version,
                creator: serialized.creator
            };
        });
    }
    return { listActionTypes, addActionType, listLessonTypes, addLessonType, listActions, getActionById, saveAction, deleteAction, listCourses, listCourseSummaries, getCourseById, getCourseBasicsById, saveCourse, deleteCourse, listTemplates, getTemplateById, saveTemplate, deleteTemplate, listCourseOptions, collectActionIdsFromCourseScript, coerceCourseScript, normalizeActionTypeRecord, resolveWriteCoursePackageIds, syncActionCourseTagsForCourse };
}

