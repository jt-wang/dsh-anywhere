import type { Check } from '../src/types.ts';

const sync: Check = () => {};
// @ts-expect-error A promise cannot stop the immediately following write.
const asyncCheck: Check = async () => {};
// @ts-expect-error Reject ordinary functions returning promises too.
const promiseCheck: Check = () => Promise.resolve(true);
