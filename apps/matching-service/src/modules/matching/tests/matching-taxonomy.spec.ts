import {
  computeVietnameseSemanticSimilarity,
  expandAvoidKeywords,
  expandOccasionSlugs,
  normalizeInterestSlugs,
  resolveAgeGroup,
} from '../utils/matching-taxonomy.util';

describe('Matching Taxonomy & Semantic Utils', () => {
  it('should map all 12 Recipient Form interest slugs to valid Catalog slugs', () => {
    const formSlugs = [
      'tra',
      'gom-su',
      'sach',
      'ca-phe',
      'cay-canh',
      'nau-an',
      'thoi-trang',
      'cong-nghe',
      'the-thao',
      'du-lich',
      'am-nhac',
      'lam-dep',
    ];
    const mapped = normalizeInterestSlugs(formSlugs);

    expect(mapped).toContain('tra-thao-moc');
    expect(mapped).toContain('thu-cong');
    expect(mapped).toContain('do-gia-dung');
    expect(mapped).toContain('do-cong-so');
    expect(mapped).toContain('my-pham');
    expect(mapped).toContain('thoi-trang');
    expect(mapped).toContain('phu-kien');
    expect(mapped).toContain('cham-soc-suc-khoe');
    expect(mapped).toContain('nen-thom');
  });

  it('should expand avoidSlugs and extract negation phrases from avoidNotes and free-text notes', () => {
    const result = expandAvoidKeywords(
      ['nuoc-hoa', 'do-ngot'],
      'không dùng cà phê',
      'Cô ấy thích đọc sách nhưng dị ứng phấn hoa tươi và không thích rượu vang',
    );

    expect(result.avoidSlugs).toEqual(
      expect.arrayContaining(['nuoc-hoa', 'do-ngot', 'hoa-tuoi', 'ruou']),
    );
    expect(result.avoidKeywords).toEqual(
      expect.arrayContaining(['nuoc hoa', 'socola', 'ca phe']),
    );
  });

  it('should expand modern Vietnamese occasions into catalog-compatible alias lists', () => {
    expect(expandOccasionSlugs('valentine')).toEqual([
      'valentine',
      'ky-niem',
      '20-10',
      '8-3',
    ]);
    expect(expandOccasionSlugs('20-11')).toEqual([
      '20-11',
      '20-10',
      '8-3',
      'sinh-nhat',
    ]);
    expect(expandOccasionSlugs('tang-bat-ngo')).toEqual([
      'tang-bat-ngo',
      'ky-niem',
      'sinh-nhat',
      '20-10',
    ]);
  });

  it('should resolve ageGroup from explicit strings and numeric estimatedAge', () => {
    expect(resolveAgeGroup('41_60')).toBe('41_60');
    expect(resolveAgeGroup(undefined, 22)).toBe('18_25');
    expect(resolveAgeGroup(undefined, 68)).toBe('over_60');
  });

  it('should compute meaningful Vietnamese unigram/bigram similarity for free-text queries', () => {
    const relevant = computeVietnameseSemanticSimilarity(
      'thích decor bàn làm việc tối giản tông gỗ ấm',
      'Đèn bàn gỗ tối giản decor góc làm việc ấm áp',
    );
    const irrelevant = computeVietnameseSemanticSimilarity(
      'thích decor bàn làm việc tối giản tông gỗ ấm',
      'Hộp bánh quy bơ socola nhập khẩu',
    );

    expect(relevant).toBeGreaterThan(0.2);
    expect(relevant).toBeGreaterThan(irrelevant);
  });
});
