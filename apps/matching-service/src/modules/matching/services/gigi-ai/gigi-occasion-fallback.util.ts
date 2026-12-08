import {
  GigiConversationContext,
  GigiConversationStep,
  GigiExtractedCriteria,
} from '../../dto/parse-ai-intent.dto';
import {
  inferOccasionSlugFromText,
  normalizeVietnameseText,
} from '../../utils/matching-taxonomy.util';
import { normalizeCommonVietnameseTypos } from './gigi-criteria-normalizer.util';

/**
 * Kiểm tra xem văn bản có chứa cụm từ tiếng Việt không (chuẩn hóa ranh giới từ Unicode)
 */
export function containsVietnamesePhrase(
  text: string,
  phrases: string[],
): boolean {
  const norm = ` ${text.toLowerCase()} `;
  return phrases.some((phrase) => {
    const p = phrase.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(
      `(?<=^|[^a-z0-9àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ])${p}(?=[^a-z0-9àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]|$)`,
      'i',
    );
    return regex.test(norm);
  });
}

function detectExtendedOrCustomOccasion(
  rawText: string,
  currentStep?: GigiConversationStep,
  currentRel?: string,
):
  | { occasion: string; occasionSlug: string; romanticMilestone?: boolean }
  | undefined {
  const fixedText = normalizeCommonVietnameseTypos(rawText);
  const norm = normalizeVietnameseText(fixedText);
  if (!norm) {
    return undefined;
  }

  // 1. Các cột mốc tình cảm / ngày quen nhau (hỗ trợ cả không dấu & lỗi gõ "nhua" -> "nhau")
  if (
    /\b(?:ngay\s+)?(?:2|hai)\s+dua\s+quen(?:\s+nhau)?\b/i.test(norm) ||
    /\bngay\s+(?:2|hai)\s+dua\s+quen\b/i.test(norm)
  ) {
    return {
      occasion: 'Kỷ niệm ngày 2 đứa quen nhau',
      occasionSlug: 'ky-niem',
      romanticMilestone: true,
    };
  }
  if (/\b100\s+ngay(?:\s+(?:yeu|quen)(?:\s+nhau)?)?\b/i.test(norm)) {
    return {
      occasion: 'Kỷ niệm 100 ngày yêu nhau',
      occasionSlug: 'ky-niem',
      romanticMilestone: true,
    };
  }
  if (/\b(?:first\s+date|buoi\s+hen\s+dau|lan\s+dau\s+gap)\b/i.test(norm)) {
    return {
      occasion: 'Kỷ niệm buổi hẹn đầu',
      occasionSlug: 'ky-niem',
      romanticMilestone: true,
    };
  }
  if (/\b(?:ngay\s+(?:dau\s+)?)?yeu\s+nhau\b/i.test(norm)) {
    return {
      occasion: 'Kỷ niệm ngày yêu nhau',
      occasionSlug: 'ky-niem',
      romanticMilestone: true,
    };
  }
  if (/\b(?:ngay\s+(?:dau\s+)?)?quen\s+nhau\b/i.test(norm)) {
    return {
      occasion: 'Kỷ niệm ngày quen nhau',
      occasionSlug: 'ky-niem',
      romanticMilestone: true,
    };
  }
  if (/\b(?:ky\s+niem\s+)?ngay\s+cuoi\b/i.test(norm)) {
    return {
      occasion: 'Kỷ niệm ngày cưới',
      occasionSlug: 'ky-niem',
      romanticMilestone: true,
    };
  }

  // 2. Các dịp mở rộng phổ biến trong đời sống Việt Nam
  if (/\b(?:14\s*2|14\s*thang\s*2|valentine|le\s+tinh\s+nhan)\b/i.test(norm)) {
    return {
      occasion: 'Valentine (14/2)',
      occasionSlug: 'valentine',
      romanticMilestone: true,
    };
  }
  if (
    /\b(?:xin\s+loi|lam\s+hoa|lam\s+lanh|do\s+danh|gian\s+doi)\b/i.test(norm)
  ) {
    return {
      occasion: 'Xin lỗi & Làm hòa',
      occasionSlug: 'xin-loi',
      romanticMilestone: currentRel === 'lover',
    };
  }
  if (/\b(?:thang\s+chuc|len\s+chuc|bo\s+nhiem)\b/i.test(norm)) {
    return {
      occasion: 'Mừng thăng chức',
      occasionSlug: 'thang-chuc',
    };
  }
  if (/\b(?:dam\s+cuoi|tan\s+hon|ket\s+hon)\b/i.test(norm)) {
    return currentRel === 'lover'
      ? {
          occasion: 'Kỷ niệm ngày cưới',
          occasionSlug: 'ky-niem',
          romanticMilestone: true,
        }
      : { occasion: 'Mừng đám cưới', occasionSlug: 'dam-cuoi' };
  }
  if (/\b(?:day\s+thang|thoi\s+noi)\b/i.test(norm)) {
    return { occasion: 'Đầy tháng & Thôi nôi', occasionSlug: 'sinh-nhat' };
  }
  if (/\b(?:trung\s+thu|ram\s+thang\s+8)\b/i.test(norm)) {
    return { occasion: 'Tết Trung thu', occasionSlug: 'trung-thu' };
  }
  if (/\b(?:tham\s+om|xuat\s+vien)\b/i.test(norm)) {
    return { occasion: 'Thăm hỏi sức khỏe', occasionSlug: 'tham-om' };
  }

  // 3. Cụm từ chỉ định dịp rõ ràng ở BẤT KỲ bước nào: "vào dịp ...", "nhân dịp ...", "mừng dịp ..."
  const explicitIntroMatch = fixedText.match(
    /(?:vào\s+dịp|nhân\s+dịp|cho\s+dịp|tặng\s+dịp|dịp\s+là|mừng\s+dịp|mừng\s+ngày)\s+([^,.;?!]+)/iu,
  );
  if (explicitIntroMatch?.[1]) {
    const candidate = explicitIntroMatch[1]
      .replace(/\s+(?:tầm|khoảng|dưới|trên|giá|ngân\s+sách)\s+\d+.*$/iu, '')
      .replace(/\s+(?:cho|tặng)\s+(?:người\s+yêu|mẹ|bố|bạn|sếp).*$/iu, '')
      .replace(/\s+(?:thì|nhé|nha|ạ|thôi)$/iu, '')
      .trim();
    if (
      candidate.length >= 2 &&
      candidate.length <= 60 &&
      !/\d+\s*(?:k|tr|triệu|nghìn|ngàn|đồng|đ|vnd)(?=$|[^\p{L}\p{N}])/iu.test(
        candidate,
      )
    ) {
      const display = candidate[0].toUpperCase() + candidate.slice(1);
      return {
        occasion: display,
        occasionSlug: inferOccasionSlugFromText(display) ?? 'tang-bat-ngo',
      };
    }
  }

  // 4. Dịp ngắn gọn không cần bước 'occasion': tốt nghiệp / khai trương
  if (/\b(?:tot\s+nghiep|ra\s+truong|nhan\s+bang)\b/i.test(norm)) {
    return { occasion: 'Lễ tốt nghiệp', occasionSlug: 'tot-nghiep' };
  }
  if (/\b(?:khai\s+truong|mo\s+tiem|mo\s+cua\s+hang)\b/i.test(norm)) {
    return { occasion: 'Mừng khai trương', occasionSlug: 'ky-hop-dong' };
  }

  // 5. Khi đang ở bước occasion: chấp nhận mọi dịp tự nhiên tùy ý của khách
  if (currentStep === 'occasion') {
    const freeOccasion = extractFreeTextOccasion(fixedText);
    if (freeOccasion) {
      return {
        occasion: freeOccasion,
        occasionSlug: inferOccasionSlugFromText(freeOccasion) ?? 'tang-bat-ngo',
      };
    }
  }

  return undefined;
}

