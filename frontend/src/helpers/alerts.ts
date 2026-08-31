/**
 * Operator alerts are critical-severity conditions only. Warnings (reroutes,
 * rescues, mild congestion) stay in the raw event stream but never surface as
 * an alert, so the Dashboard KPI and any other alert surface agree with each
 * other.
 */
export const isOperatorAlert = (e: { severity?: string }): boolean => e.severity === "critical";