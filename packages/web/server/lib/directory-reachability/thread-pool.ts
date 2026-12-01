export const DEFAULT_LIBUV_THREAD_POOL_SIZE = 64;

export const widenThreadPool = (
  env: NodeJS.ProcessEnv = process.env,
  requested = DEFAULT_LIBUV_THREAD_POOL_SIZE,
) => {
  const configured = Number.parseInt(env.UV_THREADPOOL_SIZE ?? '', 10);
  if (Number.isSafeInteger(configured) && configured >= requested) return configured;
  env.UV_THREADPOOL_SIZE = String(requested);
  return requested;
};
