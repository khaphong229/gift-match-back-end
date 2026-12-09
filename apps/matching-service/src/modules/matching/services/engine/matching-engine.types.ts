export interface CandidateProduct {
  id: number;
  name: string;
  description?: string | null;
  price: number;
  originalPrice?: number | null;
  thumbnailUrl?: string;
  images?: string[];
  affiliateUrl?: string;
  customMeaningText?: string;
  tagSlugs: string[];
  meaningSlugs: string[];
  clickCount?: number;
  rating?: number;
  reviewCount?: number;
  vectorSimilarity?: number;
  targetGender?: 'MALE' | 'FEMALE' | 'UNISEX';
}

export interface RecipientProfileData {
  id: number;
  name: string;
  relationship?: string;
  interestSlugs?: string[];
  avoidSlugs?: string[];
  avoidNotes?: string;
  notes?: string;
  giftedProductIds?: number[];
  ageGroup?: string;
  estimatedAge?: number;
  gender?: string;
  relationshipStage?: string;
}

export interface MatchingCriteriaData {
  occasionSlug?: string;
  relationship: string;
  meaningSlugs?: string[];
  budgetMin: number;
  budgetMax: number;
  tone?: string;
  emotionalTone?: string;
  avoidSlugs?: string[];
  avoidNotes?: string;
  notes?: string;
  ageGroup?: string;
  estimatedAge?: number;
  closeness?: string;
  giftStyle?: string;
  conversationSummary?: string;
  daysUntilEvent?: number;
  gender?: string;
  relationshipStage?: string;
}

export interface ScoredRecommendation {
  productId: number;
  productName: string;
  price: number;
  originalPrice?: number | null;
  rating?: number;
  reviewCount?: number;
  primaryCategory?: string;
  thumbnailUrl: string | null;
  images?: string[];
  affiliateUrl: string | null;
  matchScore: number;
  tierMatched: number;
  scoreBreakdown: Record<string, number>;
  matchReasons: string[];
  meaningStatement: string;
  rankOrder: number;
  psychologicalRole?: 'safe' | 'unique' | 'premium';
  aiReason?: string;
  rerankSource?: 'gemini' | 'groq' | 'deterministic_stratified';
}

export interface InternalScoredCandidate {
  productId: number;
  productName: string;
  price: number;
  originalPrice?: number | null;
  rating?: number;
  reviewCount?: number;
  primaryCategory?: string;
  thumbnailUrl: string | null;
  images?: string[];
  affiliateUrl: string | null;
  rawScore: number;
  matchScore: number;
  tierMatched: number;
  scoreBreakdown: Record<string, number>;
  matchReasons: string[];
  meaningStatement: string;
  rankOrder: number;
  clickCount: number;
  tags: string[];
}

export interface EngineScoringContext {
  interestDelta: number;
  interestCap: number;
  meaningDelta: number;
  budgetDelta: number;
  ratingDelta: number;
  duplicatePenalty: number;
  proximityDelta: number;
  mmrLambda: number;
  interestSet: Set<string>;
  avoidSet: Set<string>;
  avoidKeywords: string[];
  resolvedAgeGroup: string | null | undefined;
  effectiveCloseness: string;
  effectiveGiftStyle: string;
  primaryOccasionSlug: string;
  secondaryOccasionSlugs: string[];
  semanticQueryText: string;
  desiredMeanings: Set<string>;
  giftedSet: Set<number>;
  isProfileSparse: boolean;
  recipientNameLower: string;
  relLower: string;
  isChild: boolean;
  wantsBabyExplicitly: boolean;
  isTeacher: boolean;
  isRetirement: boolean;
  isFormalAdult: boolean;
  isExplicitFemale: boolean;
  isExplicitMale: boolean;
  isNewDating: boolean;
  menProductRegex: RegExp;
  womenProductRegex: RegExp;
  recipient: RecipientProfileData;
  criteria: MatchingCriteriaData;
}
