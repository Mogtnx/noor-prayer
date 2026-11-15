/**
 * The scheduling maths lives in js/schedule.js so the browser, the server and
 * the Android app share one implementation. Re-exported here for the server
 * modules and tests that import this path.
 */
export * from '../js/schedule.js';
