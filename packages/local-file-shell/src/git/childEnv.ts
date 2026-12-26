/**
 * The environment a git child process runs with (CUST-026).
 *
 * Every git call in this package used to inherit `process.env` by passing no
 * `env` at all, which left no way to hand one invocation a proxy without
 * changing the process's own environment — and the device process outlives the
 * command. A proxy config that leaks into it would apply to every later call,
 * including a TFS clone this deployment must never proxy.
 *
 * So the caller passes `extraEnv` per call (the proxy pairs the server resolved
 * for this one command) and it is layered over the process environment here.
 * `undefined` when there is nothing extra, which is exactly the previous
 * behaviour: inherit everything, change nothing.
 */
export const gitChildEnv = (
  extraEnv: Record<string, string> | undefined,
): NodeJS.ProcessEnv | undefined => {
  if (!extraEnv || Object.keys(extraEnv).length === 0) return undefined;

  return { ...process.env, ...extraEnv };
};
