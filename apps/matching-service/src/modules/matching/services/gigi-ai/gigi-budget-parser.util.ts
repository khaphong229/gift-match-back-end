import { GigiConversationStep } from '../../dto/parse-ai-intent.dto';

export function extractQualitativeBudget(
  text: string,
  currentStep?: GigiConversationStep,
): { budgetMin: number; budgetMax: number } | null {
  const hasFlexibleBudgetContext =
    /(?:ngân\s+sách|giá|tiền|chi)\s+thoải\s+mái|thoải\s+mái\s+(?:ngân\s+sách|về\s+giá|tiền\s+bạc|chi)/iu.test(
      text,
    ) ||
    (currentStep === 'budget' &&
      /\bthoải\s+mái\b/iu.test(text) &&
      !/(?:đi|mặc|đeo|ngồi|nằm|dùng)\s+thoải\s+mái/iu.test(text));

  if (
    /bao nhiêu(?:\s+tiền)?\s+cũng\s+được|không\s+giới\s+hạn|không\s+quan\s+trọng\s+(?:giá|tiền|ngân\s+sách)|tùy\s+ý|sao\s+cũng\s+được|vô\s+tư|không\s+lo\s+về\s+giá/iu.test(
      text,
    ) ||
    hasFlexibleBudgetContext
  ) {
    return { budgetMin: 50_000, budgetMax: 20_000_000 };
  }
  if (
    /(?:mức\s+)?(?:lớn|cao|đắt|xịn|sang|tốt|hoành\s+tráng)\s+nhất|trên\s*2\s*(?:tr|triệu)|hạng\s+sang/iu.test(
      text,
    )
  ) {
    return { budgetMin: 2_000_000, budgetMax: 20_000_000 };
  }
  if (
    /(?:mức\s+)?(?:nhỏ|rẻ|thấp|ít|tiết\s+kiệm)\s+nhất|dưới\s*200\s*k/iu.test(
      text,
    )
  ) {
    return { budgetMin: 50_000, budgetMax: 200_000 };
  }
  if (
    (currentStep === 'budget' || /ngân\s+sách|giá|mức|tiền/iu.test(text)) &&
    /tầm\s+trung|trung\s+bình|vừa\s+vừa|ở\s+giữa/iu.test(text)
  ) {
    return { budgetMin: 500_000, budgetMax: 1_000_000 };
  }
  return null;
}

function scaleBudgetAmount(raw: number, unit?: string): number {
  const u = unit?.toLowerCase();
  if (u === 'tr' || u === 'triệu') {
    return raw * 1_000_000;
  }
  if (u === 'k' || u === 'nghìn' || u === 'ngàn') {
    return raw * 1_000;
  }
  if (u === 'đồng' || u === 'đ' || u === 'vnd') {
    return raw;
  }
  if (raw < 100) {
    return raw * 1_000_000;
  }
  if (raw <= 1000) {
    return raw * 1_000;
  }
  return raw;
}

export function parseBudget(
  text: string,
  currentStep?: GigiConversationStep,
): { budgetMin: number; budgetMax: number } | null {
  const sanitized = text
    .normalize('NFC')
    .toLowerCase()
    .replace(/\b\d{1,2}\s*[-/]\s*\d{1,2}(?:\s*[-/]\s*\d{2,4})?\b/gu, ' ')
    .replace(
      /(?<=^|[^\p{L}\p{N}])(?:ngày|tháng|năm|cấp|lớp|thứ|lần)\s+\d+(?=$|[^\p{L}\p{N}])/giu,
      ' ',
    )
    .replace(
      /\b\d+(?:[.,]\d+)?\s*(?:tuổi|năm|tháng|tuần|ngày|giờ|phút|món|cái|người|đứa|bạn|lần|cấp)(?=$|[^\p{L}\p{N}])/giu,
      ' ',
    );

  // Bước A: Dải giá (range)
  const rangeMatch = sanitized.match(
    /(\d+(?:[.,]\d+)?)\s*(k|tr|triệu|nghìn|ngàn|đồng|đ|vnd)?\s*(?:-|đến|tới)\s*(\d+(?:[.,]\d+)?)\s*(k|tr|triệu|nghìn|ngàn|đồng|đ|vnd)?/iu,
  );
  if (rangeMatch) {
    const unitMin = rangeMatch[2]?.toLowerCase();
    const unitMax = rangeMatch[4]?.toLowerCase();
    if (unitMin || unitMax || currentStep === 'budget') {
      const rawMin = Number((rangeMatch[1] ?? '').replace(',', '.'));
      const rawMax = Number((rangeMatch[3] ?? '').replace(',', '.'));

      let max = scaleBudgetAmount(rawMax, unitMax);
      let min: number;
      if (unitMin) {
        min = scaleBudgetAmount(rawMin, unitMin);
      } else if (unitMax === 'tr' || unitMax === 'triệu' || max >= 1_000_000) {
        min = rawMin <= 10 ? rawMin * 1_000_000 : rawMin * 1_000;
      } else {
        min = rawMin * 1_000;
      }

      if (min > max) {
        [min, max] = [max, min];
      }

      let budgetMin = Math.max(50_000, Math.round(min));
      let budgetMax = Math.max(budgetMin, Math.round(max));
      if (budgetMin === budgetMax) {
        budgetMin = Math.max(50_000, Math.round(budgetMax * 0.7));
        budgetMax = Math.round(budgetMax * 1.15);
      }
      return { budgetMin, budgetMax };
    }
  }

  // Bước B: Mức "trên X" / "từ X"
  const aboveMatch = sanitized.match(
    /(?:trên|từ|>|>=)\s*(\d+(?:[.,]\d+)?)\s*(k|tr|triệu|nghìn|ngàn|đồng|đ|vnd)(?=$|[^\p{L}\p{N}])/iu,
  );
  if (aboveMatch) {
    const rawVal = Number((aboveMatch[1] ?? '').replace(',', '.'));
    const val = Math.round(scaleBudgetAmount(rawVal, aboveMatch[2]));
    return {
      budgetMin: Math.max(50_000, val),
      budgetMax: Math.max(val * 3, 20_000_000),
    };
  }

  // Bước C: Giá đơn lẻ có đơn vị tiền bất kỳ vị trí trong câu
  const singleMatch = sanitized.match(
    /(?:(dưới|<=|<|tầm|khoảng)\s*)?(\d+(?:[.,]\d+)?)\s*(k|tr|triệu|nghìn|ngàn|đồng|đ|vnd)(?=$|[^\p{L}\p{N}])/iu,
  );
  if (singleMatch) {
    const rawVal = Number((singleMatch[2] ?? '').replace(',', '.'));
    const val = Math.round(scaleBudgetAmount(rawVal, singleMatch[3]));
    const budgetMin = Math.max(50_000, Math.round(val * 0.3));
    const budgetMax = Math.max(budgetMin, val);
    return { budgetMin, budgetMax };
  }

  if (currentStep === 'budget') {
    const bareNumberMatch = sanitized.match(
      /^\s*(?:tầm|khoảng|dưới)?\s*(\d+(?:[.,]\d+)?)\s*$/iu,
    );
    if (bareNumberMatch) {
      const rawVal = Number((bareNumberMatch[1] ?? '').replace(',', '.'));
      const val = Math.round(scaleBudgetAmount(rawVal));
      const budgetMin = Math.max(50_000, Math.round(val * 0.3));
      const budgetMax = Math.max(budgetMin, val);
      return { budgetMin, budgetMax };
    }
  }

  // Bước D: Ngân sách định tính
  return extractQualitativeBudget(text, currentStep);
}
