/**
 * Thuật toán MMR (Maximal Marginal Relevance) đa dạng hóa kết quả gợi ý quà
 * MMR Score = lambda * (rawScore / maxScore) - (1 - lambda) * max_sim(candidate, already_selected)
 */
export function applyMmrReranking<
  T extends { rawScore: number; tags: string[]; clickCount?: number },
>(items: T[], lambda: number): T[] {
  if (items.length <= 1 || lambda >= 1.0) {
    items.sort((a, b) => {
      const rawDiff = b.rawScore - a.rawScore;
      if (Math.abs(rawDiff) > 0.01) return rawDiff;
      return (b.clickCount ?? 0) - (a.clickCount ?? 0);
    });
    return items;
  }

  const maxRaw = Math.max(...items.map((it) => it.rawScore), 1);
  const pool = [...items];
  const selected: T[] = [];

  // 1. Chọn ứng viên có rawScore cao nhất làm Top 1
  pool.sort((a, b) => {
    const rawDiff = b.rawScore - a.rawScore;
    if (Math.abs(rawDiff) > 0.01) return rawDiff;
    return (b.clickCount ?? 0) - (a.clickCount ?? 0);
  });
  const top1 = pool.shift();
  if (top1) {
    selected.push(top1);
  }

  // 2. Chọn các vị trí tiếp theo cân bằng giữa điểm phù hợp và độ khác biệt danh mục
  while (pool.length > 0) {
    let bestMmrScore = -Infinity;
    let bestIndex = 0;

    for (let i = 0; i < pool.length; i++) {
      const candidate = pool[i];
      const normScore = candidate.rawScore / maxRaw;

      // Tính độ tương đồng danh mục/tag lớn nhất với các món đã được chọn trước đó
      let maxSim = 0;
      for (const sel of selected) {
        const sim = calculateTagJaccard(candidate.tags, sel.tags);
        if (sim > maxSim) {
          maxSim = sim;
        }
      }

      const mmrScore = lambda * normScore - (1 - lambda) * maxSim;
      if (mmrScore > bestMmrScore) {
        bestMmrScore = mmrScore;
        bestIndex = i;
      }
    }

    selected.push(pool.splice(bestIndex, 1)[0]);
  }

  return selected;
}

function calculateTagJaccard(tagsA: string[], tagsB: string[]): number {
  if (!tagsA?.length || !tagsB?.length) return 0;
  const setA = new Set(tagsA);
  let intersection = 0;
  for (const t of tagsB) {
    if (setA.has(t)) intersection++;
  }
  const union = setA.size + tagsB.length - intersection;
  return union > 0 ? intersection / union : 0;
}
