// API별 동시 호출 제한. 인증키 오류가 나면 그 API의 남은 호출만 멈춘다.
/**
 * @param {any[]} items
 * @param {number} limit 최대 동시 실행 수
 * @param {(item:any, index:number)=>Promise<any>} worker
 * @param {(result:any)=>boolean} [isFatal]
 */
export async function mapLimit(items, limit, worker, isFatal = (result) => Boolean(result && result.authError)) {
  const results = new Array(items.length);
  let index = 0;
  let keyError = null;
  const run = async () => {
    while (index < items.length) {
      if (keyError) return;
      const current = index;
      index += 1;
      const parsed = await worker(items[current], current);
      results[current] = parsed;
      if (isFatal(parsed)) {
        keyError = parsed;
        return;
      }
    }
  };
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    run,
  );
  await Promise.all(workers);
  return { results, keyError };
}