function extractFreeTextOccasion(rawText: string): string | undefined {
  const trimmed = normalizeCommonVietnameseTypos(rawText).trim();
  if (!trimmed || trimmed.length > 80) {
    return undefined;
  }
  if (
    /đây không phải|đây là một dịp|không phải sở thích|nhầm rồi|sao lại|chưa\s+biết|chưa\s+rõ|phân\s+vân|không\s+biết|đang\s+nghĩ|tư\s+vấn|gợi\s+ý|xin\s+chào|chào\s+gigi|^alo\b|^hi\b|^hello\b|\?/iu.test(
      trimmed,
    ) ||
    /\d+\s*(?:k|tr|triệu|nghìn|ngàn|đồng|đ|vnd)(?=$|[^\p{L}\p{N}])/iu.test(
      trimmed,
    )
  ) {
    return undefined;
  }
  const cleaned = trimmed
    .replace(
      /^(?:(?:tôi|mình|em|anh|chị|bạn)\s+)?(?:đang\s+|muốn\s+|chỉ\s+|cần\s+|định\s+|sẽ\s+)*(?:tặng|mua|tìm)?\s*(?:quà\s+)?(?:vào\s+dịp|nhân\s+dịp|cho\s+dịp|tặng\s+dịp|dịp|vào)\s+/iu,
      '',
    )
    .replace(/^(?:tôi|mình|em|anh)\s+(?:đang|muốn|chỉ|cần)\s+/iu, '')
    .replace(/\s+(?:thì|nhé|nha|ạ|thôi)$/iu, '')
    .trim();
  if (cleaned.length < 2) {
    return undefined;
  }
  return cleaned[0].toUpperCase() + cleaned.slice(1);
}

/**
 * Nhận diện dịp tặng quà chuẩn hoặc dịp tự nhiên tùy chỉnh từ tin nhắn người dùng.
 */
