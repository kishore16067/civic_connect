const STATUS = Object.freeze({
    SUBMITTED: "SUBMITTED",
    UNDER_REVIEW: "UNDER REVIEW",
    ASSIGNED: "ASSIGNED",
    IN_PROGRESS: "IN PROGRESS",
    RESOLVED: "RESOLVED",
    REJECTED: "REJECTED"
});

const CITIZEN_TIMELINE = Object.freeze([
    STATUS.SUBMITTED,
    STATUS.UNDER_REVIEW,
    STATUS.ASSIGNED,
    STATUS.IN_PROGRESS,
    STATUS.RESOLVED
]);

const ADMIN_TRANSITIONS = Object.freeze({
    [STATUS.SUBMITTED]: [STATUS.UNDER_REVIEW, STATUS.REJECTED],
    [STATUS.UNDER_REVIEW]: [STATUS.REJECTED],
    [STATUS.ASSIGNED]: [STATUS.REJECTED],
    [STATUS.IN_PROGRESS]: [STATUS.REJECTED],
    [STATUS.RESOLVED]: [],
    [STATUS.REJECTED]: []
});

const STAFF_TRANSITIONS = Object.freeze({
    [STATUS.ASSIGNED]: [STATUS.IN_PROGRESS],
    [STATUS.IN_PROGRESS]: [STATUS.RESOLVED]
});

function canAdminTransition(current, next) {
    return Boolean(ADMIN_TRANSITIONS[current]?.includes(next));
}

function canStaffTransition(current, next) {
    return Boolean(STAFF_TRANSITIONS[current]?.includes(next));
}

function canAssign(current) {
    return current === STATUS.UNDER_REVIEW || current === STATUS.ASSIGNED;
}

module.exports = { STATUS, CITIZEN_TIMELINE, ADMIN_TRANSITIONS, STAFF_TRANSITIONS, canAdminTransition, canStaffTransition, canAssign };
