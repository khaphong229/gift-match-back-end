import { normalizeVietnameseText } from '../../utils/matching-taxonomy.util';
import {
  CandidateProduct,
  EngineScoringContext,
} from './matching-engine.types';

/**
 * Tầng 1: Lọc cứng (Hard Filter) loại bỏ điều cần tránh & các sản phẩm xung đột ngữ cảnh.
 */
export function filterEligibleCandidates(
  candidates: CandidateProduct[],
  ctx: EngineScoringContext,
): CandidateProduct[] {
  const {
    avoidSet,
    avoidKeywords,
    isChild,
    wantsBabyExplicitly,
    isFormalAdult,
    isExplicitFemale,
    isExplicitMale,
    isNewDating,
    menProductRegex,
    womenProductRegex,
    criteria,
  } = ctx;

  return candidates.filter((product) => {
    const pTags = (product.tagSlugs ?? []).map((t) => t.toLowerCase());
    const pNameLower = product.name.toLowerCase();
    const searchableNormalized = normalizeVietnameseText(
      `${product.name} ${product.description ?? ''}`,
    );

    // 1. Loại bỏ theo avoidSlugs (recipient + criteria) và avoidKeywords (trên tên + mô tả)
    if (pTags.some((t) => avoidSet.has(t))) {
      return false;
    }
    if (
      avoidKeywords.length > 0 &&
      avoidKeywords.some((kw) => searchableNormalized.includes(kw))
    ) {
      return false;
    }

    // 1c. Tone hard-filter: chặn tag không phù hợp với tone
    const toneHard = (
      criteria.tone ??
      criteria.emotionalTone ??
      ''
    ).toLowerCase();
    if (['formal', 'trang-trong', 'trang trọng'].includes(toneHard)) {
      if (pTags.includes('do-an-vat')) return false;
    }
    if (['romantic', 'lang-man', 'lãng mạn'].includes(toneHard)) {
      if (pTags.includes('do-cong-so') || pTags.includes('do-da')) return false;
    }

    // 2. Chặn sản phẩm mẹ & bé, vitamin bầu, cho con bú, lợi sữa, tã bỉm nếu người nhận không phải trẻ nhỏ / mẹ bầu
    if (!isChild && !wantsBabyExplicitly) {
      if (
        pTags.includes('me-va-be') ||
        /bầu|bú|lợi sữa|sơ sinh|tã|núm ti|hút sữa|trẻ nhỏ|sau sinh|trẻ sơ sinh|pregnacare/iu.test(
          pNameLower,
        )
      ) {
        return false;
      }
    }

    // 3. Chặn đồ chơi trẻ con, blind bag, kẹo mù cho đối tượng người lớn trang trọng (thầy cô, nghỉ hưu, sếp, đối tác)
    if (isFormalAdult) {
      if (
        /blind bag|túi mù|kẹo mù|đồ chơi trẻ em|xe đồ chơi|búp bê|bột ăn dặm/iu.test(
          pNameLower,
        ) ||
        (pTags.includes('me-va-be') && !wantsBabyExplicitly)
      ) {
        return false;
      }

      // Chặn đồ lãng mạn tình nhân / cặp đôi cho thầy cô, đối tác, phụ huynh
      if (/trái tim|cặp đôi|couple|tình nhân/iu.test(pNameLower)) {
        return false;
      }
    }

    // 4. Giới tính NỮ: Chặn 100% sản phẩm nam (bằng targetGender Enterprise + Regex phòng thủ kép)
    if (isExplicitFemale) {
      if (product.targetGender === 'MALE') {
        return false;
      }
      if (
        menProductRegex.test(pNameLower) &&
        !/(?:nam\s*nữ|cặp đôi|couple|unisex)/iu.test(pNameLower)
      ) {
        return false;
      }
    }

    // 5. Giới tính NAM: Chặn 100% sản phẩm nữ (bằng targetGender Enterprise + Regex phòng thủ kép)
    if (isExplicitMale) {
      if (product.targetGender === 'FEMALE') {
        return false;
      }
      const isFemaleCodedBeautyOrAccessory =
        (pTags.includes('my-pham') ||
          pTags.includes('khan-lua') ||
          pTags.includes('trang-suc')) &&
        /(?:son môi|son dưỡng|phấn má|má hồng|bông tai|khuyên tai|dây chuyền nữ|khăn lụa nữ|mặt nạ dưỡng da|kem chống nắng nữ|kẹp tóc)/iu.test(
          pNameLower,
        ) &&
        !/(?:nam|unisex)/iu.test(pNameLower);
      if (
        isFemaleCodedBeautyOrAccessory ||
        (womenProductRegex.test(pNameLower) &&
          !/(?:nam\s*nữ|cặp đôi|couple|unisex)/iu.test(pNameLower))
      ) {
        return false;
      }
    }

    // 6. Ngữ cảnh "Mới quen" (New Dating): Chặn đồ quá nhạy cảm / riêng tư (nội y, đồ ngủ sexy...)
    if (isNewDating) {
      if (
        /nội y|quần lót|đồ lót|váy ngủ|gợi cảm|sexy|áo ngực/iu.test(
          pNameLower,
        ) ||
        pTags.includes('noi-y')
      ) {
        return false;
      }
    }

    return true;
  });
}
