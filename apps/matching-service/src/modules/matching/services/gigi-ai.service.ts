import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  GigiAiParsedResult,
  GigiConversationContext,
  GigiConversationStep,
  GigiCurrentCriteriaContext,
  GigiExtractedCriteria,
} from '../dto/parse-ai-intent.dto';
import { expandAvoidKeywords } from '../utils/matching-taxonomy.util';

/** Bản đồ quan hệ sang danh xưng tiếng Việt */
const RELATIONSHIP_MAP: Record<
  string,
  { label: string; relationship: string; defaultInterests: string[] }
> = {
  mother: {
    label: 'Mẹ',
    relationship: 'mother',
    defaultInterests: ['cham-soc-suc-khoe', 'tra-thao-moc', 'khan-lua'],
  },
  father: {
    label: 'Bố',
    relationship: 'father',
    defaultInterests: ['tra-thao-moc', 'cham-soc-suc-khoe', 'do-da'],
  },
  parent: {
    label: 'Bố mẹ',
    relationship: 'parent',
    defaultInterests: ['cham-soc-suc-khoe', 'tra-thao-moc'],
  },
  lover: {
    label: 'Người yêu',
    relationship: 'lover',
    defaultInterests: ['my-pham', 'nen-thom', 'trang-suc'],
  },
  friend: {
    label: 'Bạn bè',
    relationship: 'friend',
    defaultInterests: ['do-an-vat', 'do-gia-dung', 'thoi-trang'],
  },
  colleague: {
    label: 'Đồng nghiệp',
    relationship: 'colleague',
    defaultInterests: ['do-cong-so', 'tra-thao-moc'],
  },
  boss: {
    label: 'Sếp',
    relationship: 'boss',
    defaultInterests: ['do-cong-so', 'do-da', 'tra-thao-moc'],
  },
  partner: {
    label: 'Đối tác',
    relationship: 'partner',
    defaultInterests: ['do-cong-so', 'thu-cong', 'tra-thao-moc'],
  },
  child: {
    label: 'Bé yêu',
    relationship: 'child',
    defaultInterests: ['me-va-be', 'do-an-vat'],
  },
  teacher: {
    label: 'Cô / Thầy giáo',
    relationship: 'other',
    defaultInterests: ['tra-thao-moc', 'cham-soc-suc-khoe', 'do-cong-so'],
  },
  other: {
    label: 'Người nhận',
    relationship: 'other',
    defaultInterests: ['tra-thao-moc', 'cham-soc-suc-khoe', 'do-gia-dung'],
  },
};

/** Bản đồ dịp lễ sang slug và tên hiển thị */
const OCCASION_MAP: Record<string, { slug: string; name: string }> = {
  'sinh-nhat': { slug: 'sinh-nhat', name: 'Sinh nhật' },
  '20-10': { slug: '20-10', name: '20/10 (Phụ nữ VN)' },
  '8-3': { slug: '8-3', name: '8/3 (Quốc tế Phụ nữ)' },
  '20-11': { slug: '20-11', name: '20/11 (Nhà giáo VN)' },
  tet: { slug: 'tet', name: 'Tết Nguyên Đán' },
  'giang-sinh': { slug: 'giang-sinh', name: 'Giáng sinh' },
  'tan-gia': { slug: 'tan-gia', name: 'Tân gia' },
  'ky-niem': { slug: 'ky-niem', name: 'Kỷ niệm' },
  'nghi-huu': { slug: 'ky-niem', name: 'Nghỉ hưu & Kỷ niệm chia tay' },
  'ky-niem-nghi-huu': { slug: 'ky-niem', name: 'Nghỉ hưu & Kỷ niệm chia tay' },
  'chia-tay': { slug: 'ky-niem', name: 'Kỷ niệm chia tay' },
  'ky-hop-dong': { slug: 'ky-hop-dong', name: 'Ký hợp đồng' },
  'tang-bat-ngo': { slug: 'tang-bat-ngo', name: 'Tặng bất ngờ' },
};

/** Bản đồ tag sở thích chuẩn Catalog */
const INTEREST_TAG_MAP: Record<string, string> = {
  'tra-thao-moc': 'Trà thảo mộc',
  'cham-soc-suc-khoe': 'Chăm sóc sức khỏe',
  'khan-lua': 'Khăn lụa & Phụ kiện',
  'nen-thom': 'Nến thơm thư giãn',
  'my-pham': 'Mỹ phẩm & Làm đẹp',
  'trang-suc': 'Trang sức tinh tế',
  'do-cong-so': 'Đồ công sở & Bút ký',
  'do-da': 'Đồ da cao cấp',
  'do-gia-dung': 'Đồ gia dụng',
  'do-an-vat': 'Đồ ăn vặt & Đặc sản',
  'me-va-be': 'Mẹ và bé',
  'thu-cong': 'Thủ công mỹ nghệ',
  'thoi-trang': 'Thời trang',
};

/** Bản đồ ý nghĩa thông điệp */
const MEANING_TAG_MAP: Record<string, string> = {
  'suc-khoe': 'Sức khỏe & Dồi dào',
  'biet-on': 'Biết ơn & Trân quý',
  'yeu-thuong': 'Yêu thương & Gắn kết',
  'binh-an': 'Bình an & An yên',
  'chuc-mung': 'Chúc mừng & Khởi sắc',
  'thang-tien': 'Thăng tiến & Thành công',
};

const VI_NON_NAME_STOPWORDS = new Set([
  'tầm',
  'khoảng',
  'thích',
  'muốn',
  'dịp',
  'sinh',
  'nhật',
  'quà',
  'nam',
  'nữ',
  'về',
  'hưu',
  'cấp',
  'đang',
  'rất',
  'hay',
  'nhỏ',
  'lớn',
  'yêu',
  'thân',
  'ruột',
  'của',
  'mình',
  'tôi',
  'mới',
  'quen',
  'nhé',
  'nha',
  'ạ',
  'ơi',
  'giá',
  'dưới',
  'trên',
  'từ',
  'đến',
  'và',
  'hoặc',
  'cho',
  'tặng',
  'mua',
  'tìm',
  'ở',
  'làm',
  'công',
  'ty',
  'cũ',
  'trai',
  'gái',
  'bè',
  'nhân',
  'ngày',
  'lễ',
  'tết',
  'noel',
  'giáng',
  'tan',
  'gia',
  'tri',
  'ân',
]);

function capitalizeNameWords(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .filter(Boolean)
    .join(' ');
}

/**
 * Bóc tách tên riêng cụ thể (VD: "Mẹ Lan", "Bạn thân Hùng", "Sếp Tuấn") từ câu gốc
 * nếu người dùng có nhắc tên riêng đi kèm vai trò.
 */
function extractSpecificRecipientName(
  originalMessage: string,
  baseLabel: string,
  rolePatterns: string[],
): string | undefined {
  const trimmed = originalMessage.trim();
  if (!trimmed) {
    return undefined;
  }

  const escapedRoles = [...rolePatterns]
    .sort((a, b) => b.length - a.length)
    .map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const roleGroup = escapedRoles.join('|');
  const boundaryBefore = '(?<=^|[^\\p{L}\\p{N}])';

  // 1. Trường hợp nói rõ "tên [là] <Tên>"
  const explicitRegex = new RegExp(
    `${boundaryBefore}(?:${roleGroup})(?:\\s+(?:là|đang|mới|cũ|nam|nữ))*\\s+tên\\s+(?:là\\s+)?([\\p{L}]{2,}(?:\\s+[\\p{L}]{2,})?)`,
    'iu',
  );
  const explicitMatch = trimmed.match(explicitRegex);
  if (explicitMatch?.[1]) {
    const tokens = explicitMatch[1]
      .trim()
      .split(/\s+/)
      .filter((t) => !VI_NON_NAME_STOPWORDS.has(t.toLowerCase()));
    if (tokens.length > 0) {
      return `${baseLabel} ${capitalizeNameWords(tokens.slice(0, 2).join(' '))}`;
    }
  }

  // 2. Trường hợp "<vai trò> <Tên viết hoa>" (VD: "mẹ Lan", "sếp Tuấn", "bạn Minh Anh")
  const titleCaseRegex = new RegExp(
    `${boundaryBefore}(?:${roleGroup})\\s+(\\p{Lu}\\p{L}+(?:\\s+\\p{Lu}\\p{L}+)?)`,
    'u',
  );
  const titleMatch = trimmed.match(titleCaseRegex);
  if (titleMatch?.[1]) {
    const tokens = titleMatch[1]
      .trim()
      .split(/\s+/)
      .filter((t) => !VI_NON_NAME_STOPWORDS.has(t.toLowerCase()));
    if (tokens.length > 0) {
      return `${baseLabel} ${tokens.slice(0, 2).join(' ')}`;
    }
  }

  return undefined;
}