export function applyOccasionRuleFallback(
  text: string,
  context: GigiConversationContext | undefined,
  extracted: GigiExtractedCriteria,
): void {
  extracted.meaningSlugs = extracted.meaningSlugs ?? [];
  extracted.meanings = extracted.meanings ?? [];
  // 2. Phân tích dịp tặng (chuẩn hóa lỗi gõ nhẹ & hỗ trợ mọi dịp tự nhiên ở bất kỳ bước nào)
  const normalizedOccasionText = normalizeCommonVietnameseTypos(text);
  const normalizedOccasionLower = normalizedOccasionText.toLowerCase();
  const activeRelationship =
    extracted.relationship || context?.currentCriteria?.relationship;

  if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      '20/10',
      '20-10',
      'phụ nữ việt nam',
      'phụ nữ vn',
    ])
  ) {
    extracted.occasionSlug = '20-10';
    extracted.occasion = '20/10 (Phụ nữ VN)';
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      '20/11',
      '20-11',
      '20 / 11',
      'nhà giáo việt nam',
      'nhà giáo vn',
      'thầy cô',
    ])
  ) {
    extracted.occasionSlug = '20-11';
    extracted.occasion = '20/11 (Nhà giáo VN)';
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      '8/3',
      '8-3',
      'quốc tế phụ nữ',
    ])
  ) {
    extracted.occasionSlug = '8-3';
    extracted.occasion = '8/3 (Quốc tế Phụ nữ)';
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      'sinh nhật',
      'sn',
      'birthday',
    ])
  ) {
    extracted.occasionSlug = 'sinh-nhat';
    extracted.occasion = 'Sinh nhật';
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, ['tết', 'năm mới', 'tet'])
  ) {
    extracted.occasionSlug = 'tet';
    extracted.occasion = 'Tết Nguyên Đán';
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      'giáng sinh',
      'noel',
      'xmas',
    ])
  ) {
    extracted.occasionSlug = 'giang-sinh';
    extracted.occasion = 'Giáng sinh';
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, ['tân gia', 'nhà mới'])
  ) {
    extracted.occasionSlug = 'tan-gia';
    extracted.occasion = 'Tân gia';
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      'nghỉ hưu',
      'về hưu',
      'hết công tác',
      'chia tay',
    ])
  ) {
    extracted.occasionSlug = 'ky-niem';
    if (
      normalizedOccasionLower.includes('nghỉ hưu') ||
      normalizedOccasionLower.includes('về hưu') ||
      normalizedOccasionLower.includes('hết công tác')
    ) {
      extracted.occasion = 'Nghỉ hưu & Kỷ niệm chia tay';
    } else {
      extracted.occasion = 'Kỷ niệm';
    }
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      'ký hợp đồng',
      'hợp đồng',
      'chốt deal',
    ])
  ) {
    extracted.occasionSlug = 'ky-hop-dong';
    extracted.occasion = 'Ký hợp đồng';
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      'hâm nóng tình cảm',
      'làm mới tình cảm',
      'hâm nóng',
      'giữ lửa',
      'tỏ tình',
      'hẹn hò',
    ])
  ) {
    extracted.occasionSlug = 'ky-niem';
    extracted.occasion = 'Hâm nóng tình cảm';
    extracted.meaningSlugs!.push('yeu-thuong');
    extracted.meanings!.push('Yêu thương & Gắn kết');
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      'xin lỗi',
      'làm hòa',
      'làm lành',
      'dỗ dành',
    ])
  ) {
    extracted.occasionSlug = 'xin-loi';
    extracted.occasion = 'Xin lỗi & Làm hòa';
    extracted.meaningSlugs!.push('binh-an', 'yeu-thuong');
    extracted.meanings!.push('Bình an & An yên', 'Yêu thương & Gắn kết');
  } else if (
    containsVietnamesePhrase(normalizedOccasionLower, [
      'tặng bất ngờ',
      'không nhân dịp',
      'không có dịp',
      'chưa tới dịp',
      'ngày thường',
      'tự nhiên muốn tặng',
    ])
  ) {
    extracted.occasionSlug = 'tang-bat-ngo';
    extracted.occasion = 'Tặng bất ngờ';
  } else {
    const extendedOrCustom = detectExtendedOrCustomOccasion(
      text,
      context?.currentStep,
      activeRelationship,
    );
    if (extendedOrCustom) {
      extracted.occasionSlug = extendedOrCustom.occasionSlug;
      extracted.occasion = extendedOrCustom.occasion;
      if (extendedOrCustom.romanticMilestone) {
        extracted.meaningSlugs!.push('yeu-thuong');
        extracted.meanings!.push('Yêu thương & Gắn kết');
      }
    } else if (
      containsVietnamesePhrase(normalizedOccasionLower, [
        'kỉ niệm',
        'kỷ niệm',
        'anniversary',
      ])
    ) {
      extracted.occasionSlug = 'ky-niem';
      extracted.occasion = 'Kỷ niệm';
    }
  }
}
