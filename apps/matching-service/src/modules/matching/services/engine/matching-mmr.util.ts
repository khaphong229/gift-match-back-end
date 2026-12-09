/**
 * Thuật toán MMR (Maximal Marginal Relevance) đa dạng hóa kết quả gợi ý quà
 * MMR Score = lambda * (rawScore / maxScore) - (1 - lambda) * max_sim(candidate, already_selected)
 */
export function applyMmrReranking<
  T extends { rawScore: number; tags: string[]; clickCount?: number },
>(items: T[], lambda: number, limit?: number): T[] {
  const targetLimit =
    limit !== undefined && limit > 0
      ? Math.min(limit, items.length)
      : items.length;

  if (items.length <= 1 || lambda >= 1.0) {
    const sorted = [...items].sort((a, b) => {
      const rawDiff = b.rawScore - a.rawScore;
      if (Math.abs(rawDiff) > 0.01) return rawDiff;
      return (b.clickCount ?? 0) - (a.clickCount ?? 0);
    });
    return sorted.slice(0, targetLimit);
  }

  let maxRaw = 1;
  for (const item of items) {
    if (item.rawScore > maxRaw) {
      maxRaw = item.rawScore;
    }
  }

  const pool = [...items];
  // 1. Chọn ứng viên có rawScore cao nhất làm Top 1
  pool.sort((a, b) => {
    const rawDiff = b.rawScore - a.rawScore;
    if (Math.abs(rawDiff) > 0.01) return rawDiff;
    return (b.clickCount ?? 0) - (a.clickCount ?? 0);
  });

  const poolTagSets = pool.map((item) => new Set(item.tags ?? []));
  const poolMaxSims = new Array<number>(pool.length).fill(0);

  const selected: T[] = [];
  const top1 = pool.shift();
  const top1Set = poolTagSets.shift();
  poolMaxSims.shift();
  if (!top1 || !top1Set) {
    return selected;
  }
  selected.push(top1);

  let lastSelectedSet = top1Set;

  // 2. Chọn tối đa targetLimit phần tử, cập nhật maxSim tăng dần O(K * N) thay vì quét lại toàn bộ selected O(N^3)
  while (pool.length > 0 && selected.length < targetLimit) {
    let bestMmrScore = -Infinity;
    let bestIndex = 0;

    for (let i = 0; i < pool.length; i++) {
      const sim = calculateTagJaccardSets(poolTagSets[i], lastSelectedSet);
      if (sim > poolMaxSims[i]) {
        poolMaxSims[i] = sim;
      }

      const normScore = pool[i].rawScore / maxRaw;
      const mmrScore = lambda * normScore - (1 - lambda) * poolMaxSims[i];
      if (mmrScore > bestMmrScore) {
        bestMmrScore = mmrScore;
        bestIndex = i;
      }
    }

    selected.push(pool.splice(bestIndex, 1)[0]);
    lastSelectedSet = poolTagSets.splice(bestIndex, 1)[0];
    poolMaxSims.splice(bestIndex, 1);
  }

  return selected;
}

function calculateTagJaccardSets(setA: Set<string>, setB: Set<string>): number {
  if (setA.size === 0 || setB.size === 0) return 0;
  const [smaller, larger] =
    setA.size <= setB.size ? [setA, setB] : [setB, setA];
  let intersection = 0;
  for (const tag of smaller) {
    if (larger.has(tag)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}