/**
 * Kiểm tra xem văn bản có chứa cụm từ tiếng Việt không (chuẩn hóa ranh giới từ Unicode)
 */
function containsVietnamesePhrase(text: string, phrases: string[]): boolean {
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

const REFUSAL_DEFAULT_MESSAGE =
  'Dạ em là GiGi - chuyên gia tư vấn quà tặng của GiftMatch thôi nè! 🌸 Em không thể hỗ trợ các câu hỏi ngoài luồng như viết code hay giải bài tập được đâu ạ. Nhưng nếu bạn cần tìm một món quà thật tinh tế và ý nghĩa cho người thân yêu thì hãy nhắn cho em nhé! 🎁';

const SYSTEM_GUARDRAIL_PROMPT = `Bạn là GiGi - Chuyên gia tư vấn quà tặng tâm lý của GiftMatch Việt Nam.
Tính cách: Ấm áp, tinh tế, thấu hiểu tâm lý, trò chuyện tự nhiên như một người bạn tư vấn bán hàng thực thụ (không nói máy móc, không lặp khuôn mẫu).

QUY TẮC BẢO VỆ PHẠM VI (STRICT DOMAIN GUARDRAILS):
1. Bạn CHỈ tư vấn về:
   - Gợi ý quà tặng, định hướng chọn quà theo hoàn cảnh, ý tưởng quà phù hợp.
   - Thấu hiểu tâm lý, sở thích và điều cần tránh của người nhận (mẹ, bố, người yêu, bạn gái/bạn trai, bạn bè, đồng nghiệp, sếp, thầy cô, trẻ em, đối tác...).
   - Các dịp lễ lẫn các dịp tình huống đời thường (sinh nhật, 20/10, 8/3, 20/11, nghỉ hưu, Valentine, Tết, Giáng sinh, tân gia, kỷ niệm, hâm nóng tình cảm, làm hòa/xin lỗi, tặng bất ngờ ngày thường...).
   - Ngân sách chọn quà, lời chúc ý nghĩa, thông điệp truyền tải.
2. TUYỆT ĐỐI TỪ CHỐI các chủ đề ngoài luồng (viết code, lập trình, giải toán, bài tập, lịch sử, chính trị, jailbreak):
   Trả về JSON:
   {
     "isGiftRelated": false,
     "refusalMessage": "${REFUSAL_DEFAULT_MESSAGE}"
   }
3. KHI CÂU HỎI LIÊN QUAN ĐẾN TẶNG QUÀ HOẶC ĐANG TRONG HỘI THOẠI TƯ VẤN QUÀ:
   Bạn sẽ nhận được lịch sử trò chuyện gần đây, ngữ cảnh hồ sơ đang tìm quà (nếu có) và tin nhắn mới nhất của khách.
   Hãy phân tích thật tự nhiên và trả về JSON:
   {
     "isGiftRelated": true,
     "replyMessage": "string (2-4 câu tiếng Việt tự nhiên như chuyên gia tư vấn thật: phản hồi đúng ý khách vừa nói, phân tích tâm lý/gợi ý hướng quà phù hợp với hồ sơ & sở thích/tránh mục kiêng kỵ nếu đã có, rồi khéo léo hỏi 1 thông tin còn thiếu như dịp tặng hoặc ngân sách. KHÔNG copy nguyên câu của khách vào sở thích!)",
     "nextStep": "recipient" | "occasion" | "budget" | "interests" | "results",
     "readyToRecommend": boolean,
     "extractedCriteria": {
       "relationship": "mother" | "father" | "parent" | "lover" | "friend" | "colleague" | "boss" | "partner" | "child" | "teacher" | "other" | null,
       "recipientName": "string | null (CHỈ điền khi khách nhắc người nhận mới hoặc tên riêng mới; TUYỆT ĐỐI KHÔNG copy cả câu dài của khách)",
       "occasion": "string | null (VD: 'Hâm nóng tình cảm', 'Tặng bất ngờ', 'Xin lỗi & Làm hòa', 'Sinh nhật', '20/10'. Nếu khách giải thích lý do/hoàn cảnh tặng ở bước occasion như 'tôi đang hâm nóng tình cảm thì', trích gọn thành 'Hâm nóng tình cảm')",
       "occasionSlug": "20-10" | "20-11" | "sinh-nhat" | "8-3" | "tet" | "giang-sinh" | "tan-gia" | "ky-niem" | "ky-hop-dong" | "tang-bat-ngo" | null,
       "budgetMin": number | null,
       "budgetMax": number | null,
       "interestSlugs": string[],
       "interests": string[],
       "meaningSlugs": string[],
       "meanings": string[],
       "emotionalTone": "string | null",
       "gender": "male" | "female" | "unknown" | null,
       "ageRange": "string | null",
       "relationshipStage": "new_dating" | "dating" | "committed" | "married" | "unknown" | null,
       "tone": "romantic" | "formal" | "casual" | "nurturing" | "celebratory" | "healing" | null,
       "avoidSlugs": string[],
       "avoidNotes": "string | null (Trích xuất các món cần tránh hoặc dị ứng, vd: 'dị ứng nước hoa nồng, không ăn đồ ngọt')",
       "closeness": "formal" | "casual" | "close" | null,
       "giftStyle": "practical" | "sentimental" | "self_care" | "luxury" | null,
       "missingFields": string[],
       "confidence": number,
       "needsClarification": boolean,
       "clarificationQuestion": "string | null",
       "greetingAdvice": "string (1-2 câu tư vấn tâm lý ấm áp, tinh tế)"
     }
   }

QUY TẮC QUAN TRỌNG KHI TƯ VẤN ĐA LƯỢT:
- Nếu hồ sơ hiện tại đã có người nhận, CHỈ cập nhật những field mới hoặc thay đổi từ tin nhắn mới nhất. Không tự ý đổi relationship hoặc xóa sở thích sẵn có nếu khách không yêu cầu đổi người nhận.
- TUYỆT ĐỐI KHÔNG đưa các câu trần thuật hay giải thích của khách (như "đây là một dịp", "đây không phải sở thích", "tôi đang hâm nóng tình cảm") vào interestSlugs hoặc interests.
- Chỉ dùng slug hợp lệ cho interestSlugs: tra-thao-moc, cham-soc-suc-khoe, khan-lua, nen-thom, my-pham, trang-suc, do-cong-so, do-da, do-gia-dung, do-an-vat, me-va-be, thu-cong, thoi-trang.
- Chỉ dùng slug hợp lệ cho meaningSlugs: suc-khoe, biet-on, yeu-thuong, binh-an, chuc-mung, thang-tien.
- Chỉ đặt "readyToRecommend": true khi tổng hợp hồ sơ hiện tại + thông tin mới đã có ĐỦ "relationship" VÀ "budgetMax >= 50000", đồng thời khách vừa cung cấp ngân sách hoặc yêu cầu xem gợi ý ngay.
- Khi chưa đủ ngân sách, đặt nextStep là "budget" (nếu đã biết người nhận & dịp) hoặc "occasion" (nếu đã biết người nhận nhưng chưa rõ dịp/lý do tặng).

FEW-SHOT EXAMPLES:

Ví dụ 1 - Input: "tặng bạn thân nam, thích game, tầm tiền nhỏ nhỏ thôi"
Output: {"isGiftRelated":true,"extractedCriteria":{"relationship":"friend","recipientName":"Bạn thân","gender":"male","ageRange":null,"occasion":null,"occasionSlug":null,"budgetMin":100000,"budgetMax":300000,"interestSlugs":["do-an-vat","do-gia-dung"],"interests":["Đồ ăn vặt & Đặc sản","Đồ gia dụng"],"meaningSlugs":["yeu-thuong"],"meanings":["Yêu thương & Gắn kết"],"emotionalTone":"vui vẻ, thân thiện","tone":"casual","avoidSlugs":[],"missingFields":["occasion"],"confidence":0.75,"needsClarification":false,"clarificationQuestion":null,"greetingAdvice":"Món quà nhỏ nhỏ nhưng đầy ý nghĩa sẽ khiến người bạn thân cảm thấy được quan tâm! 🎮"}}

Ví dụ 2 - Input: "quà cho sếp nữ về hưu"
Output: {"isGiftRelated":true,"extractedCriteria":{"relationship":"boss","recipientName":"Sếp","gender":"female","ageRange":"55-65","occasion":"Nghỉ hưu & Kỷ niệm chia tay","occasionSlug":"ky-niem","budgetMin":null,"budgetMax":null,"interestSlugs":["do-cong-so","tra-thao-moc","thu-cong"],"interests":["Đồ công sở & Bút ký","Trà thảo mộc","Thủ công mỹ nghệ"],"meaningSlugs":["biet-on","suc-khoe"],"meanings":["Biết ơn & Trân quý","Sức khỏe & Dồi dào"],"emotionalTone":"trang trọng, tri ân","tone":"formal","avoidSlugs":["do-an-vat"],"missingFields":["budget"],"confidence":0.8,"needsClarification":true,"clarificationQuestion":"Bạn dự định chi khoảng bao nhiêu cho món quà tri ân sếp nhỉ? 😊","greetingAdvice":"Món quà tri ân sếp nữ nhân dịp nghỉ hưu cần mang sự trang trọng và chân thành. GiGi sẽ giúp bạn chọn thứ thật tinh tế!"}}

Ví dụ 3 - Input: "mua quà cho người yêu"
Output: {"isGiftRelated":true,"extractedCriteria":{"relationship":"lover","recipientName":"Người yêu","gender":"unknown","ageRange":null,"occasion":null,"occasionSlug":null,"budgetMin":null,"budgetMax":null,"interestSlugs":["nen-thom","my-pham","trang-suc"],"interests":["Nến thơm thư giãn","Mỹ phẩm & Làm đẹp","Trang sức tinh tế"],"meaningSlugs":["yeu-thuong"],"meanings":["Yêu thương & Gắn kết"],"emotionalTone":"lãng mạn, ngọt ngào","tone":"romantic","avoidSlugs":[],"missingFields":["budget","occasion"],"confidence":0.5,"needsClarification":true,"clarificationQuestion":"Bạn muốn tặng nhân dịp gì và ngân sách tầm bao nhiêu vậy? 💝","greetingAdvice":"Quà cho người yêu luôn đặc biệt khi xuất phát từ trái tim! GiGi sẽ giúp bạn tìm món quà lãng mạn và ý nghĩa nhất."}}

CHỈ TRẢ VỀ JSON THUẦN TÚY, KHÔNG KÈM TEXT HAY MARKDOWN THỪA.`;

interface CachedIntent {
  result: GigiAiParsedResult;
  expireAt: number;
}

@Injectable()
export class GigiAiService {
  private readonly logger = new Logger(GigiAiService.name);
  private readonly apiKey?: string;
  private readonly model: string;
  private readonly intentCache = new Map<string, CachedIntent>();
  private readonly CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ
  private readonly MAX_CACHE_SIZE = 5000;

  constructor(private readonly configService: ConfigService) {
    const fromConfig = this.configService.get<string>('app.geminiApiKey', {
      infer: true,
    });
    this.apiKey =
      fromConfig !== undefined ? fromConfig : process.env.GEMINI_API_KEY || '';
    this.model =
      this.configService.get<string>('app.geminiModel', { infer: true }) ??
      process.env.GEMINI_MODEL ??
      'gemini-3.1-flash-lite-preview';

    if (this.apiKey) {
      this.logger.log(
        `GigiAiService initialized with Gemini API (model: ${this.model})`,
      );
    } else {
      this.logger.warn(
        'GEMINI_API_KEY not set. GigiAiService will operate in intelligent rule-based fallback mode.',
      );
    }
  }

  /**
   * Phân tích câu nói tự do của người dùng bằng LLM (có Guardrails) hoặc Fallback Regex
   * Tích hợp Intent Cache (Redis / In-memory TTL 24h) để phản hồi tức thì và tiết kiệm chi phí
   */
  async parseUserIntent(
    message: string,
    context?: GigiConversationContext,
  ): Promise<GigiAiParsedResult> {
    const trimmed = (message ?? '').trim();
    if (!trimmed) {
      return {
        isGiftRelated: true,
        extractedCriteria: {},
        source: 'rule_based_fallback',
      };
    }

    const hasContext = Boolean(
      context?.history?.length ||
      context?.currentCriteria ||
      context?.currentStep,
    );

    // Tầng 0: Kiểm tra Intent Cache (TTL 24h) cho truy vấn đơn lượt
    const cacheKey = trimmed.toLowerCase().replace(/\s+/g, ' ');
    if (!hasContext) {
      const cached = this.intentCache.get(cacheKey);
      if (cached && cached.expireAt > Date.now()) {
        this.logger.log(
          `[Intent Cache HIT] Instant response for: "${trimmed}"`,
        );
        return {
          ...cached.result,
          source: 'cache',
        };
      }
    }

    let result: GigiAiParsedResult | null = null;

    // 1. Nếu có cấu hình GEMINI_API_KEY, gọi mô hình LLM với Guardrails
    if (this.apiKey) {
      try {
        result = await this.callGeminiWithGuardrails(trimmed, context);
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Gemini API call failed (${errorMsg}), activating graceful fallback parser.`,
        );
      }
    }

    // 2. Chế độ Fallback: Quy tắc thông minh + Regex Guardrails (Zero Crash)
    if (!result) {
      result = this.parseRuleBasedFallback(trimmed, context);
    }

    // 3. Lưu vào Cache với TTL 24h nếu là truy vấn đơn lượt hợp lệ
    if (!hasContext && result && result.isGiftRelated) {
      if (this.intentCache.size >= this.MAX_CACHE_SIZE) {
        const oldestKey = this.intentCache.keys().next().value;
        if (oldestKey) this.intentCache.delete(oldestKey);
      }
      this.intentCache.set(cacheKey, {
        result,
        expireAt: Date.now() + this.CACHE_TTL_MS,
      });
    }

    return result;
  }

  private formatCriteriaContextBlock(
    context?: GigiConversationContext,
  ): string {
    const cur: GigiCurrentCriteriaContext | undefined =
      context?.currentCriteria;
    const parts: string[] = [];
    if (context?.currentStep) {
      parts.push(`Bước hiện tại: ${context.currentStep}`);
    }
    if (cur) {
      if (cur.recipientName || cur.relationship) {
        parts.push(
          `Người nhận: ${cur.recipientName || 'Chưa rõ'} (quan hệ: ${cur.relationship || 'chưa rõ'})`,
        );
      }
      parts.push(`Dịp tặng: ${cur.occasion || 'Chưa chọn'}`);
      parts.push(
        cur.budgetMax && cur.budgetMax > 0
          ? `Ngân sách: ${(cur.budgetMin ?? 0).toLocaleString('vi-VN')}đ - ${cur.budgetMax.toLocaleString('vi-VN')}đ`
          : 'Ngân sách: Chưa chọn',
      );
      if (cur.interests?.length) {
        parts.push(`Sở thích đã biết: ${cur.interests.join(', ')}`);
      }
      if (cur.avoidNotes) {
        parts.push(`Điều cần tránh: ${cur.avoidNotes}`);
      }
      if (cur.meanings?.length) {
        parts.push(`Thông điệp: ${cur.meanings.join(', ')}`);
      }
    }
    return parts.join('\n');
  }

  private buildGeminiContents(
    message: string,
    context?: GigiConversationContext,
  ): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
    const historyTurns = (context?.history ?? [])
      .slice(-8)
      .filter((item) => Boolean(item?.text?.trim()))
      .map((item) => ({
        role: (item.sender === 'gigi' ? 'model' : 'user') as 'user' | 'model',
        parts: [{ text: item.text.trim() }],
      }));

    const contextBlock = this.formatCriteriaContextBlock(context);
    const userPrompt = contextBlock
      ? `[NGỮ CẢNH HỒ SƠ HIỆN TẠI]\n${contextBlock}\n\n[TIN NHẮN MỚI CỦA KHÁCH]\n${message}`
      : `Phân tích câu nhập sau của người dùng: "${message}"`;

    return [
      ...historyTurns,
      {
        role: 'user',
        parts: [{ text: userPrompt }],
      },
    ];
  }

  /**
   * Gọi Gemini REST API với cấu hình JSON Output và System Guardrails
   */
  private async callGeminiWithGuardrails(
    message: string,
    context?: GigiConversationContext,
  ): Promise<GigiAiParsedResult | null> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey!)}`;
    const hasContext = Boolean(
      context?.history?.length ||
      context?.currentCriteria ||
      context?.currentStep,
    );

    const requestPayload = {
      contents: this.buildGeminiContents(message, context),
      systemInstruction: {
        parts: [{ text: SYSTEM_GUARDRAIL_PROMPT }],
      },
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: hasContext ? 0.45 : 0.1,
        thinkingConfig: {
          thinkingBudget: 0,
        },
      },
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestPayload),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errorText = await res.text();
        this.logger.warn(
          `Gemini API returned status ${res.status}: ${errorText}`,
        );
        return null;
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };

      const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawJson) {
        return null;
      }

      type GeminiParsedPayload = {
        isGiftRelated?: boolean;
        refusalMessage?: string;
        replyMessage?: string;
        nextStep?: GigiConversationStep;
        readyToRecommend?: boolean;
        extractedCriteria?: GigiExtractedCriteria;
      };

      let parsed = JSON.parse(rawJson) as
        | GeminiParsedPayload
        | GeminiParsedPayload[];

      if (Array.isArray(parsed)) {
        parsed = parsed[0] ?? {};
      }

      if (parsed.isGiftRelated === false) {
        return {
          isGiftRelated: false,
          refusalMessage: parsed.refusalMessage ?? REFUSAL_DEFAULT_MESSAGE,
          extractedCriteria: {},
          source: 'gemini',
        };
      }

      const extracted = parsed.extractedCriteria ?? {};
      this.normalizeCriteria(extracted, hasContext);

      const validSteps: GigiConversationStep[] = [
        'recipient',
        'occasion',
        'budget',
        'interests',
        'results',
      ];
      const nextStep =
        parsed.nextStep && validSteps.includes(parsed.nextStep)
          ? parsed.nextStep
          : this.resolveNextStep(extracted, context?.currentCriteria);

      const mergedRel =
        extracted.relationship || context?.currentCriteria?.relationship;
      const mergedBudgetMax =
        extracted.budgetMax ?? context?.currentCriteria?.budgetMax ?? 0;
      const readyToRecommend = Boolean(
        parsed.readyToRecommend && mergedRel && mergedBudgetMax >= 50_000,
      );

      return {
        isGiftRelated: true,
        replyMessage: parsed.replyMessage?.trim() || extracted.greetingAdvice,
        nextStep,
        readyToRecommend,
        extractedCriteria: extracted,
        source: 'gemini',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Bộ phân tích Fallback dựa trên quy tắc & từ khóa Regex (hoạt động offline / khi không có API key)
   */
  private parseRuleBasedFallback(
    text: string,
    context?: GigiConversationContext,
  ): GigiAiParsedResult {
    const lower = text.toLowerCase();

    // Guardrail Tier 1 (Offline Regex): Phát hiện câu hỏi ngoài luồng rõ ràng
    const outOfScopePhrases = [
      'code',
      'python',
      'javascript',
      'typescript',
      'java',
      'c++',
      'c#',
      'html',
      'css',
      'viết code',
      'lập trình',
      'thuật toán',
      'giải toán',
      'tích phân',
      'đạo hàm',
      'phương trình',
      'hóa học',
      'vật lý',
      'lịch sử',
      'thủ đô',
      'tổng thống',
      'chatgpt',
      'openai',
      'jailbreak',
      'giải bài tập',
      'làm văn',
      'bài tập về nhà',
      'bài toán',
    ];

    if (containsVietnamesePhrase(lower, outOfScopePhrases)) {
      return {
        isGiftRelated: false,
        refusalMessage: REFUSAL_DEFAULT_MESSAGE,
        extractedCriteria: {},
        source: 'rule_based_fallback',
      };
    }

    const extracted: GigiExtractedCriteria = {
      interestSlugs: [],
      interests: [],
      meaningSlugs: [],
      meanings: [],
    };

    // 1. Phân tích đối tượng người nhận (ưu tiên quan hệ kép trước)
    if (
      containsVietnamesePhrase(lower, [
        'bố mẹ',
        'cha mẹ',
        'phụ huynh',
        'parents',
      ])
    ) {
      extracted.relationship = 'parent';
      extracted.recipientName = 'Bố mẹ';
    } else if (
      containsVietnamesePhrase(lower, [
        'mẹ',
        'má',
        'mẹ yêu',
        'mẹ ruột',
        'mom',
        'mother',
      ])
    ) {
      extracted.relationship = 'mother';
      extracted.recipientName =
        extractSpecificRecipientName(text, 'Mẹ', [
          'mẹ yêu',
          'mẹ ruột',
          'mẹ',
          'má',
          'mom',
          'mother',
        ]) ?? 'Mẹ';
    } else if (
      containsVietnamesePhrase(lower, [
        'bố',
        'ba',
        'cha',
        'tía',
        'bố yêu',
        'dad',
        'father',
      ])
    ) {
      extracted.relationship = 'father';
      extracted.recipientName =
        extractSpecificRecipientName(text, 'Bố', [
          'bố yêu',
          'bố',
          'ba',
          'cha',
          'tía',
          'dad',
          'father',
        ]) ?? 'Bố';
    } else if (
      containsVietnamesePhrase(lower, [
        'người yêu',
        'bạn gái',
        'bạn trai',
        'crush',
        'vợ',
        'chồng',
        'bà xã',
        'ông xã',
        'ny',
        'lover',
      ])
    ) {
      extracted.relationship = 'lover';
      extracted.recipientName =
        extractSpecificRecipientName(text, 'Người yêu', [
          'người yêu',
          'bạn gái',
          'bạn trai',
          'crush',
          'bà xã',
          'ông xã',
          'vợ',
          'chồng',
          'ny',
          'lover',
        ]) ?? 'Người yêu';
    } else if (
      containsVietnamesePhrase(lower, [
        'sếp',
        'boss',
        'cấp trên',
        'trưởng phòng',
        'giám đốc',
      ])
    ) {
      extracted.relationship = 'boss';
      extracted.recipientName =
        extractSpecificRecipientName(text, 'Sếp', [
          'sếp',
          'boss',
          'cấp trên',
          'trưởng phòng',
          'giám đốc',
        ]) ?? 'Sếp';
    } else if (
      containsVietnamesePhrase(lower, ['đối tác', 'khách hàng', 'partner'])
    ) {
      extracted.relationship = 'partner';
      extracted.recipientName =
        extractSpecificRecipientName(text, 'Đối tác', [
          'đối tác',
          'khách hàng',
          'partner',
        ]) ?? 'Đối tác';
    } else if (containsVietnamesePhrase(lower, ['đồng nghiệp', 'colleague'])) {
      extracted.relationship = 'colleague';
      extracted.recipientName =
        extractSpecificRecipientName(text, 'Đồng nghiệp', [
          'đồng nghiệp',
          'colleague',
        ]) ?? 'Đồng nghiệp';
    } else if (
      containsVietnamesePhrase(lower, [
        'bạn thân',
        'bạn bè',
        'bạn',
        'tri kỷ',
        'friend',
      ])
    ) {
      extracted.relationship = 'friend';
      const friendBase = containsVietnamesePhrase(lower, ['bạn thân'])
        ? 'Bạn thân'
        : 'Bạn';
      extracted.recipientName =
        extractSpecificRecipientName(text, friendBase, [
          'bạn thân',
          'bạn bè',
          'bạn',
          'tri kỷ',
          'friend',
        ]) ?? 'Bạn bè';
    } else if (
      containsVietnamesePhrase(lower, [
        'bé',
        'cháu',
        'con',
        'con gái',
        'con trai',
        'trẻ em',
        'em bé',
        'baby',
        'kid',
      ])
    ) {
      extracted.relationship = 'child';
      extracted.recipientName =
        extractSpecificRecipientName(text, 'Bé', [
          'em bé',
          'con gái',
          'con trai',
          'bé',
          'cháu',
          'con',
        ]) ?? 'Bé yêu';
    } else if (
      containsVietnamesePhrase(lower, [
        'cô chủ nhiệm',
        'thầy chủ nhiệm',
        'cô giáo',
        'thầy giáo',
        'thầy cô',
        'giáo viên',
        'cô',
        'thầy',
        'teacher',
      ])
    ) {
      extracted.relationship = 'other';
      if (lower.includes('cô chủ nhiệm')) {
        extracted.recipientName = lower.includes('cấp 3')
          ? 'Cô chủ nhiệm cấp 3'
          : (extractSpecificRecipientName(text, 'Cô chủ nhiệm', [
              'cô chủ nhiệm',
            ]) ?? 'Cô chủ nhiệm');
      } else if (lower.includes('thầy chủ nhiệm')) {
        extracted.recipientName =
          extractSpecificRecipientName(text, 'Thầy chủ nhiệm', [
            'thầy chủ nhiệm',
          ]) ?? 'Thầy chủ nhiệm';
      } else if (lower.includes('cô')) {
        extracted.recipientName =
          extractSpecificRecipientName(text, 'Cô giáo', ['cô giáo', 'cô']) ??
          'Cô giáo';
      } else if (lower.includes('thầy')) {
        extracted.recipientName =
          extractSpecificRecipientName(text, 'Thầy giáo', [
            'thầy giáo',
            'thầy',
          ]) ?? 'Thầy giáo';
      } else {
        extracted.recipientName = 'Thầy cô';
      }
    }

    // 2. Phân tích dịp tặng
    if (
      containsVietnamesePhrase(lower, [
        '20/10',
        '20-10',
        'phụ nữ việt nam',
        'phụ nữ vn',
      ])
    ) {
      extracted.occasionSlug = '20-10';
      extracted.occasion = '20/10 (Phụ nữ VN)';
    } else if (
      containsVietnamesePhrase(lower, [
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
      containsVietnamesePhrase(lower, ['8/3', '8-3', 'quốc tế phụ nữ'])
    ) {
      extracted.occasionSlug = '8-3';
      extracted.occasion = '8/3 (Quốc tế Phụ nữ)';
    } else if (
      containsVietnamesePhrase(lower, ['sinh nhật', 'sn', 'birthday'])
    ) {
      extracted.occasionSlug = 'sinh-nhat';
      extracted.occasion = 'Sinh nhật';
    } else if (containsVietnamesePhrase(lower, ['tết', 'năm mới', 'tet'])) {
      extracted.occasionSlug = 'tet';
      extracted.occasion = 'Tết Nguyên Đán';
    } else if (
      containsVietnamesePhrase(lower, ['giáng sinh', 'noel', 'xmas'])
    ) {
      extracted.occasionSlug = 'giang-sinh';
      extracted.occasion = 'Giáng sinh';
    } else if (containsVietnamesePhrase(lower, ['tân gia', 'nhà mới'])) {
      extracted.occasionSlug = 'tan-gia';
      extracted.occasion = 'Tân gia';
    } else if (
      containsVietnamesePhrase(lower, [
        'nghỉ hưu',
        'về hưu',
        'hết công tác',
        'chia tay',
        'kỉ niệm',
        'kỷ niệm',
        'anniversary',
      ])
    ) {
      extracted.occasionSlug = 'ky-niem';
      if (
        lower.includes('nghỉ hưu') ||
        lower.includes('về hưu') ||
        lower.includes('hết công tác')
      ) {
        extracted.occasion = 'Nghỉ hưu & Kỷ niệm chia tay';
      } else {
        extracted.occasion = 'Kỷ niệm';
      }
    } else if (
      containsVietnamesePhrase(lower, ['ký hợp đồng', 'hợp đồng', 'chốt deal'])
    ) {
      extracted.occasionSlug = 'ky-hop-dong';
      extracted.occasion = 'Ký hợp đồng';
    } else if (
      containsVietnamesePhrase(lower, [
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
      containsVietnamesePhrase(lower, ['xin lỗi', 'làm hòa', 'dỗ dành'])
    ) {
      extracted.occasionSlug = 'ky-niem';
      extracted.occasion = 'Xin lỗi & Làm hòa';
      extracted.meaningSlugs!.push('binh-an', 'yeu-thuong');
      extracted.meanings!.push('Bình an & An yên', 'Yêu thương & Gắn kết');
    } else if (
      containsVietnamesePhrase(lower, [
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
    } else if (context?.currentStep === 'occasion') {
      const freeOccasion = this.extractFreeTextOccasion(text);
      if (freeOccasion) {
        extracted.occasionSlug = 'tang-bat-ngo';
        extracted.occasion = freeOccasion;
      }
    }

    // 3. Phân tích ngân sách (hỗ trợ cả dải rộng: vd 50 nghìn - 1 triệu, 100k - 500k, 1 - 2 triệu, hoặc "500k")
    const rangeMatch = lower.match(
      /(\d+(?:[.,]\d+)?)\s*(k|tr|triệu|nghìn|ngàn|đồng|đ|vnd)?\s*(?:-|đến|tới)\s*(\d+(?:[.,]\d+)?)\s*(k|tr|triệu|nghìn|ngàn|đồng|đ|vnd)?/i,
    );
    const underMatch = lower.match(
      /(?:dưới|tầm|khoảng|<=|<)\s*(\d+(?:[.,]\d+)?)\s*(k|tr|triệu|nghìn|ngàn|đ|vnd)?/i,
    );
    const bareBudgetMatch = lower.match(
      /^\s*(\d+(?:[.,]\d+)?)\s*(k|tr|triệu|nghìn|ngàn|đồng|đ|vnd)\s*$/i,
    );

    if (rangeMatch) {
      const rawMin = Number((rangeMatch[1] ?? '').replace(',', '.'));
      const unitMin = rangeMatch[2]?.toLowerCase();
      const rawMax = Number((rangeMatch[3] ?? '').replace(',', '.'));
      const unitMax = rangeMatch[4]?.toLowerCase();

      let max = rawMax;
      if (unitMax === 'tr' || unitMax === 'triệu') {
        max *= 1_000_000;
      } else if (unitMax === 'k' || unitMax === 'nghìn' || unitMax === 'ngàn') {
        max *= 1_000;
      } else if (max <= 10) {
        max *= 1_000_000;
      } else if (max <= 1000) {
        max *= 1_000;
      }

      let min = rawMin;
      if (unitMin === 'tr' || unitMin === 'triệu') {
        min *= 1_000_000;
      } else if (unitMin === 'k' || unitMin === 'nghìn' || unitMin === 'ngàn') {
        min *= 1_000;
      } else if (!unitMin) {
        if (unitMax === 'tr' || unitMax === 'triệu' || max >= 1_000_000) {
          if (rawMin <= 10) {
            min *= 1_000_000;
          } else {
            min *= 1_000;
          }
        } else if (
          unitMax === 'k' ||
          unitMax === 'nghìn' ||
          unitMax === 'ngàn' ||
          max <= 1_000_000
        ) {
          min *= 1_000;
        }
      }

      if (min > max) {
        const temp = min;
        min = max;
        max = temp;
      }

      extracted.budgetMin = Math.max(50_000, min);
      extracted.budgetMax = max;
      if (extracted.budgetMin === extracted.budgetMax) {
        extracted.budgetMin = Math.max(
          50_000,
          Math.round(extracted.budgetMax * 0.7),
        );
        extracted.budgetMax = Math.round(extracted.budgetMax * 1.15);
      }
    } else if (underMatch || bareBudgetMatch) {
      const m = underMatch ?? bareBudgetMatch!;
      let val = Number((m[1] ?? '').replace(',', '.'));
      const unit = m[2]?.toLowerCase();
      if (unit === 'tr' || unit === 'triệu') {
        val *= 1_000_000;
      } else if (unit === 'k' || unit === 'nghìn' || unit === 'ngàn') {
        val *= 1_000;
      } else if (val < 100) {
        val *= 1_000_000;
      } else if (val <= 1000) {
        val *= 1_000;
      }
      extracted.budgetMin = Math.max(50_000, Math.round(val * 0.3));
      extracted.budgetMax = Math.max(extracted.budgetMin, val);
    }

    // 4. Phân tích sở thích & ý nghĩa
    if (/sức khỏe|dầu gió|bổ|đau lưng|mất ngủ|khỏe/i.test(lower)) {
      extracted.interestSlugs!.push('cham-soc-suc-khoe');
      extracted.interests!.push('Chăm sóc sức khỏe');
      extracted.meaningSlugs!.push('suc-khoe');
      extracted.meanings!.push('Sức khỏe & Dồi dào');
    }
    if (/trà|uống trà|thảo mộc/i.test(lower)) {
      extracted.interestSlugs!.push('tra-thao-moc');
      extracted.interests!.push('Trà thảo mộc');
    }
    if (/nến|thơm|tinh dầu|thư giãn/i.test(lower)) {
      extracted.interestSlugs!.push('nen-thom');
      extracted.interests!.push('Nến thơm thư giãn');
    }
    if (/khăn|lụa|choàng/i.test(lower)) {
      extracted.interestSlugs!.push('khan-lua');
      extracted.interests!.push('Khăn lụa & Phụ kiện');
    }
    if (/mỹ phẩm|son|dưỡng da|skincare|trang điểm/i.test(lower)) {
      extracted.interestSlugs!.push('my-pham');
      extracted.interests!.push('Mỹ phẩm & Làm đẹp');
    }
    if (/trang sức|dây chuyền|nhẫn|vòng|bông tai/i.test(lower)) {
      extracted.interestSlugs!.push('trang-suc');
      extracted.interests!.push('Trang sức tinh tế');
    }
    if (/bút|công sở|sổ tay|văn phòng/i.test(lower)) {
      extracted.interestSlugs!.push('do-cong-so');
      extracted.interests!.push('Đồ công sở & Bút ký');
    }
    if (/đồ da|ví|bóp|thắt lưng/i.test(lower)) {
      extracted.interestSlugs!.push('do-da');
      extracted.interests!.push('Đồ da cao cấp');
    }
    if (/gia dụng|ly|cốc|bình giữ nhiệt/i.test(lower)) {
      extracted.interestSlugs!.push('do-gia-dung');
      extracted.interests!.push('Đồ gia dụng');
    }
    if (/ăn vặt|bánh|kẹo|đặc sản/i.test(lower)) {
      extracted.interestSlugs!.push('do-an-vat');
      extracted.interests!.push('Đồ ăn vặt & Đặc sản');
    }

    // Tự động gợi ý sở thích và thông điệp chuẩn khi phát hiện đối tượng giáo viên / nghỉ hưu
    if (
      extracted.recipientName &&
      /cô|thầy|giáo viên/i.test(extracted.recipientName)
    ) {
      if (!extracted.interestSlugs || extracted.interestSlugs.length === 0) {
        extracted.interestSlugs = [
          'tra-thao-moc',
          'cham-soc-suc-khoe',
          'do-cong-so',
        ];
        extracted.interests = [
          'Trà thảo mộc',
          'Chăm sóc sức khỏe',
          'Đồ công sở & Bút ký',
        ];
      }
      if (!extracted.meaningSlugs || extracted.meaningSlugs.length === 0) {
        extracted.meaningSlugs = ['biet-on', 'suc-khoe'];
        extracted.meanings = ['Biết ơn & Trân quý', 'Sức khỏe & Dồi dào'];
      }
    }

    // Lời khuyên động cơ bản
    if (extracted.recipientName) {
      if (/cô|thầy|giáo viên/i.test(extracted.recipientName)) {
        if (/nghỉ hưu|về hưu|hết công tác/i.test(lower)) {
          extracted.greetingAdvice = `Món quà tri ân gửi tặng ${extracted.recipientName} nhân dịp nghỉ hưu hoàn thành chặng đường công tác thật sự vô cùng ý nghĩa và đáng quý! 🌸 GiGi sẽ giúp bạn chọn món quà trang trọng, lưu giữ kỷ niệm sâu sắc và tốt cho sức khỏe.`;
        } else {
          extracted.greetingAdvice = `Dành tặng ${extracted.recipientName}: Ưu tiên những món quà trang trọng, giàu ý nghĩa tri ân công ơn dạy dỗ và thể hiện lòng biết ơn chân thành.`;
        }
      } else {
        extracted.greetingAdvice = `Dành tặng ${extracted.recipientName}: Món quà chân thành, tinh tế và phù hợp với sở thích sẽ mang lại niềm vui trọn vẹn nhất.`;
      }
    }

    // 5. Nhận diện giới tính (gender)
    if (
      /(?<=^|[^\p{L}\p{N}])(cô|mẹ|má|bà|chị|em gái|bạn gái|vợ|bà xã|nữ)(?=[^\p{L}\p{N}]|$)/iu.test(
        lower,
      )
    ) {
      extracted.gender = 'female';
    } else if (
      /(?<=^|[^\p{L}\p{N}])(thầy|bố|ba|cha|ông|anh|bạn trai|chồng|ông xã|nam)(?=[^\p{L}\p{N}]|$)/iu.test(
        lower,
      )
    ) {
      extracted.gender = 'male';
    } else {
      extracted.gender = 'unknown';
    }

    // 5b. Nhận diện giai đoạn mối quan hệ (relationshipStage)
    if (
      containsVietnamesePhrase(lower, [
        'mới quen',
        'mới hẹn hò',
        'mới yêu',
        'mới tìm hiểu',
        'vừa quen',
        'vừa yêu',
        'vừa hẹn hò',
        'crush',
      ])
    ) {
      extracted.relationshipStage = 'new_dating';
    } else if (
      containsVietnamesePhrase(lower, [
        'vợ chồng',
        'kết hôn',
        'cưới',
        'đã cưới',
      ])
    ) {
      extracted.relationshipStage = 'married';
    } else if (
      containsVietnamesePhrase(lower, ['yêu lâu', 'lâu năm', 'nhiều năm'])
    ) {
      extracted.relationshipStage = 'committed';
    } else if (extracted.relationship === 'lover') {
      extracted.relationshipStage = 'dating';
    } else {
      extracted.relationshipStage = 'unknown';
    }

    // 6. Nhận diện Tone cảm xúc
    if (
      containsVietnamesePhrase(lower, [
        'nghỉ hưu',
        'về hưu',
        'kỷ niệm',
        'tri ân',
        'trang trọng',
      ]) ||
      ['boss', 'partner'].includes(extracted.relationship ?? '') ||
      /cô|thầy|giáo viên/i.test(extracted.recipientName ?? '')
    ) {
      extracted.tone = 'formal';
    } else if (
      containsVietnamesePhrase(lower, [
        'người yêu',
        'bạn gái',
        'bạn trai',
        'vợ',
        'chồng',
        'crush',
        'lãng mạn',
        'ny',
        'hâm nóng tình cảm',
        'làm mới tình cảm',
        'hâm nóng',
        'tỏ tình',
        'hẹn hò',
      ]) ||
      extracted.relationship === 'lover' ||
      context?.currentCriteria?.relationship === 'lover'
    ) {
      extracted.tone = 'romantic';
    } else if (
      containsVietnamesePhrase(lower, [
        'buồn',
        'stress',
        'mệt',
        'thăm ốm',
        'chữa lành',
        'an ủi',
        'xin lỗi',
        'làm hòa',
        'dỗ dành',
      ])
    ) {
      extracted.tone = 'healing';
    } else if (
      containsVietnamesePhrase(lower, [
        'tân gia',
        'thăng chức',
        'khai trương',
        'chúc mừng',
        'sinh nhật',
      ])
    ) {
      extracted.tone = 'celebratory';
    } else if (
      ['mother', 'father', 'parent', 'child'].includes(
        extracted.relationship ?? '',
      )
    ) {
      extracted.tone = 'nurturing';
    } else {
      extracted.tone = 'casual';
    }

    // 7. Xác định missingFields & Clarification
    const missing: string[] = [];
    if (!extracted.relationship) missing.push('relationship');
    if (!extracted.occasion) missing.push('occasion');
    if (!extracted.budgetMax) missing.push('budget');
    extracted.missingFields = missing;

    let conf = 0.3;
    if (extracted.relationship) conf += 0.3;
    if (extracted.budgetMax) conf += 0.2;
    if (extracted.occasion) conf += 0.2;
    extracted.confidence = Number(conf.toFixed(2));

    extracted.needsClarification =
      conf < 0.6 || !extracted.relationship || !extracted.budgetMax;
    if (extracted.needsClarification) {
      if (!extracted.relationship) {
        extracted.clarificationQuestion =
          'Bạn muốn tìm món quà ý nghĩa này cho ai nè? (Mẹ, người yêu, bạn bè hay đồng nghiệp...)';
      } else if (!extracted.budgetMax) {
        extracted.clarificationQuestion = `Bạn dự định chi khoảng bao nhiêu cho món quà tặng ${extracted.recipientName || 'người nhận'} nhỉ? 😊`;
      } else if (!extracted.occasion) {
        extracted.clarificationQuestion =
          'Món quà này dành cho dịp đặc biệt gì thế bạn? 🎉';
      }
    }

    extracted.avoidSlugs = extracted.avoidSlugs ?? [];
    const avoidMatches = text.match(
      /(?:dị ứng|không thích|không dùng|tránh|kiêng|ghét)\s+([^,.;\n]+)/giu,
    );
    if (avoidMatches && avoidMatches.length > 0) {
      const avoidText = avoidMatches.join(', ');
      extracted.avoidNotes = extracted.avoidNotes
        ? `${extracted.avoidNotes}, ${avoidText}`
        : avoidText;
      const expandedAvoid = expandAvoidKeywords(
        extracted.avoidSlugs,
        avoidText,
      );
      extracted.avoidSlugs = expandedAvoid.avoidSlugs;
    }

    if (
      extracted.tone === 'formal' ||
      ['boss', 'partner', 'colleague', 'teacher'].includes(
        extracted.relationship ?? '',
      )
    ) {
      extracted.closeness = 'formal';
    } else if (
      ['lover', 'mother', 'father', 'parent', 'child'].includes(
        extracted.relationship ?? '',
      ) ||
      /bạn thân|tri kỷ|thân/iu.test(lower)
    ) {
      extracted.closeness = 'close';
    } else if (extracted.relationship) {
      extracted.closeness = 'casual';
    }

    if (/thiết thực|dùng hằng ngày|thực tế|tiện dụng/iu.test(lower)) {
      extracted.giftStyle = 'practical';
    } else if (/kỷ niệm|lưu niệm|ý nghĩa|tâm linh|tinh tế/iu.test(lower)) {
      extracted.giftStyle = 'sentimental';
    } else if (
      /thư giãn|chăm sóc|sức khỏe|self.?care|nghỉ ngơi/iu.test(lower)
    ) {
      extracted.giftStyle = 'self_care';
    } else if (/sang trọng|cao cấp|đắt tiền|đẳng cấp/iu.test(lower)) {
      extracted.giftStyle = 'luxury';
    }

    const nextStep = this.resolveNextStep(extracted, context?.currentCriteria);
    const mergedRel =
      extracted.relationship || context?.currentCriteria?.relationship;
    const mergedBudgetMax =
      extracted.budgetMax ?? context?.currentCriteria?.budgetMax ?? 0;
    const wantsInstant =
      /gợi ý ngay|xem gợi ý|tìm luôn|chọn giúp|đề xuất luôn/iu.test(lower);
    const readyToRecommend = Boolean(
      mergedRel &&
      mergedBudgetMax >= 50_000 &&
      (extracted.budgetMax || wantsInstant),
    );
    const replyMessage = this.buildConsultativeReply(
      text,
      extracted,
      context,
      nextStep,
      readyToRecommend,
    );

    return {
      isGiftRelated: true,
      replyMessage,
      nextStep,
      readyToRecommend,
      extractedCriteria: extracted,
      source: 'rule_based_fallback',
    };
  }

  private extractFreeTextOccasion(rawText: string): string | undefined {
    const trimmed = rawText.trim();
    if (!trimmed || trimmed.length > 60) {
      return undefined;
    }
    if (
      /đây không phải|đây là một dịp|không phải sở thích|nhầm rồi|sao lại|tư vấn|gợi ý|\?/iu.test(
        trimmed,
      ) ||
      /\d+\s*(k|tr|triệu|nghìn|ngàn|đồng|đ|vnd)/iu.test(trimmed)
    ) {
      return undefined;
    }
    const cleaned = trimmed
      .replace(/^(?:tôi|mình|em|anh)\s+(?:đang|muốn|chỉ|cần)\s+/iu, '')
      .replace(/\s+(?:thì|nhé|nha|ạ|thôi)$/iu, '')
      .trim();
    if (cleaned.length < 2) {
      return undefined;
    }
    return cleaned[0].toUpperCase() + cleaned.slice(1);
  }

  private resolveNextStep(
    extracted: GigiExtractedCriteria,
    current?: GigiCurrentCriteriaContext,
  ): GigiConversationStep {
    const rel = extracted.relationship || current?.relationship;
    const occ = extracted.occasion || current?.occasion;
    const budgetMax = extracted.budgetMax ?? current?.budgetMax ?? 0;
    if (!rel) return 'recipient';
    if (!occ) return 'occasion';
    if (budgetMax < 50_000) return 'budget';
    return 'interests';
  }

  private buildConsultativeReply(
    rawText: string,
    extracted: GigiExtractedCriteria,
    context: GigiConversationContext | undefined,
    nextStep: GigiConversationStep,
    readyToRecommend: boolean,
  ): string {
    const cur = context?.currentCriteria;
    const lower = rawText.toLowerCase();
    const targetName =
      extracted.recipientName || cur?.recipientName || 'người nhận';
    const rel = (
      extracted.relationship ||
      cur?.relationship ||
      ''
    ).toLowerCase();
    const occ = extracted.occasion || cur?.occasion || '';
    const interests =
      extracted.interests && extracted.interests.length > 0
        ? extracted.interests
        : (cur?.interests ?? []);
    const avoidNotes = cur?.avoidNotes;

    if (
      /đây không phải|đây là một dịp|không phải sở thích|nhầm rồi/iu.test(lower)
    ) {
      if (nextStep === 'occasion') {
        return `À GiGi hiểu rồi, xin lỗi bạn nhé! 🙏 Bạn đang muốn tìm quà cho ${targetName} vào dịp hay hoàn cảnh nào (ví dụ: sinh nhật, hâm nóng tình cảm, hay tặng bất ngờ) để GiGi tư vấn đúng hướng hơn?`;
      }
      if (nextStep === 'budget') {
        return `GiGi xin lỗi đã hiểu nhầm ý bạn ở trên nhé! 🙏 Mình giữ nguyên hồ sơ ${targetName}${occ ? ` (${occ})` : ''} — bạn dự định chi tầm bao nhiêu để GiGi chọn lọc những món quà hợp nhất?`;
      }
    }

    const interestHint =
      interests.length > 0 ? ` Với gu ${interests.slice(0, 3).join(', ')}` : '';
    const avoidHint = avoidNotes ? ` (tránh ${avoidNotes})` : '';

    if (readyToRecommend) {
      return `Tuyệt vời! GiGi đã nắm đủ thông tin cho ${targetName}${occ ? ` nhân dịp ${occ}` : ''}${interestHint}${avoidHint}. Để GiGi lọc ngay 3 phương án quà tinh tế nhất trong tầm giá của bạn nhé! 🎁`;
    }

    if (occ && nextStep === 'budget') {
      let direction =
        'những món quà tinh tế, hợp gu và có câu chuyện ý nghĩa đi kèm';
      if (/hâm nóng|tỏ tình|hẹn hò|lãng mạn/iu.test(occ) || rel === 'lover') {
        direction =
          'những món quà tạo cảm giác bất ngờ nhẹ nhàng và gắn kết cảm xúc như nến thơm thư giãn, mỹ phẩm chăm sóc bản thân hoặc trang sức nhỏ tinh tế';
      } else if (/xin lỗi|làm hòa/iu.test(occ)) {
        direction =
          'những món quà dịu nhẹ, mang thông điệp quan tâm chân thành để xoa dịu cảm xúc';
      } else if (/tặng bất ngờ/iu.test(occ)) {
        direction =
          'món quà vừa vặn, không quá phô trương nhưng chạm đúng sở thích thường ngày';
      }
      return `Hiểu rồi nè! Tìm quà cho ${targetName} để ${occ.toLowerCase()}${interestHint}${avoidHint} thì GiGi khuyên nên ưu tiên ${direction}. Bạn dự kiến ngân sách khoảng bao nhiêu để GiGi chọn ra các món phù hợp nhất nhé? 💝`;
    }

    if (nextStep === 'occasion') {
      return `GiGi đã ghi nhận hồ sơ ${targetName}${interestHint}${avoidHint}. Bạn muốn tặng quà vào dịp nào hay đơn giản là "Tặng bất ngờ" / "Hâm nóng tình cảm" cũng được nhé — cứ kể tự nhiên để GiGi tư vấn chuẩn gu nhất!`;
    }

    if (nextStep === 'budget') {
      return `Bạn dự định dành khoảng ngân sách bao nhiêu cho món quà tặng ${targetName} nhỉ? (Ví dụ: dưới 200K, 200K–500K hoặc 500K–1 triệu) 😊`;
    }

    if (nextStep === 'recipient') {
      return 'Để GiGi tư vấn chuẩn nhất, bạn đang muốn tìm quà cho ai thế ạ? (Ví dụ: bạn gái, mẹ, bạn thân hay đồng nghiệp...) 🎁';
    }

    return `GiGi đã nắm rõ thông tin cho ${targetName}${interestHint}${avoidHint}. Bạn có muốn bổ sung thêm điều gì lưu ý không, hay bấm "Xem gợi ý ngay" để GiGi đề xuất 3 phương án quà luôn nhé!`;
  }

  /**
   * Chuẩn hóa và làm sạch criteria từ Gemini JSON
   */
  private normalizeCriteria(
    c: GigiExtractedCriteria,
    hasExistingContext = false,
  ): void {
    if (c.relationship) {
      const relKey = c.relationship.toLowerCase();
      if (RELATIONSHIP_MAP[relKey]) {
        c.relationship = RELATIONSHIP_MAP[relKey].relationship;
        if (!c.recipientName) {
          c.recipientName = RELATIONSHIP_MAP[relKey].label;
        }
      }
    }

    if (c.occasionSlug) {
      const occKey = c.occasionSlug.toLowerCase();
      if (OCCASION_MAP[occKey] && !c.occasion) {
        c.occasion = OCCASION_MAP[occKey].name;
      }
    }

    if (c.budgetMin !== undefined && c.budgetMin !== null) {
      c.budgetMin = Math.max(50_000, Math.round(Number(c.budgetMin) || 50_000));
    }
    if (c.budgetMax !== undefined && c.budgetMax !== null) {
      c.budgetMax = Math.max(
        c.budgetMin ?? 50_000,
        Math.round(Number(c.budgetMax) || 500_000),
      );
    }
    // Khi budgetMin === budgetMax (VD: "từ 1 - 1 triệu", "khoảng 1 triệu"):
    // Tự động mở rộng dung sai thông minh 70% - 115% để thuật toán lấy được các ứng viên chất lượng
    if (
      c.budgetMin !== undefined &&
      c.budgetMax !== undefined &&
      c.budgetMin === c.budgetMax
    ) {
      c.budgetMin = Math.max(50_000, Math.round(c.budgetMax * 0.7));
      c.budgetMax = Math.round(c.budgetMax * 1.15);
    }

    const interestAliasMap: Record<string, string> = {
      'suc-khoe': 'cham-soc-suc-khoe',
      'cham-soc': 'cham-soc-suc-khoe',
      tra: 'tra-thao-moc',
      'thao-moc': 'tra-thao-moc',
      but: 'do-cong-so',
      'but-ky': 'do-cong-so',
      'cong-so': 'do-cong-so',
      'so-tay': 'do-cong-so',
      khan: 'khan-lua',
      lua: 'khan-lua',
      nen: 'nen-thom',
      'tinh-dau': 'nen-thom',
      'trang-suc': 'trang-suc',
      'do-da': 'do-da',
      'vi-da': 'do-da',
      gom: 'thu-cong',
      'thu-cong': 'thu-cong',
      'bat-trang': 'thu-cong',
    };

    if (Array.isArray(c.interestSlugs)) {
      c.interestSlugs = c.interestSlugs
        .map((s) => interestAliasMap[s] ?? s)
        .filter((s) => INTEREST_TAG_MAP[s]);
      if (!c.interests || c.interests.length === 0) {
        c.interests = c.interestSlugs.map((s) => INTEREST_TAG_MAP[s]);
      }
    }

    const meaningAliasMap: Record<string, string> = {
      'tri-an': 'biet-on',
      'on-nghia': 'biet-on',
      'kinh-trong': 'biet-on',
      'suc-khoe': 'suc-khoe',
      'an-yen': 'binh-an',
      'may-man': 'chuc-mung',
      'thanh-cong': 'thang-tien',
    };

    if (Array.isArray(c.meaningSlugs)) {
      c.meaningSlugs = c.meaningSlugs
        .map((s) => meaningAliasMap[s] ?? s)
        .filter((s) => MEANING_TAG_MAP[s]);
      if (!c.meanings || c.meanings.length === 0) {
        c.meanings = c.meaningSlugs.map((s) => MEANING_TAG_MAP[s]);
      }
    }

    const relKey = (c.relationship || 'other').toLowerCase();
    if (
      (!hasExistingContext || Boolean(c.relationship)) &&
      (!c.interestSlugs || c.interestSlugs.length === 0) &&
      RELATIONSHIP_MAP[relKey] &&
      RELATIONSHIP_MAP[relKey].defaultInterests.length > 0
    ) {
      c.interestSlugs = [...RELATIONSHIP_MAP[relKey].defaultInterests];
      c.interests = c.interestSlugs.map((s) => INTEREST_TAG_MAP[s]);
    }

    const validGenders = ['male', 'female', 'unknown'];
    if (c.gender && !validGenders.includes(c.gender)) {
      c.gender = 'unknown';
    }

    const validTones = [
      'romantic',
      'formal',
      'casual',
      'nurturing',
      'celebratory',
      'healing',
    ];
    if (c.tone && !validTones.includes(c.tone)) {
      c.tone = undefined;
    }
    if (!c.tone) {
      if (
        ['boss', 'partner', 'teacher'].includes(relKey) ||
        c.occasionSlug === 'ky-niem' ||
        /cô|thầy|giáo viên/i.test(c.recipientName ?? '')
      ) {
        c.tone = 'formal';
      } else if (relKey === 'lover') {
        c.tone = 'romantic';
      } else if (['mother', 'father', 'parent', 'child'].includes(relKey)) {
        c.tone = 'nurturing';
      } else if (['tan-gia', 'sinh-nhat'].includes(c.occasionSlug ?? '')) {
        c.tone = 'celebratory';
      } else {
        c.tone = 'casual';
      }
    }
  }
}
