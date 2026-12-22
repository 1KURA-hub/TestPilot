/**
 * 控制请求发出的速度：先允许 burst 个请求立即发出，之后每秒不超过 rate 个。
 * 网关按每秒请求数限流，只限制同时进行的数量不够。
 */
export function createPacer(burst: number, rate: number): (signal: AbortSignal) => Promise<void> {
  let tokens = burst;
  let last = Date.now();
  return async (signal) => {
    const now = Date.now();
    tokens = Math.min(burst, tokens + ((now - last) / 1000) * rate) - 1;
    last = now;
    if (tokens < 0) {
      const delay = (-tokens / rate) * 1000;
      await new Promise((resolve) => {
        window.setTimeout(resolve, delay);
      });
    }
    signal.throwIfAborted();
  };
}
